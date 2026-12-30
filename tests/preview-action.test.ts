import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CapturedFoodInput } from "@/lib/captured-food";

/**
 * The preview server action is a public endpoint. It must return review rows
 * without creating a food or a recipe — the confirm action is the only writer.
 */

const complete = vi.hoisted(() => vi.fn());
const searchUsda = vi.hoisted(() => vi.fn(async (_query: string, _options?: unknown) => []));
const getUsdaFood = vi.hoisted(() => vi.fn(async (_id: string, _options?: unknown) => null));
const refresh = vi.hoisted(() => vi.fn());
const fillAllWithAi = vi.hoisted(() => vi.fn(async (_arg?: unknown) => 2));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh }));
vi.mock("@/lib/ai/estimate-food", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/estimate-food")>();
  return { ...actual, fillAllWithAi: (arg: unknown) => fillAllWithAi(arg) };
});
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

const LOCAL_PLAN = {
  name: "Paneer preview soup",
  servings: 2,
  instructions: "",
  steps: [{
    name: "Prep",
    operation: "assemble",
    inputs: [{ foodName: "Paneer", grams: 100 }],
    consumes: [],
  }],
};

let dir: string;
let actions: typeof import("@/app/actions");
let db: typeof import("@/lib/db/client")["db"];
let foods: typeof import("@/lib/db/foods");
let recipes: typeof import("@/lib/db/recipes");

function png(): string {
  const buffer = Buffer.alloc(32, 7);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  return buffer.toString("base64");
}

const PLAN = {
  name: "Review-only soup",
  servings: 2,
  instructions: "",
  steps: [{
    name: "Prep",
    operation: "assemble",
    inputs: [{ foodName: "Samphire", grams: 50 }],
  }],
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-preview-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "preview.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  actions = await import("@/app/actions");
  db = (await import("@/lib/db/client")).db;
  foods = await import("@/lib/db/foods");
  recipes = await import("@/lib/db/recipes");
  // Initialise the throwaway DB before taking the "nothing changed" snapshot.
  await foods.listFoods();
});

beforeEach(() => {
  db.prepare("DELETE FROM ai_calls").run();
  db.prepare("DELETE FROM usda_calls").run();
  complete.mockReset();
  complete.mockResolvedValue({ text: JSON.stringify(PLAN) });
  searchUsda.mockClear();
  getUsdaFood.mockClear();
  refresh.mockClear();
  fillAllWithAi.mockClear();
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("previewRecipeFromPromptAction", () => {
  it("returns ingredient options without writing a food or a recipe", async () => {
    const beforeFoods = foods.listCapturedFoods().length;
    const beforeRecipes = recipes.listRecipes().length;

    const result = await actions.previewRecipeFromPromptAction({ prompt: "a samphire soup" });

    expect(result.ok).toBe(true);
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews?.[0].name).toBe("Samphire");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(foods.listCapturedFoods()).toHaveLength(beforeFoods);
    expect(recipes.listRecipes()).toHaveLength(beforeRecipes);
  });

  it("records the trimmed original prompt in call context, not on the plan", async () => {
    const result = await actions.previewRecipeFromPromptAction({
      prompt: "  two fried eggs\nwith cheese  ",
    });

    expect(result.ok).toBe(true);
    const call = complete.mock.calls[0][0] as { call?: { context?: unknown } };
    expect(call.call?.context).toMatchObject({
      kind: "plan",
      originalPrompt: "two fried eggs\nwith cheese",
    });
    expect(result.plan).not.toHaveProperty("originalPrompt");
  });

  it("turns escaped newlines in AI instructions into real line breaks", async () => {
    complete.mockResolvedValue({
      text: JSON.stringify({ ...PLAN, instructions: "1. Dice the onion\\n2. Heat the oil" }),
    });

    const result = await actions.previewRecipeFromPromptAction({ prompt: "a samphire soup" });

    expect(result.ok).toBe(true);
    expect(result.plan?.instructions).toBe("1. Dice the onion\n2. Heat the oil");
  });

  it("asks for English food names and keeps regional words as aliases", async () => {
    await actions.previewRecipeFromPromptAction({ prompt: "haldi ketti" });

    const system = String(complete.mock.calls[0][0].system);
    expect(system).toMatch(/every "foodName" in standard English/i);
    expect(system).toMatch(/aliases/i);
    expect(system).not.toMatch(/common Indian ingredient names/i);
    expect(complete.mock.calls[0][0].jsonSchema).toMatchObject({
      properties: { steps: { items: { properties: { inputs: { items: { properties: { aliases: {} } } } } } } },
    });
  });

  it("accepts three plan images and passes them to the model", async () => {
    complete.mockResolvedValue({ text: JSON.stringify(LOCAL_PLAN) });
    const images = Array.from({ length: 3 }, () => ({ mimeType: "image/png", data: png() }));

    const result = await actions.previewRecipeFromPromptAction({ prompt: "", images });

    expect(result.ok).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0].images).toHaveLength(3);
  });

  it("rejects a fourth plan image before any model call", async () => {
    const images = Array.from({ length: 4 }, () => ({ mimeType: "image/png", data: png() }));

    const result = await actions.previewRecipeFromPromptAction({ prompt: "", images });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/at most 3/i);
    expect(complete).not.toHaveBeenCalled();
  });

  it("rejects HEIC on the plan policy before any model call", async () => {
    const heic = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]).toString("base64");

    const result = await actions.previewRecipeFromPromptAction({
      prompt: "",
      images: [{ mimeType: "image/heic", data: heic }],
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not supported/i);
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("estimatePlanFoodAction", () => {
  it("returns a marked, preview-only estimate without writing a food", async () => {
    complete.mockResolvedValue({
      text: JSON.stringify({
        values: [{
          nutrient: "ENERC_KCAL",
          amountPer100g: 312,
          reason: "Ground turmeric reference range",
          confidence: "low",
        }],
        notes: "Check a label when you can.",
      }),
    });
    const before = foods.listCapturedFoods().length;

    const result = await actions.estimatePlanFoodAction({
      name: "Turmeric powder",
      aliases: ["haldi", "haldi"],
    });

    expect(result.ok).toBe(true);
    expect(result.filled).toBe(1);
    expect(result.notes).toBe("Check a label when you can.");
    expect(result.proposal).toMatchObject({
      name: "Turmeric powder",
      aliases: ["haldi"],
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 312 },
      estimated: ["ENERC_KCAL"],
      estimatedNotes: { ENERC_KCAL: "[low] Ground turmeric reference range" },
    });
    expect(foods.listCapturedFoods()).toHaveLength(before);
  });

  it("uses the plan's activity group so the per-row estimate is visible in the dialog", async () => {
    complete.mockResolvedValue({
      text: JSON.stringify({
        values: [{ nutrient: "ENERC_KCAL", amountPer100g: 312, reason: "Typical powder", confidence: "low" }],
        notes: "Check a label when you can.",
      }),
    });

    const result = await actions.estimatePlanFoodAction({
      name: "Turmeric powder",
      activityGroupId: "g-plan",
    });

    expect(result.ok).toBe(true);
    expect(complete.mock.calls[0][0].call).toMatchObject({
      groupId: "g-plan",
      purpose: "ingredient-estimate-preview",
      target: { type: "preview" },
    });
  });

  it("refuses an empty name before calling the model or writing anything", async () => {
    const beforeFoods = foods.listCapturedFoods().length;
    const beforeRecipes = recipes.listRecipes().length;
    const result = await actions.estimatePlanFoodAction({ name: "   " });
    expect(result.ok).toBe(false);
    expect(complete).not.toHaveBeenCalled();
    expect(foods.listCapturedFoods()).toHaveLength(beforeFoods);
    expect(recipes.listRecipes()).toHaveLength(beforeRecipes);
  });
});

