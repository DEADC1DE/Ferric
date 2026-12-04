/**
 * Row windowing for the message log. Only the rows near the view are in the DOM; the space above and
 * below them is two spacer elements whose heights come from the row heights. Pure functions: the DOM
 * and the measured heights live in main.js.
 */

/** Prefix sums of row heights: offsets[i] is the top of row i, offsets[n] the total height. */
export function buildOffsets(heights) {
  const offsets = new Float64Array(heights.length + 1);
  for (let i = 0; i < heights.length; i++) offsets[i + 1] = offsets[i] + heights[i];
  return offsets;
}

/** Index of the row that covers position y, clamped to the list. Rows of zero height are skipped. */
export function rowAt(offsets, y) {
  const n = offsets.length - 1;
  if (n <= 0 || y <= 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Rows [lo, hi) that the band [top - overscan, top + viewport + overscan] touches. The band is the
 * visible part of the log plus `overscan` pixels on each side, so small scrolls need no DOM change.
 */
export function windowRange(offsets, top, viewport, overscan) {
  const n = offsets.length - 1;
  if (n <= 0) return { lo: 0, hi: 0 };
  const total = offsets[n];
  const start = Math.min(Math.max(0, top), total);
  const lo = rowAt(offsets, Math.max(0, start - overscan));
  const end = start + viewport + overscan;
  const hi = end >= total ? n : Math.min(n, Math.max(lo + 1, rowAt(offsets, end) + 1));
  return { lo, hi };
}
