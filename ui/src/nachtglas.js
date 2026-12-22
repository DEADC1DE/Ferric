import "./nachtglas.css";

// Nachtglas is a skin on the Modern layout: always dark, panes of ready-blurred pictures, no live blur.
export const GLASS_STYLE = "nachtglas";
export const GLASS_BACKGROUNDS = ["berge", "wald", "meer", "sterne", "duenen", "stadt", "regen", "wellen", "pur"];
const STORAGE_KEY = "ferric-glass-background";
const BLUR_KEY = "ferric-glass-blur";
/** The slider's middle is the shipped picture: blurred by 24 px and lifted by 30 %. 0 is not blurred. */
export const GLASS_BLUR_DEFAULT = 50;
const files = import.meta.glob("./assets/nachtglas/*.jpg", { eager: true, query: "?url", import: "default" });
const fileUrl = (name, kind) => files[`./assets/nachtglas/${name}-${kind}.jpg`];

export const glassPreviews = () => GLASS_BACKGROUNDS.map((id) => ({ id, url: fileUrl(id, "klein") }));

export function readGlassBackground() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (GLASS_BACKGROUNDS.includes(saved)) return saved;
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

let wanted = "";
let made = { key: "", url: "" };

// Any other strength is drawn once from the sharp picture, at the size of the shipped one, so nothing
// is blurred while the app runs and the panes cost the same at every strength.
function applyPane(id, blur) {
  const set = (url) => document.documentElement.style.setProperty("--glass-blur", `url("${url}")`);
  const key = `${id}:${blur}`;
  wanted = key;
  if (blur === GLASS_BLUR_DEFAULT) return set(fileUrl(id, "glas"));
  if (made.key === key) return set(made.url);
  if (!document.documentElement.style.getPropertyValue("--glass-blur")) set(fileUrl(id, "glas"));
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1360;
    canvas.height = 850;
    const context = canvas.getContext("2d");
    const light = `brightness(${1 + 0.006 * Math.min(blur, GLASS_BLUR_DEFAULT)})`;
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
  image.src = fileUrl(id, "scharf");
}

/** Only the chosen pictures are loaded, and only while the skin is on. */
export function applyGlass(on) {
  const root = document.documentElement;
  if (!on) {
    wanted = "";
    delete root.dataset.glass;
    root.style.removeProperty("--glass-sharp");
    root.style.removeProperty("--glass-blur");
    return;
  }
  const id = readGlassBackground();
  root.dataset.glass = id;
  root.style.setProperty("--glass-sharp", `url("${fileUrl(id, "scharf")}")`);
  applyPane(id, readGlassBlur());
}
