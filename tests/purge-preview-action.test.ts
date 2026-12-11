import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PurgeCategoryId, PurgePreview } from "@/lib/db/purge";

/**
 * A destructive workflow must never confuse "could not read the counts" with
 * "there is nothing here". The action marks the failure, refuses to delete,
 * and still returns a safe zeroed scaffold for the panel to render.
 */

const getPurgePreview = vi.hoisted(() => vi.fn());
const purgeData = vi.hoisted(() => vi.fn());
const purgeCategories = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/purge", () => ({
  getPurgePreview: (...args: unknown[]) => getPurgePreview(...args),
  purgeData: (...args: unknown[]) => purgeData(...args),
  purgeCategories: (...args: unknown[]) => purgeCategories(...args),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));

let dir: string;
let actions: typeof import("@/app/actions");

const CATEGORY = {
  id: "recipes" as PurgeCategoryId,
  label: "Recipes",
  unit: "recipe",
  description: "Shared recipes and their versions.",
};

function preview(overrides: Partial<PurgePreview> = {}): PurgePreview {
  return {
    scope: "household",
    personId: null,
    personName: null,
    categories: [{ ...CATEGORY, count: 2, blockers: [] }],
    ...overrides,
  };
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-purge-preview-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  actions = await import("@/app/actions");
});

beforeEach(() => {
  getPurgePreview.mockReset();
  purgeData.mockReset();
  purgeCategories.mockReset();
  getPurgePreview.mockImplementation(() => preview());
  purgeCategories.mockImplementation(() => [CATEGORY]);
  purgeData.mockReturnValue({
    ok: true,
    deleted: { recipes: 2 },
    filesRemoved: 0,
    warnings: [],
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("purge preview failure", () => {
  it("returns real counts when the read succeeds", async () => {
    const result = await actions.purgePreviewAction("household");

    expect(result).toEqual(preview());
    expect(result.unavailable).toBeUndefined();
  });

  it("marks a failed read as unavailable instead of nothing to delete", async () => {
    getPurgePreview.mockImplementationOnce(() => {
      throw new Error("database is locked");
    });

    const result = await actions.purgePreviewAction("household");

    expect(result.unavailable).toBe(true);
    expect(result.message).toBe("Counts unavailable — try again.");
    expect(result.categories).toHaveLength(1);
    expect(result.categories[0].count).toBe(0);
  });

  it("refuses a delete when counts could not be read", async () => {
    getPurgePreview.mockImplementation(() => {
      throw new Error("database is locked");
    });

    const result = await actions.purgeDataAction("household", ["recipes"]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected the delete to be refused");
    expect(result.message).toBe("Counts unavailable — try again.");
    expect(result.preview.unavailable).toBe(true);
    expect(purgeData).not.toHaveBeenCalled();
  });
});
