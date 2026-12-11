import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("@/lib/food-sources/usda-key", () => ({
  getUsdaKey: () => "test-key",
  requireUsdaKey: () => "test-key",
  hasUsdaKey: () => true,
  setUsdaKey: () => undefined,
}));


/** The server actions are public endpoints, but USDA purposes are not. */
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, text: async () => JSON.stringify(body) } as Response;
}

const SEARCH_RESPONSE = { foods: [{ fdcId: 1001, description: "Almonds" }] };
const DETAIL_RESPONSE = {
  fdcId: 2438053,
  description: "Spices, turmeric, ground",
  dataType: "SR Legacy",
  publishedDate: "2019-04-01",
  foodCategory: { description: "Spices and Aromatics" },
  foodNutrients: [{ nutrientId: 1008, amount: 312 }],
};

let dir: string;
let actions: typeof import("@/app/actions");
let db: typeof import("@/lib/db/client")["db"];
let resetUsdaCache: typeof import("@/lib/food-sources/usda")["resetUsdaCache"];

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-usda-boundary-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  vi.stubGlobal("fetch", fetchMock);
  actions = await import("@/app/actions");
  ({ db } = await import("@/lib/db/client"));
  ({ resetUsdaCache } = await import("@/lib/food-sources/usda"));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec("DELETE FROM usda_calls");
  fetchMock.mockReset();
  resetUsdaCache();
});

function rows(): Array<Record<string, unknown>> {
  return db.prepare("SELECT * FROM usda_calls").all() as unknown as Array<Record<string, unknown>>;
}

describe("USDA action boundary", () => {
  it("rejects a caller-supplied recipe-plan purpose before any USDA call", async () => {
    const search = await actions.searchUsdaAction("almonds", {
      purpose: "recipe-plan" as never,
    });
    const detail = await actions.importUsdaAction(170567, {
      purpose: "recipe-plan" as never,
    });

    expect(search.ok).toBe(false);
    expect(search.message).toMatch(/not valid/i);
    expect(detail.ok).toBe(false);
    expect(detail.message).toMatch(/not valid/i);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it("records an allowed manual-review purpose on a cache miss", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(SEARCH_RESPONSE));

    const result = await actions.searchUsdaAction("almonds", {
      purpose: "manual-review-search",
      entityType: "recipe",
      entityId: "recipe-preview",
    });

    expect(result.ok).toBe(true);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      purpose: "manual-review-search",
      network: 1,
      entity_type: "recipe",
      entity_id: "recipe-preview",
    });
  });

  it("records a caller-supplied request group, bounded to a short id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(SEARCH_RESPONSE));

    const result = await actions.searchUsdaAction("almonds", {
      purpose: "manual-review-search",
      requestGroupId: "group-1",
    });
    expect(result.ok).toBe(true);
    expect(rows()[0]).toMatchObject({ request_group_id: "group-1" });

    const rejected = await actions.searchUsdaAction("almonds", {
      requestGroupId: 42 as never,
    });
    expect(rejected.ok).toBe(false);
  });

  it("rejects an unknown entityType before any USDA call", async () => {
    const search = await actions.searchUsdaAction("almonds", {
      entityType: "admin" as never,
    });
    const detail = await actions.importUsdaAction(170567, {
      entityType: "admin" as never,
    });

    expect(search.ok).toBe(false);
    expect(search.message).toMatch(/scope/i);
    expect(detail.ok).toBe(false);
    expect(detail.message).toMatch(/scope/i);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it("keeps the no-purpose defaults", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(SEARCH_RESPONSE))
      .mockResolvedValueOnce(jsonResponse(DETAIL_RESPONSE));

    expect((await actions.searchUsdaAction("almonds")).ok).toBe(true);
    expect((await actions.importUsdaAction(2438053)).ok).toBe(true);
    expect(rows().map((row) => row.purpose)).toEqual(["food-search", "food-detail"]);
  });
});
