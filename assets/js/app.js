"use strict";

const encryption = document.querySelector(".encryption");
const direction = document.querySelector(".encryption_toggle");
const typeButtons = document.querySelectorAll(".encryption_toggle-label-btn--text");
const status = document.querySelector(".encryption_status");
let fileMode = false;
let mode;
let busy = false;

function showMode() {
  const operation = direction.checked ? "decipher" : "encrypt";
  mode = fileMode ? operation + "-file" : operation;
  encryption.className = "encryption encryption--" + mode;
  for (const button of typeButtons) button.textContent = fileMode ? "файл" : "текст";
  status.textContent = "";
}

direction.addEventListener("change", () => {
  fileMode = false;
  showMode();
});
for (const button of typeButtons) {
  button.addEventListener("click", () => {
    fileMode = !fileMode;
    showMode();
  });
}
showMode();

function setBusy(value) {
  busy = value;
  for (const control of [direction, ...typeButtons, ...encryption.querySelectorAll("form button, form input")]) {
    control.disabled = value;
  }
}

function download(bytes, filename) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([bytes], {type: "application/octet-stream"}));
  link.href = url;
  link.download = filename.replace(/[\/\\\u0000-\u001f\u007f]/g, "_") || "извлечённый-файл";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function configureForm(formMode) {
  const form = document.querySelector(".encryption_form--" + formMode);
  const fileInput = form.querySelector("#secret-file");
  const cover = form.querySelector(".encryption_form-picture-input[accept]");
  const text = form.querySelector(".encryption_form-text-input");
  const preview = form.querySelector(".encryption_form-downloaded-pic");
  const result = form.querySelector(".encryption_form-download");
  const encrypt = formMode.startsWith("encrypt");
  const downloadClass = encrypt ? "encryption_form--downloaded-pic" : "encryption_form--downloaded-pic1";
  let previewUrl;
  let resultUrl;

  cover.addEventListener("change", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const selected = cover.files[0];
    if (selected) {
      previewUrl = URL.createObjectURL(selected);
      preview.src = previewUrl;
    } else {
      previewUrl = undefined;
      preview.removeAttribute("src");
    }
    form.classList.toggle(downloadClass, Boolean(selected));
    status.textContent = "";
  });

  fileInput?.addEventListener("change", () => {
    form.classList.toggle("encryption_form--downloaded-file", Boolean(fileInput.files[0]));
    status.textContent = "";
  });

  form.querySelector(".encryption_form-btn--back").addEventListener("click", () => {
    form.dataset.stepCount = Math.max(1, Number(form.dataset.stepCount) - 1);
    status.textContent = "";
  });

  async function advance() {
    if (busy || mode !== formMode) return;
    const step = Number(form.dataset.stepCount);
    status.textContent = "";

    if (encrypt && step === 1) {
      if (fileInput ? !fileInput.files[0] : !text.value) {
        status.textContent = fileInput ? "Выберите файл." : "Введите сообщение.";
        return;
      }
      form.dataset.stepCount = 2;
      return;
    }
    if ((encrypt && step !== 2) || (!encrypt && step !== 1)) return;

    const picture = cover.files[0];
    if (!picture) {
      status.textContent = "Выберите изображение.";
      return;
    }

    setBusy(true);
    status.textContent = "Обработка изображения…";
    try {
      if (encrypt) {
        const secret = fileInput ? fileInput.files[0] : text.value;
        const {blob, converted} = await steganography.hide(picture, secret);
        if (resultUrl) URL.revokeObjectURL(resultUrl);
        resultUrl = URL.createObjectURL(blob);
        const extension = blob.type === "image/jpeg" ? "jpg" : "png";
        result.href = resultUrl;
        result.download = picture.name.replace(/\.[^.]+$/, "") + "-cryptopic." + extension;
        result.title = "Скачать изображение";
        result.querySelector("img").src = resultUrl;
        form.dataset.stepCount = 3;
        status.textContent = converted ? "Изображение сохранено в PNG. Нажмите на него, чтобы скачать." : "";
      } else {
        const extracted = await steganography.extract(picture, formMode === "decipher-file");
        if (formMode === "decipher-file") {
          download(extracted.bytes, extracted.filename);
          status.textContent = "Файл извлечён.";
        } else {
          text.value = extracted;
          form.dataset.stepCount = 2;
          status.textContent = "";
        }
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Не удалось обработать изображение.";
    } finally {
      setBusy(false);
    }
  }

  form.querySelector(".encryption_form-btn--next").addEventListener("click", advance);
  form.addEventListener("submit", event => {
    event.preventDefault();
    advance();
  });
}

for (const formMode of ["encrypt", "encrypt-file", "decipher", "decipher-file"]) {
  configureForm(formMode);
}

for (const section of document.querySelectorAll(".info_how")) {
  const icons = section.querySelectorAll(".info_how-scheme-icon");
  const descriptions = section.querySelectorAll(".info_how-text");
  for (const icon of icons) {
    icon.addEventListener("click", () => {
      for (const item of icons) {
        item.classList.toggle("info_how-scheme-icon--active", item === icon);
      }
      for (const description of descriptions) {
        description.classList.toggle("info_how-text--active", description.dataset.count === icon.dataset.count);
      }
    });
  }
}