describe("estimateFoodNutrientsAction activity", () => {
  it("returns the live AI attempt details immediately after the estimate", async () => {
    const { prepareCapturedFood } = await import("@/lib/captured-food");
    const prepared = prepareCapturedFood({
      name: "Activity test paneer",
      aliases: [],
      category: "Dairy",
      kind: "provisional",
      state: "raw",
      source: "manual",
      nutrients: {},
    });
    if (!prepared.ok) throw new Error(prepared.message);
    const saved = foods.saveCapturedFood(prepared.food, { allowDuplicate: true });
    if (!saved.ok) throw new Error(saved.message);

    let groupId = "";
    complete.mockImplementation((request: { call?: { groupId?: string; purpose?: string } }) => {
      if (request.call?.purpose === "food-estimate") {
        groupId = request.call.groupId ?? "";
        db.prepare(
          `INSERT INTO ai_calls (
             id, provider, model, capability, purpose, request_group_id, entity_type, entity_id,
             attempt, status, prompt_tokens, completion_tokens, latency_ms, created_at
           ) VALUES (?, 'fake', 'test', 'text', 'food-estimate', ?, 'food', ?, 0, 'ok', 100, 50, 25, '2026-11-28T10:00:00.000Z')`,
        ).run("estimate-call", groupId, saved.food.id);
        return {
          text: JSON.stringify({
            values: [{ nutrient: "ENERC_KCAL", amountPer100g: 265, reason: "Paneer typical", confidence: "medium" }],
            notes: "",
          }),
        };
      }
      return { text: JSON.stringify(PLAN) };
    });

    const result = await actions.estimateFoodNutrientsAction(saved.food.id, ["ENERC_KCAL"]);

    expect(result.ok).toBe(true);
    if (!groupId) throw new Error("expected the food-estimate mock to run");
    expect(result.activity).toMatchObject({
      aiAttempts: 1,
      groups: [{ groupId, purpose: "food-estimate" }],
    });
  });
});

/**
 * Saving is the only write path from a plan, and it must never resolve an
 * ingredient behind the user's back. Empty reviewed selections are valid for
 * exact local matches; an omitted set used to reach a legacy USDA resolver.
 */
