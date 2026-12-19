import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIM,
  validateImageFile,
  validateImageDimensions,
} from "./imageCropModal.js";

test("rejects missing, empty, and oversized image files", () => {
  assert.equal(validateImageFile(null), "invalid");
  assert.equal(validateImageFile({ size: 0 }), "invalid");
  assert.equal(validateImageFile({ size: MAX_IMAGE_BYTES + 1 }), "tooLarge");
  assert.equal(validateImageFile({ size: MAX_IMAGE_BYTES }), "");
  assert.equal(validateImageFile({ size: 1024 }), "");
});

test("rejects empty or excessive image dimensions", () => {
  assert.equal(validateImageDimensions(0, 100), "invalid");
  assert.equal(validateImageDimensions(100, 0), "invalid");
  assert.equal(validateImageDimensions(MAX_IMAGE_DIM + 1, 100), "invalid");
  assert.equal(validateImageDimensions(100, MAX_IMAGE_DIM + 1), "invalid");
  assert.equal(validateImageDimensions(MAX_IMAGE_DIM, MAX_IMAGE_DIM), "");
  assert.equal(validateImageDimensions(128, 128), "");
});
