import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The per-row retry is a public server action. It is one counted call, it
 * carries only provenance the server can revalidate, and it never writes a
 * food — the review radio remains the only authority to save.
 */

const complete = vi.hoisted(() => vi.fn());
const searchUsda = vi.hoisted(() => vi.fn(async (_query: string, _options?: unknown) => []));
const getUsdaFood = vi.hoisted(() => vi.fn(async (_id: string, _options?: unknown) => null));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/client")>();
  return {
    ...actual,
    complete: (input: unknown) => complete(input),
    getAiConfig: () => ({ provider: "fake", enabled: true, model: "test" }),
    isAiEnabled: () => true,
    aiStatus: () => ({ enabled: true, hasKey: true, provider: "fake", model: "test" }),
  };
});
vi.mock("@/lib/ai/secrets", () => ({
  hasKey: () => true,
  getKey: () => "test-key",
  setKey: () => undefined,
  deleteKey: () => undefined,
}));
vi.mock("@/lib/food-sources/usda", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/food-sources/usda")>();
  return {
    ...actual,
    searchUsda: (query: string, options?: unknown) => searchUsda(query, options),
    getUsdaFood: (id: string, options?: unknown) => getUsdaFood(id, options),
  };
});

function png(): string {
  const buffer = Buffer.alloc(32, 7);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  return buffer.toString("base64");
}

const VALUE = {
  nutrient: "ENERC_KCAL",
  amountPer100g: 140,
  reason: "Typical dry roasted thigh",
  confidence: "low",
};

const PRIOR_VALUE = {
  code: "ENERC_KCAL",
  amountPer100g: 120,
  confidence: "low",
  reason: "[low] Typical cooked thigh",
};

let dir: string;
let actions: typeof import("@/app/actions");
let db: typeof import("@/lib/db/client")["db"];
let foods: typeof import("@/lib/db/foods");
let serializeAiCallContext: typeof import("@/lib/ai/types")["serializeAiCallContext"];

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-retry-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "retry.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  actions = await import("@/app/actions");
  db = (await import("@/lib/db/client")).db;
  foods = await import("@/lib/db/foods");
  ({ serializeAiCallContext } = await import("@/lib/ai/types"));
  await foods.listFoods();
});

