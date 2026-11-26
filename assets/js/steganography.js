const steganography = (() => {
  const PAGE_SIZE = 65536;
  const MAX_IMAGE_PIXELS = 25_000_000;
  const MAX_FILE_BYTES = 64 * 1024 * 1024;
  const HEADER_SIZE = 19;
  const TEXT = 1;
  const FILE = 2;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
  const magic = encoder.encode("CPIC");
  const legacyEnd = encoder.encode("!-$ex$y-!");
  let stegModule;
  let compressorModule;

  function fromBase64(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  }

  function grow(memory, size) {
    const missing = size - memory.buffer.byteLength;
    if (missing > 0) memory.grow(Math.ceil(missing / PAGE_SIZE));
  }

  function initializeSteg() {
    return WebAssembly.instantiate(fromBase64(wasmBinaries.steganography), {
      env: {abort() { throw new Error("Ошибка модуля обработки изображения."); }},
    }).then(({instance}) => ({
      exports: instance.exports,
      // Scratch memory starts after the module's initialized data.
      scratch: instance.exports.memory.buffer.byteLength,
    }));
  }

  function initializeCompressor() {
    const memory = new WebAssembly.Memory({initial: 256, maximum: 32768});
    const env = {
      memory,
      emscripten_resize_heap(size) {
        try {
          grow(memory, size >>> 0);
          return 1;
        } catch {
          return 0;
        }
      },
      emscripten_memcpy_big(to, from, size) {
        new Uint8Array(memory.buffer).copyWithin(to, from, from + size);
      },
    };
    return WebAssembly.instantiate(fromBase64(wasmBinaries.compressor), {env})
      .then(({instance}) => {
        instance.exports.__wasm_call_ctors();
        return {memory, exports: instance.exports};
      });
  }

  async function runCompressor(input, size, compress) {
    compressorModule ??= initializeCompressor();
    const {memory, exports} = await compressorModule;
    const source = exports.malloc(Math.max(1, input.length));
    const result = exports.malloc(Math.max(1, size));
    try {
      if (!source || !result) throw new Error("Недостаточно памяти для обработки файла.");
      new Uint8Array(memory.buffer).set(input, source);
      const length = compress
        ? exports.compress_data(source, input.length, result)
        : exports.decompress_data(source, input.length, result, size);
      if (compress ? length <= 0 || length > size : length !== size) {
        throw new Error(compress ? "Не удалось сжать файл." : "Не удалось распаковать файл.");
      }
      return new Uint8Array(memory.buffer).slice(result, result + length);
    } finally {
      exports.free(source);
      exports.free(result);
    }
  }

  async function filePayload(file) {
    if (file.size > MAX_FILE_BYTES) throw new Error("Выберите файл размером до 64 МБ.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const bound = bytes.length + Math.floor(bytes.length / 255) + 16;
    return {
      kind: FILE,
      bytes: await runCompressor(bytes, bound, true),
      filename: file.name,
      originalSize: bytes.length,
    };
  }

  async function loadImage(blob) {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    try {
      image.src = url;
      await image.decode().catch(() => {
        throw new Error("Не удалось открыть изображение.");
      });
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function imageCanvas(image) {
    const {naturalWidth: width, naturalHeight: height} = image;
    if (width * height > MAX_IMAGE_PIXELS || width > 16384 || height > 16384) {
      throw new Error("Изображение слишком большое. Выберите изображение до 25 мегапикселей.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    if (!ctx) throw new Error("Браузер не смог создать холст.");
    ctx.drawImage(image, 0, 0);
    return {canvas, ctx};
  }

  function saveCanvas(canvas, type) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob?.type === type) resolve(blob);
        else reject(new Error("Не удалось сохранить изображение."));
      }, type, 1);
    });
  }

  function getSteg() {
    return stegModule ??= initializeSteg();
  }

  function surface({canvas, ctx}, {exports, scratch}) {
    const {width, height} = canvas;
    const image = ctx.getImageData(0, 0, width, height);
    const data = scratch + image.data.length;
    grow(exports.memory, data);
    new Uint8Array(exports.memory.buffer).set(image.data, scratch);

    function reserve(length) {
      grow(exports.memory, data + length);
      return new Uint8Array(exports.memory.buffer, data, length);
    }

    function capacity(jpeg, legacy = false) {
      if (jpeg) {
        const inset = Number(legacy);
        return Math.floor(Math.max(0, Math.floor(width / 8) - inset) *
          Math.max(0, Math.floor(height / 8) - inset) / 8);
      }
      return legacy ? Math.floor(width * height * 3 / 8) : exports.pixelCapacity(scratch, width * height);
    }

    function transfer(length, jpeg, write, legacy = false, channel = -1) {
      return jpeg
        ? exports.transferJpeg(scratch, width, height, data, length, write, channel)
        : exports.transferPixels(scratch, width * height, data, length, write, legacy);
    }

    function read(length, jpeg, legacy = false, channel = -1) {
      const bytes = reserve(length);
      bytes.fill(0);
      return transfer(length, jpeg, false, legacy, channel) === length ? bytes.slice() : null;
    }

    function write(bytes, jpeg) {
      reserve(bytes.length).set(bytes);
      if (transfer(bytes.length, jpeg, true) !== bytes.length) {
        throw new Error("В изображении недостаточно места. Выберите изображение большего размера.");
      }
      image.data.set(new Uint8Array(exports.memory.buffer, scratch, image.data.length));
      ctx.putImageData(image, 0, 0);
    }

    function checksum(bytes) {
      reserve(bytes.length).set(bytes);
      return exports.checksum(data, bytes.length) >>> 0;
    }

    return {capacity, read, write, checksum};
  }

  function startsWith(bytes, prefix) {
    return bytes && prefix.every((value, index) => bytes[index] === value);
  }

  function pack(payload, surface, filename) {
    const bodySize = filename.length + payload.bytes.length;
    const bytes = new Uint8Array(HEADER_SIZE + bodySize);
    const header = new DataView(bytes.buffer);
    bytes.set(magic);
    header.setUint8(4, payload.kind);
    header.setUint32(5, bodySize);
    header.setUint32(13, payload.originalSize ?? 0);
    header.setUint16(17, filename.length);
    bytes.set(filename, HEADER_SIZE);
    bytes.set(payload.bytes, HEADER_SIZE + filename.length);
    header.setUint32(9, surface.checksum(bytes));
    return bytes;
  }

  function unpack(surface, jpeg) {
    const capacity = surface.capacity(jpeg);
    if (capacity < HEADER_SIZE) return null;
    const bytes = surface.read(HEADER_SIZE, jpeg);
    if (!startsWith(bytes, magic)) return null;
    const header = new DataView(bytes.buffer);
    const kind = header.getUint8(4);
    const bodySize = header.getUint32(5);
    const checksum = header.getUint32(9);
    const originalSize = header.getUint32(13);
    const nameSize = header.getUint16(17);
    if ((kind !== TEXT && kind !== FILE) || bodySize > capacity - HEADER_SIZE ||
        nameSize > bodySize || originalSize > MAX_FILE_BYTES ||
        (kind === TEXT && (nameSize !== 0 || originalSize !== 0)) ||
        (kind === FILE && (nameSize === 0 || bodySize === nameSize))) {
      return null;
    }
    const record = surface.read(HEADER_SIZE + bodySize, jpeg);
    new DataView(record.buffer).setUint32(9, 0);
    if (surface.checksum(record) !== checksum) return null;
    const body = record.subarray(HEADER_SIZE);
    return {
      kind,
      originalSize,
      filename: decoder.decode(body.subarray(0, nameSize)),
      bytes: body.subarray(nameSize),
      checksum,
    };
  }

  function findLegacyEnd(bytes) {
    for (let i = bytes.indexOf(legacyEnd[0]); i !== -1; i = bytes.indexOf(legacyEnd[0], i + 1)) {
      if (startsWith(bytes.subarray(i, i + legacyEnd.length), legacyEnd)) return i;
    }
    return -1;
  }

  function readLegacy(surface, jpeg) {
    const size = surface.capacity(jpeg, true);
    if (size < legacyEnd.length) return null;
    if (!jpeg) {
      const bytes = surface.read(size, false, true);
      const end = findLegacyEnd(bytes);
      return end < 0 ? null : bytes.subarray(0, end);
    }

    const red = surface.read(size, true, true, 0);
    const green = surface.read(size, true, true, 1);
    const blue = surface.read(size, true, true, 2);
    const majority = red.map((r, i) => (r & green[i]) | (r & blue[i]) | (green[i] & blue[i]));
    for (const bytes of [majority, blue, green, red]) {
      const end = findLegacyEnd(bytes);
      if (end >= 0) return bytes.subarray(0, end);
    }
    return null;
  }

  // Old LZ4 blocks lack a stored output size. Read their sequences to size the WASM buffer.
  function legacyFileSize(bytes) {
    let position = 0;
    let size = 0;
    function length(value) {
      if (value < 15) return value;
      let extra;
      do {
        if (position >= bytes.length) throw new Error("Данные старого файла повреждены.");
        extra = bytes[position++];
        value += extra;
      } while (extra === 255);
      return value;
    }
    while (position < bytes.length) {
      const token = bytes[position++];
      const literals = length(token >> 4);
      position += literals;
      size += literals;
      if (position === bytes.length && size <= MAX_FILE_BYTES) return size;
      if (position + 2 > bytes.length) break;
      const offset = bytes[position] | (bytes[position + 1] << 8);
      position += 2;
      if (offset === 0 || offset > size) break;
      size += length(token & 15) + 4;
      if (size > MAX_FILE_BYTES) break;
    }
    throw new Error("Данные старого файла повреждены или слишком велики.");
  }

  async function isJpeg(file) {
    const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    return signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
  }

  async function hide(cover, secret) {
    const file = typeof secret !== "string";
    const payload = file ? await filePayload(secret) : {kind: TEXT, bytes: encoder.encode(secret)};
    const filename = encoder.encode(payload.filename ?? "");
    if (filename.length > 65535) throw new Error("Имя файла слишком длинное.");
    const needed = HEADER_SIZE + filename.length + payload.bytes.length;
    const image = await loadImage(cover);
    const canvas = imageCanvas(image);
    const inputIsJpeg = await isJpeg(cover);
    const wasm = await getSteg();
    let pixels = surface(canvas, wasm);

    if (inputIsJpeg && needed <= pixels.capacity(true)) {
      const bytes = pack(payload, pixels, filename);
      pixels.write(bytes, true);
      const jpeg = await saveCanvas(canvas.canvas, "image/jpeg");
      const verification = surface(imageCanvas(await loadImage(jpeg)), wasm);
      if (unpack(verification, true)?.checksum === new DataView(bytes.buffer).getUint32(9)) {
        return {blob: jpeg, converted: false};
      }
      canvas.ctx.drawImage(image, 0, 0);
      pixels = surface(canvas, wasm);
    }
    if (needed > pixels.capacity(false)) {
      throw new Error("В изображении недостаточно места. Выберите изображение большего размера.");
    }
    pixels.write(pack(payload, pixels, filename), false);
    return {blob: await saveCanvas(canvas.canvas, "image/png"), converted: inputIsJpeg};
  }

  async function extract(cover, file) {
    const jpeg = await isJpeg(cover);
    const image = await loadImage(cover);
    const pixels = surface(imageCanvas(image), await getSteg());
    const payload = unpack(pixels, jpeg);
    if (payload) {
      if (payload.kind !== (file ? FILE : TEXT)) {
        throw new Error(file ? "В изображении скрыт текст. Выберите режим «текст»." :
          "В изображении скрыт файл. Выберите режим «файл».");
      }
      if (!file) return decoder.decode(payload.bytes);
      return {
        filename: payload.filename,
        bytes: await runCompressor(payload.bytes, payload.originalSize, false),
      };
    }

    const legacy = readLegacy(pixels, jpeg);
    if (!legacy) throw new Error("Данные в изображении не найдены или повреждены.");
    const text = decoder.decode(legacy);
    const legacyFile = /^data:[^,]*;base64,([a-z0-9+/=]+)$/i.exec(text);
    if (file && legacyFile) {
      const compressed = fromBase64(legacyFile[1]);
      return {
        filename: "извлечённый-файл",
        bytes: await runCompressor(compressed, legacyFileSize(compressed), false),
      };
    }
    if (file || legacyFile) throw new Error("Переключите режим извлечения с текста на файл или обратно.");
    return text;
  }

  return {hide, extract};
})();
