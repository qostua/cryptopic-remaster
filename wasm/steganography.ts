// Pixel buffers are RGBA. The JavaScript caller reserves memory for them and the payload.
const BLOCK = 8;

function differenceBasis(rowA: i32, columnA: i32, rowB: i32, columnB: i32): StaticArray<f64> {
  const weights = new StaticArray<f64>(64);
  for (let y = 0; y < BLOCK; y++) {
    for (let x = 0; x < BLOCK; x++) {
      const a = Math.cos((2 * y + 1) * rowA * Math.PI / 16) *
        Math.cos((2 * x + 1) * columnA * Math.PI / 16);
      const b = Math.cos((2 * y + 1) * rowB * Math.PI / 16) *
        Math.cos((2 * x + 1) * columnB * Math.PI / 16);
      weights[y * BLOCK + x] = (a - b) / 4;
    }
  }
  return weights;
}

// Low frequencies survive JPEG encoding better. The second basis reads old containers.
const jpegBasis = differenceBasis(1, 2, 2, 1);
const legacyBasis = differenceBasis(6, 7, 5, 1);

export function pixelCapacity(pixels: usize, pixelCount: i32): i32 {
  let bits = 0;
  for (let i = 0; i < pixelCount; i++) {
    if (load<u8>(pixels + i * 4 + 3) == 255) bits += 3;
  }
  return bits / 8;
}

export function transferPixels(
  pixels: usize, pixelCount: i32, data: usize, length: i32, write: bool, legacy: bool,
): i32 {
  let bit = 0;
  const stop = length * 8;
  for (let i = 0; i < pixelCount && bit < stop; i++) {
    const pixel = pixels + i * 4;
    // Canvas premultiplies alpha. Opaque pixels retain their exact RGB values.
    if (!legacy && load<u8>(pixel + 3) != 255) continue;
    for (let channel = 0; channel < 3 && bit < stop; channel++, bit++) {
      const component = pixel + (legacy ? 2 - channel : channel);
      const value = i32(load<u8>(component));
      const address = data + (bit >> 3);
      const shift = bit & 7;
      if (write) {
        store<u8>(component, u8((value & 254) | ((i32(load<u8>(address)) >> shift) & 1)));
      } else {
        store<u8>(address, load<u8>(address) | u8((value & 1) << shift));
      }
    }
  }
  return bit / 8;
}

function difference(block: usize, stride: i32, basis: StaticArray<f64>, channel: i32): f64 {
  let result: f64 = 0;
  for (let y = 0; y < BLOCK; y++) {
    for (let x = 0; x < BLOCK; x++) {
      const pixel = block + y * stride + x * 4;
      const value = channel >= 0 ? <f64>load<u8>(pixel + channel) :
        0.299 * load<u8>(pixel) + 0.587 * load<u8>(pixel + 1) + 0.114 * load<u8>(pixel + 2);
      result += value * unchecked(basis[y * BLOCK + x]);
    }
  }
  return result;
}

function adjustBlock(block: usize, stride: i32, change: f64): void {
  for (let y = 0; y < BLOCK; y++) {
    for (let x = 0; x < BLOCK; x++) {
      const pixel = block + y * stride + x * 4;
      const offset = change * unchecked(jpegBasis[y * BLOCK + x]);
      for (let channel = 0; channel < 3; channel++) {
        const value = Math.round(load<u8>(pixel + channel) + offset);
        store<u8>(pixel + channel, <u8>Math.max(0, Math.min(255, value)));
      }
    }
  }
}

export function transferJpeg(
  pixels: usize, width: i32, height: i32, data: usize, length: i32, write: bool,
  legacyChannel: i32,
): i32 {
  const legacy = legacyChannel >= 0;
  const columns = width / BLOCK - i32(legacy);
  const rows = height / BLOCK - i32(legacy);
  if (columns <= 0 || rows <= 0) return 0;

  const stride = width * 4;
  const bits = min(length * 8, columns * rows);
  for (let bit = 0; bit < bits; bit++) {
    const x = legacy ? bit / rows : bit % columns;
    const y = legacy ? bit % rows : bit / columns;
    const block = pixels + y * BLOCK * stride + x * BLOCK * 4;
    const address = data + (bit >> 3);
    const shift = bit & 7;
    const current = difference(block, stride, legacy ? legacyBasis : jpegBasis, legacyChannel);
    if (write) {
      const one = ((i32(load<u8>(address)) >> shift) & 1) != 0;
      const target: f64 = one ? 72 : -72;
      if ((one && current < target) || (!one && current > target)) {
        // The squared norm of the difference of two orthonormal DCT vectors is 2.
        adjustBlock(block, stride, (target - current) / 2);
      }
    } else if (current > 0) {
      store<u8>(address, load<u8>(address) | u8(i32(1) << shift));
    }
  }
  return bits / 8;
}

export function checksum(data: usize, length: i32): u32 {
  let crc: u32 = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc ^= load<u8>(data + i);
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >> 1) ^ ((crc & 1) != 0 ? 0xedb88320 : 0);
    }
  }
  return ~crc;
}
