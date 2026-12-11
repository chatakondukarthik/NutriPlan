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


const fetchMock = vi.hoisted(() => vi.fn());

let dir: string;
let db: typeof import("@/lib/db/client")["db"];
let searchUsda: typeof import("@/lib/food-sources/usda")["searchUsda"];
let resetUsdaCache: typeof import("@/lib/food-sources/usda")["resetUsdaCache"];
let activityForGroups: typeof import("@/lib/ai/activity")["activityForGroups"];
let recentActivity: typeof import("@/lib/ai/activity")["recentActivity"];

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-usda-activity-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  vi.stubGlobal("fetch", fetchMock);
  ({ db } = await import("@/lib/db/client"));
  ({ searchUsda, resetUsdaCache } = await import("@/lib/food-sources/usda"));
  ({ activityForGroups } = await import("@/lib/ai/activity"));
  ({ recentActivity } = await import("@/lib/ai/activity"));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec("DELETE FROM usda_calls");
  db.exec("DELETE FROM ai_calls");
  fetchMock.mockReset();
  resetUsdaCache();
});

describe("USDA call ledger", () => {
  it("records a real search with its purpose, group and network spend", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ foods: [{ fdcId: 1001, description: "Water" }] }));
    const foods = await searchUsda("water", {
      purpose: "manual-review-search",
      requestGroupId: "usda-group-1",
      entityType: "recipe",
      entityId: "recipe-1",
    });
    expect(foods).toHaveLength(1);

    const rows = db
      .prepare(`SELECT * FROM usda_calls`)
      .all() as unknown as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      purpose: "manual-review-search",
      kind: "search",
      query: "water",
      cache: "miss",
      network: 1,
      counted: 1,
      status: "ok",
      request_group_id: "usda-group-1",
      entity_type: "recipe",
      entity_id: "recipe-1",
    });
  });

  it("logs a warm cache hit without claiming network spend", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ foods: [] }));
    await searchUsda("paneer", { purpose: "manual-review-search", requestGroupId: "g1" });
    await searchUsda("paneer", { purpose: "manual-review-search", requestGroupId: "g1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const rows = db
      .prepare(`SELECT cache, network, counted FROM usda_calls ORDER BY rowid`)
      .all() as unknown as Array<Record<string, unknown>>;
    expect(rows).toEqual([
      { cache: "miss", network: 1, counted: 1 },
      { cache: "hit", network: 0, counted: 0 },
    ]);
  });

  it("logs an HTTP failure instead of silently reporting no results", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 429));
    await expect(searchUsda("rice", { purpose: "manual-review-search" })).rejects.toThrow(/429/);
    const row = db.prepare(`SELECT status, error FROM usda_calls`).get() as unknown as Record<string, unknown>;
    expect(row).toMatchObject({ status: "failed", error: "HTTP 429" });
  });

  it("turns ledger rows into a readable group with why copy", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ foods: [] }));
    await searchUsda("turmeric", { purpose: "manual-review-search", requestGroupId: "g-review" });
    const activity = activityForGroups(["g-review"]);
    expect(activity.groups).toHaveLength(1);
    expect(activity.groups[0]).toMatchObject({
      source: "usda",
      groupId: "g-review",
      title: "Manual USDA search",
      networkCalls: 1,
      attempts: 1,
    });
    expect(activity.groups[0].why).toMatch(/did not search automatically/);
  });

  it("does not render an arbitrary stored purpose as a title", () => {
    db.prepare(
      `INSERT INTO usda_calls
         (id, purpose, kind, query, cache, network, counted, status, request_group_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "forged-row",
      "caller-chosen-title",
      "search",
      "almonds",
      "miss",
      1,
      1,
      "ok",
      "forged-group",
      new Date().toISOString(),
    );

    const activity = activityForGroups(["forged-group"]);
    expect(activity.groups).toHaveLength(1);
    expect(activity.groups[0].purpose).toBe("unknown");
    expect(activity.groups[0].title).toBe("External call");
    expect(activity.groups[0].why).not.toContain("caller-chosen-title");
  });

  it("keeps AI calls from earlier days in the settings activity window", () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    db.prepare(
      `INSERT INTO ai_calls
         (id, provider, model, capability, purpose, request_group_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "ai-yesterday",
      "gemini",
      "test-model",
      "text",
      "recipe-plan",
      "ai-group-yesterday",
      "ok",
      yesterday,
    );

    const activity = recentActivity();

    expect(activity.aiAttempts).toBe(1);
    expect(activity.groups).toHaveLength(1);
    expect(activity.groups[0]).toMatchObject({
      source: "ai",
      groupId: "ai-group-yesterday",
      title: "Recipe plan (text)",
    });
  });
});
