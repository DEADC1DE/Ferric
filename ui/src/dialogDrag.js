// Dialogs move by their title. Only <dialog> elements: they stay in the page until they close.
const HANDLES = "dialog :is(h2, h3, .ircv3-head-row, .av-head)";

export function initDialogDrag() {
  document.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || !down.target.closest?.(HANDLES) || down.target.closest("button, input, select, a")) return;
    const dialog = down.target.closest("dialog");
    const [x, y = 0] = dialog.style.translate.split(" ").map((v) => parseFloat(v) || 0);
    // The pointer stays inside the window, so the title can always be caught again.
    const clamp = (v, max) => Math.min(Math.max(v, 0), max);
    const move = (e) => {
      dialog.style.translate = `${x + clamp(e.clientX, innerWidth) - down.clientX}px ${y + clamp(e.clientY, innerHeight) - down.clientY}px`;
    };
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  });
}