beforeEach(() => {
  db.exec("DELETE FROM ai_calls; DELETE FROM usda_calls;");
  complete.mockReset();
  complete.mockResolvedValue({ text: JSON.stringify({ values: [VALUE], notes: "" }) });
  searchUsda.mockClear();
  getUsdaFood.mockClear();
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function request(): Record<string, any> {
  return complete.mock.calls[0][0] as Record<string, any>;
}

describe("retryPlanFoodAction", () => {
  it("makes exactly one counted call with the note, photo and revalidated plan context", async () => {
    const before = foods.listCapturedFoods().length;
    const result = await actions.retryPlanFoodAction({
      key: "chicken thigh",
      name: "Chicken thigh",
      note: "dry roasted, not raw",
      images: [{ mimeType: "image/png", data: png() }],
      activityGroupId: "plan-group",
      prior: {
        origin: "plan-ai",
        values: [PRIOR_VALUE],
        notes: "from the plan call",
      },
    });

    expect(result.ok, result.message).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(request().call).toMatchObject({
      purpose: "ingredient-revision",
      groupId: "plan-group",
      target: { type: "preview" },
    });
    expect(request().images).toHaveLength(1);
    expect(request().prompt).toContain("earlier-ai-proposal");
    expect(request().prompt).toContain("correction-note");
    expect(request().call.context).toMatchObject({
      kind: "plan-revision",
      note: "dry roasted, not raw",
      priorOrigin: "plan-ai",
      imageCount: 1,
    });
    expect(request().call.context).not.toHaveProperty("originalPrompt");
    expect(request().call.context.priorValues).toEqual([
      { code: "ENERC_KCAL", amountPer100g: 120, confidence: "low" },
    ]);
    expect(result.priorUsed).toMatchObject({
      origin: "plan-ai",
      images: 1,
      note: true,
      codes: ["ENERC_KCAL"],
    });
    expect(result.proposal).toMatchObject({
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 140 },
      estimated: ["ENERC_KCAL"],
    });
    expect(foods.listCapturedFoods()).toHaveLength(before);
  });

  it("discards forged prior values for a row with no AI context", async () => {
    const result = await actions.retryPlanFoodAction({
      key: "saved spinach",
      name: "Saved spinach",
      prior: {
        origin: "none",
        values: [{ code: "FAT", amountPer100g: 900, confidence: "high", reason: "forged" }],
      },
    });

    expect(result.ok).toBe(true);
    expect(result.priorUsed.origin).toBe("none");
    expect(request().prompt).toContain("No prior AI context");
    expect(request().prompt).not.toContain("forged");
    expect(request().call.context).toMatchObject({ kind: "plan-revision", priorOrigin: "none" });
    const ledger = serializeAiCallContext(request().call.context) ?? "";
    expect(ledger).not.toContain("FAT");
    expect(ledger).not.toContain("900");
  });

  it("discards an AI-origin claim whose row key does not match the name", async () => {
    const result = await actions.retryPlanFoodAction({
      key: "another row",
      name: "Chicken thigh",
      prior: { origin: "plan-ai", values: [PRIOR_VALUE] },
    });

    expect(result.ok).toBe(true);
    expect(result.priorUsed.origin).toBe("none");
    expect(request().prompt).toContain("No prior AI context");
    expect(request().call.context?.priorOrigin).toBe("none");
  });

  it("allows a text-only first estimate and repeated retries, each its own call", async () => {
    const first = await actions.retryPlanFoodAction({
      key: "samphire",
      name: "Samphire",
      activityGroupId: "plan-group",
    });
    expect(first.ok).toBe(true);
    expect(first.priorUsed).toMatchObject({ origin: "none", note: false, images: 0 });

    complete.mockResolvedValueOnce({
      text: JSON.stringify({
        values: [{ ...VALUE, amountPer100g: 90, reason: "Revised from your note" }],
        notes: "",
      }),
    });
    const second = await actions.retryPlanFoodAction({
      key: "samphire",
      name: "Samphire",
      note: "use the dried label photo",
      activityGroupId: "plan-group",
      prior: {
        origin: "retry-ai",
        values: first.values ?? [],
        notes: first.notes,
      },
    });

    expect(second.ok).toBe(true);
    expect(second.priorUsed.origin).toBe("retry-ai");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls).toHaveLength(2);
    for (const [input] of complete.mock.calls) {
      expect(input).toMatchObject({ call: { groupId: "plan-group" } });
    }
    expect(second.proposal?.nutrients?.ENERC_KCAL).toBe(90);
  });

  it("rejects overlong notes and a fourth image before calling the model", async () => {
    const longNote = await actions.retryPlanFoodAction({
      key: "samphire",
      name: "Samphire",
      note: "x".repeat(1001),
    });
    expect(longNote.ok).toBe(false);
    expect(longNote.message).toMatch(/1,000 characters/);

    const manyImages = await actions.retryPlanFoodAction({
      key: "samphire",
      name: "Samphire",
      images: Array.from({ length: 4 }, () => ({ mimeType: "image/png", data: png() })),
    });
    expect(manyImages.ok).toBe(false);
    expect(manyImages.message).toMatch(/at most 3/i);
    expect(complete).not.toHaveBeenCalled();
  });

  it("keeps an empty AI answer as an unconfirmed preview instead of inventing values", async () => {
    complete.mockResolvedValueOnce({ text: JSON.stringify({ values: [], notes: "No basis" }) });
    const result = await actions.retryPlanFoodAction({ key: "samphire", name: "Samphire" });

    expect(result.ok).toBe(true);
    expect(result.filled).toBe(0);
    expect(result.values).toEqual([]);
    expect(result.proposal).toBeUndefined();
    expect(result.message).toMatch(/nothing confident/i);
  });

  it("reports counts and the exact query from the ledgers, not local state", async () => {
    db.prepare(
      `INSERT INTO ai_calls (
         id, provider, model, capability, purpose, request_group_id, entity_type, entity_id,
         attempt, status, prompt_tokens, completion_tokens, latency_ms, created_at
       ) VALUES
         ('retry-call', 'fake', 'test', 'text', 'ingredient-revision', 'plan-group', 'preview', 'recipe-preview', 0, 'ok', 10, 20, 30, '2026-11-28T10:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO usda_calls (
         id, purpose, kind, query, cache, network, counted, status, request_group_id, created_at
       ) VALUES
         ('usda-row', 'manual-review-search', 'search', 'skinless chicken', 'miss', 1, 1, 'ok', 'plan-group', '2026-11-28T10:00:01.000Z')`,
    ).run();

    const result = await actions.retryPlanFoodAction({
      key: "samphire",
      name: "Samphire",
      activityGroupId: "plan-group",
    });

    expect(result.ok, result.message).toBe(true);
    if (!result.activity || "unavailable" in result.activity) {
      throw new Error("Expected a readable activity ledger.");
    }
    expect(result.activity.aiAttempts).toBe(1);
    expect(result.activity.usdaNetworkCalls).toBe(1);
    const usdaGroup = result.activity.groups.find((group) => group.source === "usda");
    expect(usdaGroup?.events[0].usdaQuery).toBe("skinless chicken");
  });
});
