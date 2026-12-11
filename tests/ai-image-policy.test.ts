import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Label scans have a different image policy from recipe plans. Keep the
 * action-side acceptance here so the shared parser test stays policy-agnostic.
 */
const extractFromImage = vi.hoisted(() =>
  vi.fn(async (_images: unknown, _note?: string) => ({ name: "Probe", rationale: "ok" })),
);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/client")>();
  return { ...actual, isAiEnabled: () => true };
});
vi.mock("@/lib/ai/extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/extract")>();
  return {
    ...actual,
    extractFoodFromImage: (images: unknown, note?: string) => extractFromImage(images, note),
  };
});

const MB = 1024 * 1024;

function image(mimeType = "image/png", bytes = 32): string {
  const buffer = Buffer.alloc(bytes, 7);
  if (mimeType === "image/png") {
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  } else {
    Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]).copy(buffer);
  }
  return buffer.toString("base64");
}

function parts(count: number, mimeType = "image/png", bytes = 32) {
  return Array.from({ length: count }, () => ({ mimeType, data: image(mimeType, bytes) }));
}

let dir: string;
let actions: typeof import("@/app/actions");

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-ai-image-policy-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  actions = await import("@/app/actions");
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  extractFromImage.mockClear();
});

describe("extractFoodAction image policy", () => {
  it("accepts ten small images", async () => {
    const result = await actions.extractFoodAction({ mode: "image", images: parts(10) });
    expect(result.ok).toBe(true);
    expect(extractFromImage).toHaveBeenCalledTimes(1);
    expect(extractFromImage.mock.calls[0][0]).toHaveLength(10);
  });

  it("rejects eleven images before the extractor runs", async () => {
    const result = await actions.extractFoodAction({ mode: "image", images: parts(11) });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/at most 10/i);
    expect(extractFromImage).not.toHaveBeenCalled();
  });

  it("rejects a declared type that does not match the bytes", async () => {
    const result = await actions.extractFoodAction({
      mode: "image",
      images: [{ mimeType: "image/png", data: Buffer.alloc(32, 7).toString("base64") }],
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not the image type/i);
    expect(extractFromImage).not.toHaveBeenCalled();
  });

  it("rejects non-base64 data", async () => {
    const result = await actions.extractFoodAction({
      mode: "image",
      images: [{ mimeType: "image/png", data: "<svg>not base64</svg>" }],
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not valid base64/i);
  });

  it("rejects one image over 5 MB", async () => {
    const result = await actions.extractFoodAction({
      mode: "image",
      images: parts(1, "image/png", 5 * MB + 3),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/larger than 5 MB/i);
  });

  it("rejects an aggregate over 12 MB", async () => {
    const result = await actions.extractFoodAction({
      mode: "image",
      images: parts(3, "image/png", 4 * MB + 300 * 1024),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/more than 12 MB/i);
  });

  it.each(["image/heic", "image/heif"])("accepts label-scan %s", async (mimeType) => {
    const result = await actions.extractFoodAction({
      mode: "image",
      images: [{ mimeType, data: image("image/heic") }],
    });
    expect(result.ok).toBe(true);
    expect(extractFromImage).toHaveBeenCalledTimes(1);
  });
});
