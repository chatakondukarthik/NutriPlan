/**
 * Image parts for AI calls.
 *
 * Images arrive as base64 from the browser. Types, count, total size and
 * encoding are validated here before anything reaches a provider — the file
 * picker is not a trust boundary for size or MIME.
 *
 * | Policy | Action | Max images | Per image | Total | Types |
 * |---|---|---:|---:|---:|---|
 * | `plan` | `previewRecipeFromPromptAction` | 3 | 5 MB | 10 MB | JPEG, PNG, WebP, GIF |
 * | `label-scan` | `extractFoodAction` | 10 | 5 MB | 12 MB | JPEG, PNG, WebP, GIF, HEIC/HEIF |
 */

import type { ImagePart } from "./types";

export type ImagePolicy = "plan" | "label-scan";

export const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export const LABEL_SCAN_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  ...IMAGE_MIME_TYPES,
  "image/heic",
  "image/heif",
]);

const MB = 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * MB;
export const MAX_IMAGES = 3;
export const MAX_TOTAL_IMAGE_BYTES = 10 * MB;
export const LABEL_SCAN_MAX_IMAGES = 10;
export const LABEL_SCAN_MAX_TOTAL_IMAGE_BYTES = 12 * MB;

interface ImagePolicyLimits {
  maxImages: number;
  maxTotalBytes: number;
  mimeTypes: ReadonlySet<string>;
  typeLabel: string;
}

const IMAGE_POLICIES: Record<ImagePolicy, ImagePolicyLimits> = {
  plan: {
    maxImages: MAX_IMAGES,
    maxTotalBytes: MAX_TOTAL_IMAGE_BYTES,
    mimeTypes: IMAGE_MIME_TYPES,
    typeLabel: "JPEG, PNG, WebP or GIF",
  },
  "label-scan": {
    maxImages: LABEL_SCAN_MAX_IMAGES,
    maxTotalBytes: LABEL_SCAN_MAX_TOTAL_IMAGE_BYTES,
    mimeTypes: LABEL_SCAN_IMAGE_MIME_TYPES,
    typeLabel: "JPEG, PNG, WebP, GIF or HEIC/HEIF",
  },
};

export type ParsedImages =
  | { ok: true; images: ImagePart[] }
  | { ok: false; message: string };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function byteLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length / 4) * 3) - padding;
}

/** Identify an image from its leading bytes; the declared MIME is a claim. */
function sniffImageType(base64: string): string | null {
  const head = Buffer.from(base64.slice(0, 32), "base64");
  if (head.length < 12) return null;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
  if (head.toString("ascii", 0, 3) === "GIF") return "image/gif";
  if (head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  if (head.toString("ascii", 4, 8) === "ftyp") {
    const brand = head.toString("ascii", 8, 12);
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
      return "image/heic";
    }
  }
  return null;
}

function mimeMatches(sniffed: string | null, mimeType: string): boolean {
  if (!sniffed) return false;
  return sniffed === mimeType || (sniffed === "image/heic" && mimeType === "image/heif");
}

/**
 * Accept `undefined` (no photos attached), or a handful of valid image
 * parts. Anything else is refused with a sentence the UI can show verbatim.
 * `skip` is never an option here: every photo is checked before a paid call.
 */
export function parseImageParts(raw: unknown, policy: ImagePolicy = "plan"): ParsedImages {
  const limits = IMAGE_POLICIES[policy];
  if (raw === undefined || raw === null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, message: "That is not a valid image." };
  }
  if (raw.length === 0) return { ok: true, images: [] };
  if (raw.length > limits.maxImages) {
    return { ok: false, message: `At most ${limits.maxImages} photos per call.` };
  }

  const images: ImagePart[] = [];
  let total = 0;

  for (const part of raw) {
    if (!part || typeof part !== "object" || Array.isArray(part)) {
      return { ok: false, message: "That is not a valid image." };
    }
    const record = part as Record<string, unknown>;

    const mimeType = typeof record.mimeType === "string" ? record.mimeType.toLowerCase() : "";
    if (!limits.mimeTypes.has(mimeType)) {
      return { ok: false, message: `That image type is not supported. Use ${limits.typeLabel}.` };
    }

    const data = typeof record.data === "string" ? record.data : "";
    if (data.length === 0) {
      return { ok: false, message: "That image is empty." };
    }
    // base64 encodes 3 bytes into 4 chars; a trailing = pads the remainder.
    if (data.length % 4 !== 0 || !BASE64.test(data)) {
      return { ok: false, message: "That image is not valid base64." };
    }
    const bytes = byteLength(data);
    if (bytes > MAX_IMAGE_BYTES) {
      return { ok: false, message: "One of those images is larger than 5 MB. Pick smaller ones." };
    }
    total += bytes;
    if (total > limits.maxTotalBytes) {
      return {
        ok: false,
        message: `Those photos add up to more than ${limits.maxTotalBytes / MB} MB — attach fewer.`,
      };
    }
    // The declared type is client input. Check bytes after the size limits so
    // an oversized wrong-type file still reports the actionable size error.
    if (!mimeMatches(sniffImageType(data), mimeType)) {
      return { ok: false, message: "That file is not the image type it claims to be." };
    }

    images.push({ mimeType, data });
  }

  return { ok: true, images };
}
