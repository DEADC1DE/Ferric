// The three box widths (as radii) that together spread like a Gaussian of this sigma.
function boxRadii(sigma) {
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  let low = Math.floor(ideal);
  if (low % 2 === 0) low -= 1;
  const small = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
  return [0, 1, 2].map((i) => ((i < small ? low : low + 2) - 1) / 2);
}

// Averages along the rows and writes the result turned by a diagonal, so the next call does the columns.
function boxRows(from, to, width, height, radius) {
  const share = 1 / (2 * radius + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const last = row + width - 1;
    let sum = from[row] * (radius + 1);
    for (let i = 1; i <= radius; i++) sum += from[Math.min(row + i, last)];
    for (let x = 0; x < width; x++) {
      to[x * height + y] = sum * share;
      sum += from[Math.min(row + x + radius + 1, last)] - from[Math.max(row + x - radius, row)];
    }
  }
}

/** `blur(sigma px) brightness(light)` on opaque image data, for WebKitGTK, whose canvas has no `filter`.
    The outermost pixels repeat beyond the edge, so the picture does not fade out there. */
export function blurPixels({ data, width, height }, sigma, light = 1) {
  const radii = boxRadii(sigma);
  const from = new Float32Array(width * height);
  const to = new Float32Array(width * height);
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < from.length; i++) from[i] = data[i * 4 + channel];
    for (const radius of radii) {
      boxRows(from, to, width, height, radius);
      boxRows(to, from, height, width, radius);
    }
    for (let i = 0; i < from.length; i++) data[i * 4 + channel] = from[i] * light;
  }
}
