import { describe, expect, it } from "vitest";
import {
  LABEL_SCAN_MAX_IMAGES,
  LABEL_SCAN_MAX_TOTAL_IMAGE_BYTES,
  MAX_IMAGES,
  MAX_TOTAL_IMAGE_BYTES,
  parseImageParts,
} from "@/lib/ai/images";

/**
 * Server actions receive base64 images from the browser, so the parser is
 * the trust boundary between a file picker and a paid AI call.
 */

/** Real leading bytes: `parseImageParts` checks the declared type against them. */
const MAGIC: Record<string, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/gif": [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  "image/heic": [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
};

function image(mimeType = "image/png", bytes = 32): string {
  const buffer = Buffer.alloc(bytes, 7);
  Buffer.from(MAGIC[mimeType]).copy(buffer);
  return buffer.toString("base64");
}

const VALID = image();

function oversized(): string {
  // One extra 3-byte group over the 5 MB per-image cap.
  return image("image/png", 5 * 1024 * 1024 + 3);
}

function manyTotal(): string[] {
  // Three images of just over 4 MB each: valid per-image, over the 10 MB total.
  const each = image("image/png", 4 * 1024 * 1024 + 600 * 1024);
  return [each, each, each];
}

describe("parseImageParts", () => {
  it("accepts no photo at all", () => {
    expect(parseImageParts(undefined)).toEqual({ ok: true, images: [] });
    expect(parseImageParts(null)).toEqual({ ok: true, images: [] });
  });

  it("accepts up to three images and keeps their bytes verbatim", () => {
    const input = Array.from({ length: MAX_IMAGES }, () => ({
      mimeType: "image/png",
      data: VALID,
    }));
    const result = parseImageParts(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.images).toEqual(input);
  });

  it("refuses a fourth image", () => {
    const input = Array.from({ length: MAX_IMAGES + 1 }, () => ({
      mimeType: "image/png",
      data: VALID,
    }));
    const result = parseImageParts(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/at most 3/i);
  });

  it("refuses images whose total exceeds 10 MB", () => {
    const result = parseImageParts(
      manyTotal().map((data) => ({ mimeType: "image/png", data })),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/more than 10 MB/i);
  });

  it("accepts jpeg, webp and gif but not other image types", () => {
    for (const mimeType of ["image/jpeg", "image/png", "image/webp", "image/gif"]) {
      expect(parseImageParts([{ mimeType, data: image(mimeType) }]).ok).toBe(true);
    }
    for (const mimeType of ["image/tiff", "image/svg+xml", "image/bmp", "application/pdf"]) {
      const result = parseImageParts([{ mimeType, data: VALID }]);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(/not supported/i);
    }
  });

  it("refuses bytes that do not match their declared image type", () => {
    // A .exe (or any non-image bytes) labelled image/png must not reach a
    // paid provider. Both AI actions share this parser.
    const result = parseImageParts([
      { mimeType: "image/png", data: Buffer.alloc(32, 7).toString("base64") },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/not the image type/i);
  });

  it("refuses data that is not base64", () => {
    for (const data of ["!!!", "abc", "a===", "====", "a b c d"]) {
      const result = parseImageParts([{ mimeType: "image/png", data }]);
      expect(result.ok).toBe(false);
    }
  });

  it("refuses one image larger than 5 MB", () => {
    const result = parseImageParts([{ mimeType: "image/png", data: oversized() }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/larger than 5 MB/i);
  });

  it("refuses malformed parts", () => {
    expect(parseImageParts("not an array").ok).toBe(false);
    expect(parseImageParts([null]).ok).toBe(false);
    expect(parseImageParts([["image/png"]]).ok).toBe(false);
    expect(parseImageParts([{ mimeType: "image/png" }]).ok).toBe(false);
    expect(parseImageParts([{ data: VALID }]).ok).toBe(false);
    expect(parseImageParts([{ mimeType: "image/png", data: 42 }]).ok).toBe(false);
  });

  it("exports the total cap the client mirrors", () => {
    expect(MAX_TOTAL_IMAGE_BYTES).toBe(10 * 1024 * 1024);
    expect(LABEL_SCAN_MAX_TOTAL_IMAGE_BYTES).toBe(12 * 1024 * 1024);
  });

  it("accepts ten label-scan images and rejects eleven", () => {
    const data = image();
    const parts = (count: number) => Array.from({ length: count }, () => ({ mimeType: "image/png", data }));
    expect(parseImageParts(parts(LABEL_SCAN_MAX_IMAGES), "label-scan").ok).toBe(true);

    const result = parseImageParts(parts(LABEL_SCAN_MAX_IMAGES + 1), "label-scan");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/at most 10/i);
  });

  it("bounds label-scan aggregate at 12 MB", () => {
    const each = image("image/png", 4 * 1024 * 1024 + 300 * 1024);
    const result = parseImageParts(
      Array.from({ length: 3 }, () => ({ mimeType: "image/png", data: each })),
      "label-scan",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/more than 12 MB/i);
  });

  it("accepts HEIC/HEIF only for label scan", () => {
    const heic = image("image/heic");
    expect(parseImageParts([{ mimeType: "image/heic", data: heic }], "label-scan").ok).toBe(true);
    expect(parseImageParts([{ mimeType: "image/heif", data: heic }], "label-scan").ok).toBe(true);

    const plan = parseImageParts([{ mimeType: "image/heic", data: heic }]);
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.message).toMatch(/not supported/i);
  });

  it("still checks label-scan bytes against the declared type", () => {
    const result = parseImageParts(
      [{ mimeType: "image/png", data: Buffer.alloc(32, 7).toString("base64") }],
      "label-scan",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/not the image type/i);
  });
});
