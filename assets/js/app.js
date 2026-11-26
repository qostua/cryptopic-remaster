"use strict";

const form = document.querySelector(".editor");
const operation = document.querySelectorAll('input[name="operation"]');
const kinds = document.querySelectorAll('input[name="kind"]');
const get = id => document.getElementById(id);
const stepLabel = get("step-label");
const title = get("step-title");
const hint = get("step-hint");
const message = get("message");
const attachment = get("attachment");
const upload = attachment.closest(".upload");
const uploadPreview = get("upload-preview");
const next = get("next");
const back = get("back");
const download = get("download");
const copy = get("copy");
const resultText = get("result-text");
const status = get("status");
const canDrop = matchMedia("(hover: hover) and (pointer: fine)");

const state = {
  operation: "hide",
  kind: "text",
  step: "secret",
  secret: null,
  cover: null,
  result: null,
  previewUrl: null,
  resultUrl: null,
  busy: false,
};

if (new URLSearchParams(location.search).get("mode") === "extract") {
  document.querySelector('input[name="operation"][value="extract"]').checked = true;
}

function report(text = "", error = false) {
  status.textContent = text;
  status.hidden = !text;
  status.toggleAttribute("data-error", error);
}

function releaseUrl(key) {
  if (state[key]) URL.revokeObjectURL(state[key]);
  state[key] = null;
}

function reset() {
  releaseUrl("previewUrl");
  releaseUrl("resultUrl");
  state.operation = Array.from(operation).find(input => input.checked).value;
  state.kind = Array.from(kinds).find(input => input.checked).value;
  state.step = state.operation === "hide" ? "secret" : "cover";
  state.secret = state.cover = state.result = null;
  attachment.value = resultText.value = "";
  report();
  render();
}

function showAttachment(image) {
  const chosen = state[image ? "cover" : "secret"];
  const showPreview = image && Boolean(chosen);
  releaseUrl("previewUrl");
  uploadPreview.hidden = !showPreview;
  get("upload-icon").closest("svg").hidden = showPreview;
  if (showPreview) {
    state.previewUrl = URL.createObjectURL(chosen);
    uploadPreview.src = state.previewUrl;
  } else {
    uploadPreview.removeAttribute("src");
  }
  get("upload-icon").setAttribute("href", image ? "#icon-image" : "#icon-file");
  get("upload-label").textContent = chosen?.name ?? (image ? "Прикрепить картинку" : "Прикрепить файл");
  get("upload-detail").textContent = chosen ? "Нажмите, чтобы заменить" :
    canDrop.matches ? "или перетащите сюда" : image ? "Из галереи или файлов" : "С вашего устройства";
  attachment.accept = image ? "image/*" : "";
}

function render() {
  const hiding = state.operation === "hide";
  get("intro-description").textContent = hiding
    ? "Спрячьте текст или файл в картинке и извлеките его прямо в браузере."
    : "Откройте послание, которое спрятали для вас."
  const file = state.kind === "file";
  const secretStep = state.step === "secret";
  const imageStep = state.step === "cover";
  const done = state.step === "result";
  const textStep = secretStep && !file;
  const imageResult = done && hiding;
  const textResult = done && !hiding && !file;
  const step = secretStep || (!hiding && imageStep) ? 1 : 2;

  stepLabel.textContent = done ? "Готово" : `Шаг ${step} из 2`;
  stepLabel.parentElement.dataset.active = done ? 2 : step;
  get("text-pane").hidden = !textStep;
  get("upload-pane").hidden = !imageStep && (!secretStep || !file);
  get("result-pane").hidden = !done;
  get("result-file").hidden = !done || textResult;
  resultText.hidden = !textResult;
  next.hidden = done;
  back.hidden = secretStep || (!hiding && imageStep);
  back.textContent = done && !hiding ? "Другая картинка" : "Назад";
  copy.hidden = !textResult;
  download.hidden = !done || textResult;

  if (secretStep) {
    title.textContent = file ? "Какой файл спрячем?" : "Что спрячем?";
    hint.textContent = file ? "Выберите файл, который нужно скрыть." : "Введите текст, который будет скрыт в изображении.";
    next.querySelector("span").textContent = "Далее";
    if (file) showAttachment(false);
  } else if (imageStep) {
    title.textContent = hiding ? "Куда спрячем?" : file ? "Извлечь файл" : "Расшифровать послание";
    hint.textContent = hiding ? "Прикрепите картинку, в которую нужно встроить данные." :
      file ? "Прикрепите картинку со скрытым файлом." : "Прикрепите картинку с посланием.";
    next.querySelector("span").textContent = hiding ? "Спрятать" : file ? "Извлечь файл" : "Расшифровать";
    showAttachment(true);
  } else {
    title.textContent = imageResult ? "Секрет спрятан" : textResult ? "Послание расшифровано" : "Файл извлечён";
    hint.textContent = imageResult ? "Скачайте картинку и передайте её как файл." :
      textResult ? "Послание можно скопировать." : "Скачайте файл с исходным именем.";
    if (textResult) {
      resultText.value = state.result.text;
    } else {
      get("result-filename").textContent = state.result.filename;
      const preview = get("result-preview");
      get("result-icon").hidden = imageResult;
      preview.hidden = !imageResult;
      if (imageResult) preview.src = state.resultUrl;
      else preview.removeAttribute("src");
      download.href = state.resultUrl;
      download.download = state.result.filename;
    }
  }
}

