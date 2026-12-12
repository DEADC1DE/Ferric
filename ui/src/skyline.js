// Draw at half resolution for sharp pixel edges. Each channel has a stable skyline.
export function paintSkyline(c, key, choice) {
  const w = (c.width = Math.round(c.clientWidth / 2)),
    h = (c.height = Math.round(c.clientHeight / 2));
  const g = c.getContext("2d");
  let room = 0;
  for (const ch of key) room = (Math.imul(room, 31) + ch.codePointAt(0)) >>> 0;
  let seed = 41 + (room % 1000000) * 987;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    rect = (x, y, a, b, col) => {
      g.fillStyle = col;
      g.fillRect(Math.floor(x), Math.floor(y), Math.ceil(a), Math.ceil(b));
    };
  let sky = g.createLinearGradient(0, 0, 0, h),
    p = [
      ["#39336c", "#a45788", "#ff956c"],
      ["#182d58", "#356397", "#79dcdb"],
      ["#562763", "#c15164", "#ffb467"],
      ["#1b3853", "#3c828c", "#e3c781"],
      ["#393861", "#9e6793", "#f98979"],
    ][choice > 0 && choice < 6 ? choice - 1 : room % 5];
  p.forEach((v, i) => sky.addColorStop(i * 0.36, v));
  rect(0, 0, w, h, sky);
  for (let i = 0; i < w / 4; i++) rect(rnd() * w, rnd() * h * 0.56, 1, 1, "#ffe9c899");
  let x = w * 0.65,
    r = h * 0.28;
  for (let i = -Math.floor(r); i <= r; i++) {
    let a = Math.sqrt(r * r - i * i);
    if (i > 3 && i % 4 === 0) continue;
    rect(x - a, h * 0.48 + i, 2 * a, 1, i < 0 ? "#ffe5ab" : "#ffce87");
  }
  for (let i = 0; i < 28; i++)
    rect(rnd() * w, (0.16 + rnd() * 0.44) * h, rnd() * w * 0.12, 1 + rnd() * 1.5, "#ffb99644");
  for (let j = 0; j < 3; j++) {
    let col = ["#74436a", "#443254", "#211f3c"][j];
    for (let a = 0; a < w; ) {
      let b = 4 + rnd() * 13,
        y = h * (0.57 + j * 0.13 + rnd() * 0.21) - (Math.abs(a - x) / w) * 13;
      if (a > w * 0.82 && a < w * 0.92) y -= h * 0.16;
      rect(a, y, b, h, col);
      if (rnd() > 0.55) rect(a + 2, y - 3, b / 3, 4, col);
      if (rnd() > 0.8) rect(a + 3, y - 9, 1, 10, col);
      for (let xx = a + 2; xx < a + b - 1; xx += 3)
        for (let yy = y + 3; yy < h; yy += 4)
          if (rnd() > 0.68) rect(xx, yy, 1, 2, rnd() > 0.4 ? "#ffbf8599" : "#b493b888");
      a += b + 1;
    }
  }
  let t = w * 0.87;
  for (let i = 0; i < h * 0.64; i++) {
    let q = ((i * i) / h) * 0.24;
    rect(t - q, h * 0.19 + i, 1, 1, "#251d39");
    rect(t + q, h * 0.19 + i, 1, 1, "#251d39");
    if (i % 6 === 0) rect(t - q, h * 0.19 + i, q * 2, 1, "#251d39");
  }
  rect(t, h * 0.1, 1, h * 0.5, "#251d39");
  rect(t - 1, h * 0.1, 3, 2, "#ff765c");
  rect(t - 4, h * 0.36, 9, 3, "#251d39");
}
