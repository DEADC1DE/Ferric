import { t } from "./i18n/index.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_GIF_DIRECT_BYTES = 512 * 1024;
export const MAX_IMAGE_DIM = 8192;

export function validateImageFile(file) {
  if (!file || file.size <= 0) return "invalid";
  if (file.size > MAX_IMAGE_BYTES) return "tooLarge";
  return "";
}

export function validateImageDimensions(width, height) {
  if (!width || !height || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) return "invalid";
  return "";
}

/**
 * Interactive cropper modal (pan, zoom, 90° rotate) returning a 128x128 WebP data URL.
 */
export function openImageCropModal(img, { onApply, onClose, parent } = {}) {
  const VIEW_W = 320;
  const VIEW_H = 240;
  const CROP = 160;
  const CROP_X = (VIEW_W - CROP) / 2;
  const CROP_Y = (VIEW_H - CROP) / 2;
  const OUTPUT = 128;

  const backdrop = document.createElement("div");
  backdrop.id = "image-crop-backdrop";
  backdrop.className = "modal-overlay";
  backdrop.tabIndex = -1;
  backdrop.innerHTML = `
    <div class="modal-card crop-modal" role="dialog" aria-modal="true" aria-label="${esc(t("crop.title"))}">
      <div class="modal-header">
        <h3>${esc(t("crop.title"))}</h3>
        <button type="button" id="crop-close" class="btn btn-sm" aria-label="${esc(t("sm.close"))}">×</button>
      </div>
      <div class="crop-stage-wrap">
        <canvas id="crop-canvas" width="${VIEW_W}" height="${VIEW_H}" class="crop-canvas"></canvas>
      </div>
      <div class="crop-controls">
        <span class="crop-zoom-icon" aria-hidden="true">🖼</span>
        <input id="crop-zoom" type="range" min="1" max="3" step="0.02" value="1" aria-label="${esc(t("crop.zoom"))}" />
        <button type="button" id="crop-rotate" class="btn btn-sm" title="${esc(t("crop.rotate"))}" aria-label="${esc(t("crop.rotate"))}">↻</button>
      </div>
      <div class="crop-footer">
        <button type="button" id="crop-reset" class="btn btn-link">${esc(t("crop.reset"))}</button>
        <div class="crop-footer-right">
          <button type="button" id="crop-cancel" class="btn">${esc(t("common.cancel"))}</button>
          <button type="button" id="crop-apply" class="btn btn-primary">${esc(t("crop.apply"))}</button>
        </div>
      </div>
    </div>
  `;
  (parent || document.querySelector("dialog[open]") || document.body).appendChild(backdrop);
  backdrop.focus();

  const canvas = backdrop.querySelector("#crop-canvas");
  const ctx = canvas.getContext("2d");
  const zoomInput = backdrop.querySelector("#crop-zoom");

  let zoom = 1;
  let rotate = 0; // degrees: 0, 90, 180, 270
  let panX = 0;
  let panY = 0;
  let drag = null;

  const baseScale = () => {
    const rot90 = rotate === 90 || rotate === 270;
    const iw = rot90 ? img.height : img.width;
    const ih = rot90 ? img.width : img.height;
    return Math.max(CROP / Math.max(1, iw), CROP / Math.max(1, ih));
  };

  const clampPan = () => {
    const s = baseScale() * zoom;
    const rot90 = rotate === 90 || rotate === 270;
    const drawnW = (rot90 ? img.height : img.width) * s;
    const drawnH = (rot90 ? img.width : img.height) * s;
    const maxX = Math.max(0, (drawnW - CROP) / 2);
    const maxY = Math.max(0, (drawnH - CROP) / 2);
    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
  };

  const drawImageTo = (targetCtx, cx, cy, scaleFactor) => {
    targetCtx.save();
    targetCtx.translate(cx + panX * scaleFactor, cy + panY * scaleFactor);
    targetCtx.rotate((rotate * Math.PI) / 180);
    const s = baseScale() * zoom * scaleFactor;
    targetCtx.scale(s, s);
    targetCtx.drawImage(img, -img.width / 2, -img.height / 2);
    targetCtx.restore();
  };

  const render = () => {
    clampPan();
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = "#111218";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    drawImageTo(ctx, VIEW_W / 2, VIEW_H / 2, 1);

    // Dim everything outside the rounded-square crop mask.
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    ctx.beginPath();
    ctx.rect(0, 0, VIEW_W, VIEW_H);
    ctx.roundRect(CROP_X, CROP_Y, CROP, CROP, 36);
    ctx.fill("evenodd");

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(CROP_X, CROP_Y, CROP, CROP, 36);
    ctx.stroke();
    ctx.restore();
  };

  const close = () => {
    backdrop.remove();
    onClose?.();
  };

  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, px: panX, py: panY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    panX = drag.px + (e.clientX - drag.x);
    panY = drag.py + (e.clientY - drag.y);
    render();
  });
  canvas.addEventListener("pointerup", () => { drag = null; });
  canvas.addEventListener("pointercancel", () => { drag = null; });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom = Math.max(1, Math.min(3, zoom + (e.deltaY < 0 ? 0.1 : -0.1)));
    zoomInput.value = zoom.toFixed(2);
    render();
  }, { passive: false });

  zoomInput.addEventListener("input", () => {
    zoom = Number(zoomInput.value) || 1;
    render();
  });

  backdrop.querySelector("#crop-rotate")?.addEventListener("click", () => {
    rotate = (rotate + 90) % 360;
    render();
  });

  backdrop.querySelector("#crop-reset")?.addEventListener("click", () => {
    zoom = 1;
    rotate = 0;
    panX = 0;
    panY = 0;
    zoomInput.value = "1";
    render();
  });

  backdrop.querySelector("#crop-cancel")?.addEventListener("click", close);
  backdrop.querySelector("#crop-close")?.addEventListener("click", close);
  backdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  backdrop.querySelector("#crop-apply")?.addEventListener("click", () => {
    const out = document.createElement("canvas");
    out.width = OUTPUT;
    out.height = OUTPUT;
    const outCtx = out.getContext("2d");
    const factor = OUTPUT / CROP;
    drawImageTo(outCtx, OUTPUT / 2, OUTPUT / 2, factor);
    const dataUrl = out.toDataURL("image/webp", 0.9);
    close();
    if (onApply) onApply(dataUrl);
  });

  render();
}

export function pickAndCropImage(onDone, { parent, onError } = {}) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.style.display = "none";
  document.body.appendChild(input);
  const cleanup = () => input.remove();
  input.addEventListener("cancel", cleanup);
  input.onchange = () => {
    const file = input.files?.[0];
    cleanup();
    if (!file) return;
    const fileError = validateImageFile(file);
    if (fileError) {
      onError?.(t(fileError === "tooLarge" ? "crop.tooLarge" : "crop.invalid"));
      return;
    }
    if (file.type === "image/gif" && file.size <= MAX_GIF_DIRECT_BYTES) {
      const reader = new FileReader();
      reader.onload = () => onDone(String(reader.result || ""));
      reader.onerror = () => onError?.(t("crop.invalid"));
      reader.readAsDataURL(file);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const revoke = () => URL.revokeObjectURL(objectUrl);
    const img = new Image();
    img.onload = () => {
      const dimError = validateImageDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height);
      if (dimError) {
        revoke();
        onError?.(t("crop.invalid"));
        return;
      }
      openImageCropModal(img, { onApply: onDone, onClose: revoke, parent });
    };
    img.onerror = () => {
      revoke();
      onError?.(t("crop.invalid"));
    };
    img.src = objectUrl;
  };
  input.click();
}