function setBusy(value) {
  state.busy = value;
  form.setAttribute("aria-busy", value);
  for (const control of [...operation, ...kinds, attachment, back, next]) control.disabled = value;
}

function choose(file) {
  if (state.busy) return;
  const image = state.step === "cover";
  state[image ? "cover" : "secret"] = file ?? null;
  report();
  showAttachment(image);
}

function focusStep() {
  title.tabIndex = -1;
  title.focus({preventScroll: true});
}

for (const control of [...operation, ...kinds]) control.addEventListener("change", reset);
message.addEventListener("input", () => {
  if (status.hasAttribute("data-error")) report();
});
attachment.addEventListener("change", () => {
  choose(attachment.files[0]);
  attachment.value = "";
});

upload.addEventListener("dragover", event => {
  event.preventDefault();
  if (!state.busy) upload.dataset.dragging = "";
});
upload.addEventListener("dragleave", event => {
  if (!upload.contains(event.relatedTarget)) delete upload.dataset.dragging;
});
upload.addEventListener("drop", event => {
  event.preventDefault();
  delete upload.dataset.dragging;
  if (event.dataTransfer.files[0]) choose(event.dataTransfer.files[0]);
});

back.addEventListener("click", () => {
  if (state.step === "result") {
    state.step = "cover";
    releaseUrl("resultUrl");
    state.result = null;
    if (state.operation === "extract") state.cover = null;
  } else {
    state.step = "secret";
  }
  report();
  render();
  focusStep();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (state.busy || state.step === "result") return;
  report();

  if (state.step === "secret") {
    if (state.kind === "text") state.secret = message.value;
    if (!state.secret) {
      report(state.kind === "text" ? "Введите сообщение." : "Прикрепите файл.", true);
      (state.kind === "text" ? message : attachment).focus();
      return;
    }
    state.step = "cover";
    render();
    focusStep();
    return;
  }

  if (!state.cover) {
    report("Прикрепите картинку.", true);
    attachment.focus();
    return;
  }

  setBusy(true);
  report("Обрабатываем картинку…");
  try {
    if (state.operation === "hide") {
      const {blob, converted} = await steganography.hide(state.cover, state.secret);
      const extension = blob.type === "image/jpeg" ? "jpg" : "png";
      const base = state.cover.name.replace(/\.[^.]+$/, "") || "изображение";
      state.result = {filename: `${base}-cryptopic.${extension}`};
      state.resultUrl = URL.createObjectURL(blob);
      report(converted ? "Картинка сохранена в PNG для сохранности скрытых данных." : "");
    } else if (state.kind === "file") {
      const {bytes, filename} = await steganography.extract(state.cover, true);
      state.result = {filename: filename.replace(/[\/\\\u0000-\u001f\u007f]/g, "_") || "извлечённый-файл"};
      state.resultUrl = URL.createObjectURL(new Blob([bytes], {type: "application/octet-stream"}));
      report();
    } else {
      state.result = {text: await steganography.extract(state.cover, false)};
      report();
    }
    state.step = "result";
    render();
    focusStep();
  } catch (error) {
    report(error instanceof Error ? error.message : "Не удалось обработать картинку.", true);
  } finally {
    setBusy(false);
  }
});

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(resultText.value);
    report("Послание скопировано.");
  } catch {
    resultText.select();
    report("Текст выделен. Скопируйте его через меню браузера.");
  }
});

reset();
