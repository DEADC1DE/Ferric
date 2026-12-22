import "./nachtglas.css";

// Nachtglas is a skin on the Modern layout: always dark, panes of ready-blurred pictures, no live blur.
export const GLASS_STYLE = "nachtglas";
export const GLASS_BACKGROUNDS = ["berge", "wald", "meer", "sterne", "duenen", "stadt", "regen", "wellen", "pur"];
const STORAGE_KEY = "ferric-glass-background";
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

/** Only the chosen pair is loaded, and only while the skin is on. */
export function applyGlass(on) {
  const root = document.documentElement;
  if (!on) {
    delete root.dataset.glass;
    root.style.removeProperty("--glass-sharp");
    root.style.removeProperty("--glass-blur");
    return;
  }
  const id = readGlassBackground();
  root.dataset.glass = id;
  root.style.setProperty("--glass-sharp", `url("${fileUrl(id, "scharf")}")`);
  root.style.setProperty("--glass-blur", `url("${fileUrl(id, "glas")}")`);
}
