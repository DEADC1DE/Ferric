import "./nachtglas.css";

// Nachtglas is a skin on the Modern layout: always dark, panes of ready-blurred pictures, no live blur.
export const GLASS_STYLE = "nachtglas";
export const GLASS_OWN = "eigenes";
export const GLASS_BACKGROUNDS = ["berge", "wald", "meer", "sterne", "duenen", "stadt", "regen", "wellen", "pur", GLASS_OWN];
const STORAGE_KEY = "ferric-glass-background";
const BLUR_KEY = "ferric-glass-blur";
const DIM_KEY = "ferric-glass-dim";
// The own picture is kept as a data URL under a "ferric-" key, so it travels with ferric.db.
const OWN_KEY = "ferric-glass-own";
export const GLASS_DIM_DEFAULT = 50;
/** The slider's middle is the shipped picture: blurred by 24 px and lifted by 30 %. 0 is not blurred. */
export const GLASS_BLUR_DEFAULT = 50;
const files = import.meta.glob("./assets/nachtglas/*.jpg", { eager: true, query: "?url", import: "default" });
const fileUrl = (name, kind) => files[`./assets/nachtglas/${name}-${kind}.jpg`];

let own = { data: "", url: "" };

export function readOwnPicture() {
  try { return localStorage.getItem(OWN_KEY) || ""; } catch { return ""; }
}

export function restoreOwnPicture(data) {
  try {
    if (data) localStorage.setItem(OWN_KEY, data);
    else localStorage.removeItem(OWN_KEY);
  } catch { }
}

// A blob URL: a long data URL in a CSS variable would be carried through every style pass.
function ownUrl() {
  const data = readOwnPicture();
  if (data !== own.data) {
    if (own.url) URL.revokeObjectURL(own.url);
    let url = "";
    try {
      const bytes = Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      if (bytes.length) url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    } catch { }
    own = { data, url };
  }
  return own.url;
}

/** Fits the chosen photo to the window format and keeps it; a bright one is darkened like the others. */
export async function saveOwnPicture(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1200;
  const context = canvas.getContext("2d");
  const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
  const [width, height] = [bitmap.width * scale, bitmap.height * scale];
  const draw = () => context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  draw();
  const probe = document.createElement("canvas");
  probe.width = 48;
  probe.height = 30;
  const small = probe.getContext("2d");
  small.drawImage(canvas, 0, 0, probe.width, probe.height);
  const pixels = small.getImageData(0, 0, probe.width, probe.height).data;
  let light = 0;
  for (let i = 0; i < pixels.length; i += 4) light += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
  light /= probe.width * probe.height;
  if (light > 70) {
    context.filter = `brightness(${70 / light})`;
    draw();
  }
  bitmap.close();
  localStorage.setItem(OWN_KEY, canvas.toDataURL("image/jpeg", 0.82));
}

const sharpUrl = (id) => (id === GLASS_OWN ? ownUrl() : fileUrl(id, "scharf"));
export const glassPreviews = () => GLASS_BACKGROUNDS.map((id) => ({ id, url: id === GLASS_OWN ? ownUrl() : fileUrl(id, "klein") }));

export function readGlassBackground() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (GLASS_BACKGROUNDS.includes(saved) && (saved !== GLASS_OWN || readOwnPicture())) return saved;
  } catch { }
  return GLASS_BACKGROUNDS[0];
}

export function saveGlassBackground(id) {
  if (!GLASS_BACKGROUNDS.includes(id)) return;
  try { localStorage.setItem(STORAGE_KEY, id); } catch { }
}

export function readGlassBlur() {
  try {
    const saved = localStorage.getItem(BLUR_KEY);
    const value = Number(saved);
    if (saved !== null && value >= 0 && value <= 100) return value;
  } catch { }
  return GLASS_BLUR_DEFAULT;
}

export function saveGlassBlur(value) {
  const blur = Number(value);
  if (!(blur >= 0 && blur <= 100)) return;
  try { localStorage.setItem(BLUR_KEY, String(blur)); } catch { }
}

export function readGlassDim() {
  try {
    const saved = localStorage.getItem(DIM_KEY);
    const value = Number(saved);
    if (saved !== null && value >= 0 && value <= 100) return value;
  } catch { }
  return GLASS_DIM_DEFAULT;
}

export function saveGlassDim(value) {
  const dim = Number(value);
  if (!(dim >= 0 && dim <= 100)) return;
  try { localStorage.setItem(DIM_KEY, String(dim)); } catch { }
}

/** Scales the dark tint: 50 is the usual look, 0 leaves 30 % of it, 100 nearly half as much again. */
const dimFactor = (dim) => (dim <= 50 ? 0.3 + (dim / 50) * 0.7 : 1 + ((dim - 50) / 50) * 0.45);

let wanted = "";
let made = { key: "", url: "" };

// Any other strength is drawn once from the sharp picture, at the size of the shipped one, so nothing
// is blurred while the app runs and the panes cost the same at every strength.
function applyPane(id, blur) {
  const set = (url) => document.documentElement.style.setProperty("--glass-blur", `url("${url}")`);
  const shipped = id !== GLASS_OWN;
  const sharp = sharpUrl(id);
  const key = `${sharp}:${blur}`;
  wanted = key;
  if (shipped && blur === GLASS_BLUR_DEFAULT) return set(fileUrl(id, "glas"));
  if (made.key === key) return set(made.url);
  if (!document.documentElement.style.getPropertyValue("--glass-blur")) set(shipped ? fileUrl(id, "glas") : sharp);
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1360;
    canvas.height = 850;
    const context = canvas.getContext("2d");
    // The drawn pictures are dark and get lifted behind the glass; a photo stays as it is.
    const light = `brightness(${shipped ? 1 + 0.006 * Math.min(blur, GLASS_BLUR_DEFAULT) : 1})`;
    // An unblurred copy underneath keeps the blurred one from fading out at the edges.
    context.filter = light;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.filter = `blur(${blur * 0.48}px) ${light}`;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob || wanted !== key) return;
      const old = made.url;
      made = { key, url: URL.createObjectURL(blob) };
      set(made.url);
      if (old) URL.revokeObjectURL(old);
    }, "image/jpeg", 0.9);
  };
  image.src = sharp;
}

/** Only the chosen pictures are loaded, and only while the skin is on. */
export function applyGlass(on) {
  const root = document.documentElement;
  if (!on) {
    wanted = "";
    delete root.dataset.glass;
    root.style.removeProperty("--glass-sharp");
    root.style.removeProperty("--glass-blur");
    root.style.removeProperty("--glass-dim");
    return;
  }
  const id = readGlassBackground();
  root.dataset.glass = id;
  root.style.setProperty("--glass-dim", String(dimFactor(readGlassDim())));
  root.style.setProperty("--glass-sharp", `url("${sharpUrl(id)}")`);
  applyPane(id, readGlassBlur());
}
