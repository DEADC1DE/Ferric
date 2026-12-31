import test from "node:test";
import assert from "node:assert/strict";
import { blurPixels } from "./blurPixels.js";

function picture(width, height, color) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
}

test("a plain picture stays plain up to its edges", () => {
  const image = picture(40, 25, () => [30, 90, 200]);
  blurPixels(image, 7.2);
  assert.deepEqual(image, picture(40, 25, () => [30, 90, 200]));
});

test("strength 0 changes nothing", () => {
  const color = (x, y) => [(x * 37 + y * 11) % 256, (x * 5) % 256, (y * 53) % 256];
  const image = picture(31, 17, color);
  blurPixels(image, 0);
  assert.deepEqual(image, picture(31, 17, color));
});

test("a sharp edge spreads like a Gaussian in both directions", () => {
  // The edge lies at 149.5, so these sigmas meet whole pixels.
  for (const sigma of [2.5, 7.5, 24.5]) {
    for (const across of [true, false]) {
      const image = picture(300, 300, (x, y) => ((across ? x : y) < 150 ? [0, 0, 0] : [250, 250, 250]));
      blurPixels(image, sigma);
      const at = (n) => image.data[(across ? 150 * 300 + n : n * 300 + 150) * 4];
      // One sigma beyond the edge a Gaussian has reached 84 %, one before it 16 %.
      assert.ok(Math.abs(at(149.5 + sigma) / 250 - 0.84) < 0.04, `sigma ${sigma}: ${at(149.5 + sigma)}`);
      assert.ok(Math.abs(at(149.5 - sigma) / 250 - 0.16) < 0.04, `sigma ${sigma}: ${at(149.5 - sigma)}`);
    }
  }
});

test("the brightness is applied, stops at white and leaves the opacity alone", () => {
  const image = picture(8, 8, () => [100, 200, 250]);
  blurPixels(image, 3, 1.3);
  assert.deepEqual([...image.data.slice(0, 4)], [130, 255, 255, 255]);
});
