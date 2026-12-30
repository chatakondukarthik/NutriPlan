import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

let dir: string;
let personId: string;
let saveGraphDraft: typeof import("@/lib/recipes-v2")["saveGraphDraft"];
let recipes: typeof import("@/lib/db/recipes");
let db: typeof import("@/lib/db/client")["db"];

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-graphsave-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  const mod = await import("@/lib/recipes-v2");
  saveGraphDraft = mod.saveGraphDraft;
  recipes = await import("@/lib/db/recipes");
  db = (await import("@/lib/db/client")).db;
  personId = (await import("@/lib/db/people")).defaultPersonId();
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec("DELETE FROM plan_entries; DELETE FROM component_inputs; DELETE FROM components; DELETE FROM recipe_versions; DELETE FROM recipes;");
});

describe("saveGraphDraft", () => {
  it("saves a simple food→process graph as a v2 version", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Paneer curry",
      instructions: "Cook it.",
      servings: 2,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 50 },
          { id: "p1", type: "process", operation: "fry", name: "Fry paneer", outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }] },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });

    if (!result.ok || !result.recipeId) throw new Error("expected a saved recipe id");

    const saved = recipes.getRecipe(result.recipeId);
    expect(saved?.summary.name).toBe("Paneer curry");
    expect(saved?.versions[0].kcalPerServing).toBeGreaterThan(0);
  });

  it("keeps a duplicate AI prompt out of the version snapshot; call history owns it", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Egg toast",
      instructions: "Cook.",
      servings: 1,
      originalPrompt: `  ${"x".repeat(9000)}\nwith cheese  `,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "egg", grams: 50 },
          { id: "p1", type: "process", operation: "fry", name: "Fry", outputs: [{ label: "Fry", tag: "consumed", split: {} }] },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    } as Parameters<typeof saveGraphDraft>[0] & { originalPrompt?: string });

    expect(result.ok).toBe(true);
    const snapshot = recipes.getVersion(result.versionId!)?.snapshot as
      | Record<string, unknown>
      | undefined;
    expect(snapshot).not.toHaveProperty("originalPrompt");
  });

  it("leaves a pinned version untouched when replace-current is requested", () => {
    const graph = {
      nodes: [
        { id: "f1", type: "food" as const, foodId: "egg", grams: 50 },
        { id: "p1", type: "process" as const, operation: "fry", name: "Fry", outputs: [{ label: "Fry", tag: "consumed" as const, split: {} }] },
      ],
      edges: [{ id: "e1", from: "f1", to: "p1" }],
    };
    const initial = saveGraphDraft({
      recipeId: null,
      name: "Pinned version",
      instructions: "Mix.",
      servings: 1,
      graph,
    });
    expect(initial.ok).toBe(true);
    const before = JSON.stringify(recipes.getVersion(initial.versionId!)?.snapshot);

    db.prepare(
      `INSERT INTO plans (id, person_id, starts_on, created_at) VALUES (?, ?, ?, ?)`,
    ).run("p-pin", personId, "2030-01-01", "2026-11-28T00:00:00.000Z");
    db.prepare(
      `INSERT INTO plan_entries
         (id, plan_id, day, slot, position, food_id, recipe_version_id, grams, amount, unit, servings, created_at)
       VALUES ('e-pin', 'p-pin', '2030-01-01', 'breakfast', 0, NULL, ?, 100, 1, 'g', NULL, '2026-11-28T00:00:00.000Z')`,
    ).run(initial.versionId!);

    const replacement = saveGraphDraft({
      recipeId: initial.recipeId!,
      name: "Rewritten version",
      instructions: "Changed.",
      servings: 2,
      mode: "replace-current",
      replaceVersionId: initial.versionId!,
      graph,
    });
    expect(replacement.ok).toBe(true);
    expect(replacement.warning).toMatch(/pinned/i);
    expect(JSON.stringify(recipes.getVersion(initial.versionId!)?.snapshot)).toBe(before);
    expect(recipes.getRecipe(initial.recipeId!)?.versions).toHaveLength(2);
  });

  it("does not double count a shared intermediate output in a saved version", async () => {
    const { getFood } = await import("@/lib/db/foods");
    const paneer = getFood("paneer")!;
    const expected = paneer.nutrients.ENERC_KCAL.amount!;

    const result = saveGraphDraft({
      recipeId: null,
      name: "Split egg mixture",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 100 },
          { id: "prep", type: "process", operation: "portion", name: "Prepare mixture", outputs: [{ label: "Mixture", tag: "consumed", split: {} }] },
          { id: "a", type: "process", operation: "portion", name: "A", outputs: [{ label: "A", tag: "consumed", split: {} }] },
          { id: "b", type: "process", operation: "portion", name: "B", outputs: [{ label: "B", tag: "consumed", split: {} }] },
          { id: "dish", type: "process", operation: "portion", name: "Dish", outputs: [{ label: "Dish", tag: "consumed", split: {} }] },
        ],
        edges: [
          { id: "fp", from: "f1", to: "prep" },
          { id: "pa", from: "prep", to: "a" },
          { id: "pb", from: "prep", to: "b" },
          { id: "ad", from: "a", to: "dish" },
          { id: "bd", from: "b", to: "dish" },
        ],
      },
    });

    expect(result.ok).toBe(true);
    const snapshot = recipes.getVersion(result.versionId!)?.snapshot as
      | { total: { totals: Record<string, number | null> } }
      | undefined;
    expect(snapshot?.total.totals.ENERC_KCAL).toBeCloseTo(expected, 5);
  });

  it("rejects a graph with a cycle", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Broken",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "a", type: "process", operation: "mix", name: "A", outputs: [{ label: "a", tag: "consumed", split: {} }] },
          { id: "b", type: "process", operation: "mix", name: "B", outputs: [{ label: "b", tag: "consumed", split: {} }] },
        ],
        edges: [
          { id: "ab", from: "a", to: "b" },
          { id: "ba", from: "b", to: "a" },
        ],
      },
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/cycle/i);
  });

  it("rejects an unknown food id", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Bad food",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [{ id: "f", type: "food", foodId: "not-a-food", grams: 100 }],
        edges: [],
      },
    });
    expect(result.ok).toBe(false);
  });

  it("hung curd keeps whey out of the dish total", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Hung curd",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "curd", type: "food", foodId: "curd", grams: 100 },
          {
            id: "hang",
            type: "process",
            operation: "strain",
            name: "Hang curd",
            measuredOutputs: [70, 30],
            outputs: [
              { label: "Hung curd", tag: "consumed", split: { FAT: 0.98, PROCNT: 0.8, CHOCDF: 0.35, NA: 0.55, VITB12: 0.6, ENERC_KCAL: 0.6 } },
              { label: "Whey", tag: "discarded", split: { FAT: 0.02, PROCNT: 0.2, CHOCDF: 0.65, NA: 0.45, VITB12: 0.4, ENERC_KCAL: 0.4 } },
            ],
          },
        ],
        edges: [{ id: "e", from: "curd", to: "hang" }],
      },
    });
    if (!result.ok || !result.recipeId) throw new Error("expected a saved recipe id");
    const recipe = recipes.getRecipe(result.recipeId);
    if (!recipe) throw new Error("saved recipe not found");
    const version = recipes.getVersion(recipe.summary.currentVersionId!);
    if (!version) throw new Error("saved version not found");
    const snapshot = version.snapshot as unknown as {
      total: { totals: Record<string, number | null> };
      outputGrams: number | null;
    };

    // Curd seed data: 4.7 g carbs and 3.3 g fat per 100 g. Hung curd keeps
    // 35% of the carbs and 98% of the fat; the discarded whey is excluded.
    expect(snapshot.total.totals.CHOCDF).toBeCloseTo(4.7 * 0.35, 5);
    expect(snapshot.total.totals.FAT).toBeCloseTo(3.3 * 0.98, 5);
    expect(snapshot.outputGrams).toBe(70);
  });

  it("saves a measured intermediate step as partial yield, not a measured dish", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Prepped curry",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 100 },
          {
            id: "prep",
            type: "process",
            operation: "cut",
            name: "Prep",
            measuredOutputs: [80],
            outputs: [{ label: "Prepped", tag: "consumed", split: {} }],
          },
          {
            id: "finish",
            type: "process",
            operation: "portion",
            name: "Portion",
            outputs: [
              { label: "Plate", tag: "consumed", split: { FAT: 0.5 } },
              { label: "Leftovers", tag: "discarded", split: { FAT: 0.5 } },
            ],
          },
        ],
        edges: [
          { id: "e1", from: "f1", to: "prep" },
          { id: "e2", from: "prep", to: "finish" },
        ],
      },
    });
    expect(result.ok).toBe(true);

    const recipe = recipes.getRecipe(result.recipeId!)!;
    const version = recipes.getVersion(recipe.summary.currentVersionId!)!;
    const snapshot = version.snapshot as unknown as {
      yieldBasis: string;
      per100g: unknown;
      outputGrams: number | null;
    };
    expect(snapshot.yieldBasis).toBe("partial");
    expect(snapshot.per100g).toBeNull();
    expect(snapshot.outputGrams).toBeNull();
    expect(version.yieldGrams).toBeNull();
  });

  it("trims and caps notes, and stores them on blocks and inputs", () => {
    const long = "y".repeat(1200);
    const result = saveGraphDraft({
      recipeId: null,
      name: "Noted",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 50, note: "  pat dry  " },
          {
            id: "p1",
            type: "process",
            operation: "fry",
            name: "Fry paneer",
            outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }],
            note: `  ${long}  `,
          },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });
    if (!result.ok || !result.recipeId) throw new Error("expected a saved recipe id");

    const recipe = recipes.getRecipe(result.recipeId);
    if (!recipe) throw new Error("saved recipe not found");
    const versionId = recipe.summary.currentVersionId;
    if (!versionId) throw new Error("saved recipe has no current version");
    const version = recipes.getVersion(versionId);
    if (!version) throw new Error("saved version not found");
    const snapshot = version.snapshot as unknown as {
      graph: { nodes: Array<{ id: string; note?: string | null }> };
      blocks: Array<{ note?: string | null }>;
    };

    expect(snapshot.graph.nodes.find((n) => n.id === "f1")?.note).toBe("pat dry");
    expect(snapshot.graph.nodes.find((n) => n.id === "p1")?.note).toHaveLength(1000);

    // The step note is exposed on the snapshot blocks the detail page reads.
    expect(snapshot.blocks[0].note).toHaveLength(1000);

    // The ingredient note lands in component_inputs, which the page renders.
    const inputs = db.prepare("SELECT note FROM component_inputs").all() as Array<{ note: string | null }>;
    expect(inputs).toHaveLength(1);
    expect(inputs[0].note).toBe("pat dry");
  });

  it("stores a custom ingredient name on the graph and the input row", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Amma's paneer",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 50, label: "  Amma's paneer  " },
          {
            id: "p1",
            type: "process",
            operation: "fry",
            name: "Fry paneer",
            outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }],
          },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });
    expect(result.ok).toBe(true);

    const recipe = recipes.getRecipe(result.recipeId!)!;
    const version = recipes.getVersion(recipe.summary.currentVersionId!)!;
    const snapshot = version.snapshot as unknown as {
      graph: { nodes: Array<{ id: string; label?: string | null }> };
    };

    expect(snapshot.graph.nodes.find((node) => node.id === "f1")!.label).toBe("Amma's paneer");
    expect(version.blocks[0].inputs[0].label).toBe("Amma's paneer");

    const inputs = db
      .prepare("SELECT label FROM component_inputs")
      .all() as Array<{ label: string | null }>;
    expect(inputs).toHaveLength(1);
    expect(inputs[0].label).toBe("Amma's paneer");
  });

  it("stores explanations on the graph and in the per-step snapshot", () => {
    const factorExplanation = {
      ai: "Oil is retained in the paneer.",
      text: "I used less oil than last time.",
      source: "cook" as const,
      confidence: "medium" as const,
    };
    const estimateExplanation = {
      ai: "Fat goes up, vitamins go down.",
      text: "Fat goes up from the oil; vitamins break down with heat.",
      source: "cook" as const,
    };
    const result = saveGraphDraft({
      recipeId: null,
      name: "Explained",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "paneer", grams: 50 },
          {
            id: "p1",
            type: "process",
            operation: "fry",
            name: "Fry paneer",
            factorEstimates: { FAT: 1.2 },
            factorExplanations: { FAT: factorExplanation },
            estimateExplanation,
            outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }],
          },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });
    expect(result.ok).toBe(true);

    const recipe = recipes.getRecipe(result.recipeId!)!;
    const version = recipes.getVersion(recipe.summary.currentVersionId!)!;
    const snapshot = version.snapshot as unknown as {
      graph: { nodes: Array<{ id: string; factorExplanations?: Record<string, typeof factorExplanation>; estimateExplanation?: typeof estimateExplanation }> };
      perNode: Record<string, { estimateExplanation?: typeof estimateExplanation; factors: Array<{ nutrient: string; explanation?: typeof factorExplanation }> }>;
    };
    const process = snapshot.graph.nodes.find((n) => n.id === "p1")!;
    expect(process.factorExplanations?.FAT).toEqual(factorExplanation);
    expect(process.estimateExplanation).toEqual(estimateExplanation);
    expect(snapshot.perNode.p1.estimateExplanation).toEqual(estimateExplanation);
    expect(snapshot.perNode.p1.factors.find((f) => f.nutrient === "FAT")?.explanation).toEqual(factorExplanation);
  });

  it("persists factor provenance, including a 1 override that suppresses the table", () => {
    const result = saveGraphDraft({
      recipeId: null,
      name: "Boiled tomatoes",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "tomato", grams: 100 },
          {
            id: "p1",
            type: "process",
            operation: "boil",
            qualifier: "drained",
            name: "Boil tomatoes",
            factorOverrides: { VITC: 1 },
            outputs: [{ label: "Boiled", tag: "consumed", split: {} }],
          },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });
    expect(result.ok).toBe(true);

    const recipe = recipes.getRecipe(result.recipeId!)!;
    const version = recipes.getVersion(recipe.summary.currentVersionId!)!;
    const snapshot = version.snapshot as unknown as {
      perNode: Record<
        string,
        {
          factors: Array<{
            nutrient: string;
            source: string;
            factor: number;
            noChange?: boolean;
            detailSource?: string;
          }>;
        }
      >;
    };
    expect(snapshot.perNode.p1.factors.find((f) => f.nutrient === "VITC")).toEqual({
      nutrient: "VITC",
      factor: 1,
      source: "override",
      noChange: true,
    });

    // A table factor that actually applied keeps its own source string.
    const tableResult = saveGraphDraft({
      recipeId: null,
      name: "Boiled tomatoes, table factor",
      instructions: "",
      servings: 1,
      graph: {
        nodes: [
          { id: "f1", type: "food", foodId: "tomato", grams: 100 },
          {
            id: "p1",
            type: "process",
            operation: "boil",
            qualifier: "drained",
            name: "Boil tomatoes",
            outputs: [{ label: "Boiled", tag: "consumed", split: {} }],
          },
        ],
        edges: [{ id: "e1", from: "f1", to: "p1" }],
      },
    });
    expect(tableResult.ok).toBe(true);
    const tableRecipe = recipes.getRecipe(tableResult.recipeId!)!;
    const tableVersion = recipes.getVersion(tableRecipe.summary.currentVersionId!)!;
    const tableSnapshot = tableVersion.snapshot as unknown as {
      perNode: Record<string, { factors: Array<{ nutrient: string; detailSource?: string }> }>;
    };
    expect(
      tableSnapshot.perNode.p1.factors.find((f) => f.nutrient === "VITC")?.detailSource,
    ).toBe("usda-r6 (seed, unverified)");
  });
});