describe("createRecipeFromPlanAction review authority", () => {
  function usdaCalls(): number {
    return (db.prepare("SELECT COUNT(*) AS n FROM usda_calls").get() as { n: number }).n;
  }

  it("saves exact local matches with an empty reviewed set and no USDA calls", async () => {
    const before = usdaCalls();
    const result = await actions.createRecipeFromPlanAction({
      ...LOCAL_PLAN,
      reviewed: [],
      fillMissingNutrition: false,
    });

    expect(result.ok).toBe(true);
    expect(usdaCalls()).toBe(before);
    expect(searchUsda).not.toHaveBeenCalled();
    expect(getUsdaFood).not.toHaveBeenCalled();
  });

  it("does not duplicate the AI prompt into an immutable version snapshot", async () => {
    const input = {
      ...LOCAL_PLAN,
      originalPrompt: "two fried eggs\nwith cheese",
      reviewed: [],
      fillMissingNutrition: false,
    } as Parameters<typeof actions.createRecipeFromPlanAction>[0] & { originalPrompt?: string };
    const result = await actions.createRecipeFromPlanAction(input);

    expect(result.ok).toBe(true);
    const versionId = recipes.getRecipe(result.recipeId!)?.summary.currentVersionId;
    const snapshot = recipes.getVersion(versionId!)?.snapshot as Record<string, unknown> | undefined;
    expect(snapshot).not.toHaveProperty("originalPrompt");
  });

  it("attaches plan, per-row estimate and USDA rows to the saved recipe", async () => {
    db.prepare(
      `INSERT INTO ai_calls (
         id, provider, model, capability, purpose, request_group_id, entity_type, entity_id,
         attempt, status, prompt_tokens, completion_tokens, latency_ms, created_at
       ) VALUES
         ('plan-call', 'fake', 'test', 'text', 'recipe-plan', 'g-plan', 'preview', 'ai-plan-preview', 0, 'ok', 10, 20, 30, '2026-11-28T10:00:00.000Z'),
         ('estimate-call', 'fake', 'test', 'text', 'ingredient-estimate-preview', 'g-plan', 'preview', 'ai-plan-preview', 0, 'ok', 10, 20, 30, '2026-11-28T10:00:01.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO usda_calls (
         id, purpose, kind, query, request_group_id, entity_type, entity_id, cache, network,
         counted, status, created_at
       ) VALUES ('usda-row', 'manual-review-search', 'search', 'paneer', 'g-plan', 'recipe', 'recipe-preview', 'miss', 1, 1, 'ok', '2026-11-28T10:00:02.000Z')`,
    ).run();

    const result = await actions.createRecipeFromPlanAction({
      ...LOCAL_PLAN,
      activityGroupId: "g-plan",
      reviewed: [],
      fillMissingNutrition: false,
    });

    expect(result.ok).toBe(true);
    const aiRows = db
      .prepare("SELECT entity_type, entity_id FROM ai_calls WHERE request_group_id = 'g-plan'")
      .all() as Array<{ entity_type: string | null; entity_id: string | null }>;
    expect(aiRows).toHaveLength(2);
    expect(aiRows.every((row) => row.entity_type === "recipe" && row.entity_id === result.recipeId)).toBe(true);
    const usdaRow = db
      .prepare("SELECT entity_type, entity_id FROM usda_calls WHERE id = 'usda-row'")
      .get() as { entity_type: string | null; entity_id: string | null };
    expect(usdaRow).toEqual({ entity_type: "recipe", entity_id: result.recipeId });
  });

  it("runs the background nutrition fill detached and never refreshes", async () => {
    const { prepareCapturedFood } = await import("@/lib/captured-food");
    const prepared = prepareCapturedFood({
      name: "Paneer",
      aliases: [],
      category: "Dairy",
      kind: "provisional",
      state: "raw",
      source: "manual",
      nutrients: {},
    });
    if (!prepared.ok) throw new Error(prepared.message);

    await actions.createRecipeFromPlanAction({
      ...LOCAL_PLAN,
      reviewed: [
        { kind: "custom", key: "paneer", proposal: prepared.food as unknown as CapturedFoodInput },
      ],
      fillMissingNutrition: true,
    });

    await vi.waitFor(() => expect(fillAllWithAi).toHaveBeenCalled());
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuses a caller that omits reviewed choices instead of auto-resolving", async () => {
    const beforeCalls = usdaCalls();
    const beforeRecipes = recipes.listRecipes().length;
    const omitted = { ...LOCAL_PLAN } as unknown as Parameters<
      typeof actions.createRecipeFromPlanAction
    >[0];

    const result = await actions.createRecipeFromPlanAction(omitted);

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/review/i);
    expect(recipes.listRecipes()).toHaveLength(beforeRecipes);
    expect(usdaCalls()).toBe(beforeCalls);
    expect(searchUsda).not.toHaveBeenCalled();
    expect(getUsdaFood).not.toHaveBeenCalled();
  });

  it("never records a legacy-resolve purpose from a save path", async () => {
    const legacy = db
      .prepare("SELECT COUNT(*) AS n FROM usda_calls WHERE purpose = 'legacy-resolve'")
      .get() as { n: number };
    expect(legacy.n).toBe(0);
  });
});
