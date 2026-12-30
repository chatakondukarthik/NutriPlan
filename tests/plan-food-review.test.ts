// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Food } from "@/lib/nutrition/types";
import type { UsdaFood } from "@/lib/food-sources/usda";
import type { PlanFoodSelection } from "@/lib/ai/plan-food-options";
import { createUsdaReceipt } from "@/lib/food-sources/usda-receipt";

const usdaGet = vi.hoisted(() => vi.fn());
vi.mock("@/lib/food-sources/usda", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/food-sources/usda")>();
  return { ...actual, getUsdaFood: (fdcId: number) => usdaGet(fdcId) };
});

let dir: string;
let collectPlanFoodOptions: typeof import("@/lib/ai/plan-food-options")["collectPlanFoodOptions"];
let rankUsdaCandidates: typeof import("@/lib/ai/plan-food-options")["rankUsdaCandidates"];
let normalizeSelections: typeof import("@/lib/ai/plan-food-options")["normalizeSelections"];
let validateProposedNutrients: typeof import("@/lib/ai/estimate-food")["validateProposedNutrients"];
let materializeRecipe: typeof import("@/lib/ai-generate-recipe")["materializeRecipe"];
let validateRecipePlan: typeof import("@/lib/ai-generate-recipe")["validateRecipePlan"];
let listCapturedFoods: typeof import("@/lib/db/foods")["listCapturedFoods"];
let getFood: typeof import("@/lib/db/foods")["getFood"];

const food = (id: string, name: string, aliases: string[] = []): Food =>
  ({ id, name, aliases, nutrients: {} }) as unknown as Food;

const plan = (names: string[]) => ({
  name: "Review test",
  servings: 2,
  instructions: "",
  steps: [{
    name: "Prep",
    operation: "assemble",
    inputs: names.map((foodName): { foodName: string; grams: number; aliases?: string[] } => ({
      foodName,
      grams: 100,
    })),
  }],
});

const usdaFood = (fdcId: number, name: string, dataType: string, kcal: number): UsdaFood => ({
  fdcId,
  name,
  dataType,
  publishedDate: "2026-01-02",
  category: "Beverages",
  nutrients: { ENERC_KCAL: kcal, PROCNT: 1 },
});

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-review-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "review.sqlite"));
  ({ collectPlanFoodOptions, rankUsdaCandidates, normalizeSelections } = await import(
    "@/lib/ai/plan-food-options"
  ));
  ({ validateProposedNutrients } = await import("@/lib/ai/estimate-food"));
  ({ materializeRecipe, validateRecipePlan } = await import("@/lib/ai-generate-recipe"));
  ({ listCapturedFoods, getFood } = await import("@/lib/db/foods"));
});

beforeEach(() => {
  usdaGet.mockReset();
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("USDA candidate ranking", () => {
  it("puts exact reference records above branded look-alikes and shows kcal", () => {
    const ranked = rankUsdaCandidates("water", [
      usdaFood(9001, "Water, sweetened, branded drink", "Branded", 180),
      usdaFood(1001, "Water", "Foundation", 0),
      usdaFood(4001, "Water, tap", "Survey (FNDDS)", 2),
    ]);
    expect(ranked[0].candidate.fdcId).toBe(1001);
    expect(ranked[0].candidate.kcalPer100g).toBe(0);
    expect(ranked[0].candidate.publishedDate).toBe("2026-01-02");
    expect(ranked.map((hit) => hit.candidate.fdcId)).toEqual([1001, 4001, 9001]);
  });

  it("keeps same-name records with very different calories visible", () => {
    const ranked = rankUsdaCandidates("water", [
      usdaFood(9001, "Water", "Branded", 180),
      usdaFood(1001, "Water", "Foundation", 0),
    ]);
    expect(ranked.map((hit) => [hit.candidate.fdcId, hit.candidate.kcalPer100g])).toEqual([
      [1001, 0],
      [9001, 180],
    ]);
  });
});

describe("collectPlanFoodOptions", () => {
  it("never writes and skips exact saved foods without any USDA lookup", () => {
    const before = listCapturedFoods().length;
    const exact = food("f-paneer", "Paneer");
    const result = collectPlanFoodOptions(plan(["Paneer", "Chicken thigh"]), [exact]);
    expect(listCapturedFoods()).toHaveLength(before);
    expect(result.reviews.map((review) => review.name)).toEqual(["Chicken thigh"]);
    expect(result.resolutions[0]).toMatchObject({ name: "Paneer", status: "reused", foodId: "f-paneer" });
    expect(result.reviews[0].selected.kind).toBe("custom");
    expect(result.reviews[0].options.some((option) => option.kind === "usda")).toBe(false);
  });

  it("includes fuzzy saved foods as review options instead of silently binding them", () => {
    // "curry" is a real second food token, unlike prep/size words which are
    // stripped by the exact-reuse key.
    const fuzzy = food("f-thigh", "Chicken thigh curry");
    const result = collectPlanFoodOptions(plan(["Chicken thigh"]), [fuzzy]);
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews[0].exactLocal).toBe(false);
    expect(result.reviews[0].options.some((option) => option.kind === "local" && option.foodId === "f-thigh")).toBe(true);
    expect(result.reviews[0].selected).toMatchObject({ kind: "local", foodId: "f-thigh" });
  });

  it("does not offer a half-token alias match", () => {
    const yeast = food("f-yeast", "SuperYou Chocolate Fermented Yeast Protein", ["Yeast Protein Powder"]);
    const result = collectPlanFoodOptions(plan(["Turmeric powder"]), [yeast]);
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews[0].options.some((option) => option.kind === "local")).toBe(false);
  });

  it("reuses an English saved food when the plan supplies its regional alias", () => {
    const turmeric = food("f-turmeric", "Turmeric", ["haldi"]);
    const aliased = plan(["Turmeric powder"]);
    aliased.steps[0].inputs[0].aliases = ["haldi"];
    const result = collectPlanFoodOptions(aliased, [turmeric]);
    expect(result.reviews).toEqual([]);
    expect(result.resolutions[0]).toMatchObject({ status: "reused", foodId: "f-turmeric" });
  });

  it("keeps aliases on the review row even though no network search is made", () => {
    const aliased = plan(["Turmeric powder"]);
    aliased.steps[0].inputs[0].aliases = ["haldi"];
    const result = collectPlanFoodOptions(aliased, []);
    expect(result.reviews[0].aliases).toEqual(["haldi"]);
    expect(result.reviews[0].selected.kind).toBe("custom");
  });

  it("makes no USDA search for a large plan", () => {
    const names = Array.from({ length: 18 }, (_, index) => `Uncommon food ${index}`);
    const result = collectPlanFoodOptions(plan(names), []);
    expect(result.reviews).toHaveLength(18);
    expect(result.reviews.every((review) => !review.options.some((option) => option.kind === "usda"))).toBe(true);
  });

  it("offers a provisional New Food for every unknown ingredient", () => {
    const result = collectPlanFoodOptions(plan(["Water"]), []);
    expect(result.reviews[0].selected.kind).toBe("custom");
    expect(result.reviews[0].selected.proposal.source).toBe("ai-generated");
    expect(result.reviews[0].selected.proposal.nutrients ?? {}).toEqual({});
    expect(result.reviews[0].options.some((option) => option.kind === "custom")).toBe(true);
  });

  it("validates reviewed choices", () => {
    const result = collectPlanFoodOptions(plan(["Paneer"]), []);
    expect(normalizeSelections(result.reviews.map((review) => review.selected))).toHaveLength(1);
    expect(normalizeSelections([{ kind: "bogus", key: "paneer", proposal: {} }])).toBeNull();
    expect(normalizeSelections(Array.from({ length: 61 }, () => result.reviews[0].selected))).toBeNull();
  });
});

describe("AI food proposals from the single planning call", () => {
  const value = (code: string, amountPer100g: number, reason = "Typical reference range") => ({
    nutrient: code,
    amountPer100g,
    reason,
    confidence: "low",
  });

  it("prefills ten new foods without a second model call or any USDA lookup", () => {
    const names = Array.from({ length: 10 }, (_, index) => `Uncommon food ${index}`);
    const raw = plan(names) as ReturnType<typeof plan> & Record<string, unknown>;
    raw.foodProposals = names.map((foodName, index) => ({
      foodName,
      values: [value("ENERC_KCAL", 100 + index)],
    }));
    raw.activityGroupId = "plan-group";
    raw.proposalModel = "fake:test";

    const valid = validateRecipePlan(raw);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.plan.foodProposals).toHaveLength(10);

    const result = collectPlanFoodOptions({ ...valid.plan, activityGroupId: "plan-group" }, []);
    expect(result.reviews).toHaveLength(10);
    expect(usdaGet).not.toHaveBeenCalled();
    expect(result.reviews.every((review) => review.proposalOrigin === "plan-ai")).toBe(true);
    expect(result.reviews.every((review) => review.selected.kind === "custom")).toBe(true);
    expect(
      result.reviews.every(
        (review) =>
          review.selected.kind === "custom" &&
          review.selected.aiOrigin?.origin === "plan-ai" &&
          review.selected.aiOrigin.groupId === "plan-group",
      ),
    ).toBe(true);
    expect(result.reviews.every((review) => !review.options.some((option) => option.kind === "usda"))).toBe(true);
  });

  it("shares one nutrient boundary between the planner, retry and estimator", () => {
    const validated = validateProposedNutrients(
      [
        value("ENERC_KCAL", 950),
        value("FAT", 1200),
        value("ENERC_KCAL", -1),
        value("NOT_A_NUTRIENT", 10),
        value("PROCNT", 12, ""),
        value("CA", 100),
        value("CA", 200),
      ],
      { requireReason: true },
    );
    expect(validated).toHaveLength(1);
    expect(validated[0]).toMatchObject({ code: "CA", amountPer100g: 100, confidence: "low" });
    expect(validateProposedNutrients([{ code: "PROCNT", amount: 10, confidence: "wild" }])[0].confidence).toBe("low");
  });

  it("drops hallucinated keys and lets the last duplicate proposal win", () => {
    const raw = plan(["Samphire"]) as ReturnType<typeof plan> & Record<string, unknown>;
    raw.foodProposals = [
      { foodName: "Food never planned", values: [value("ENERC_KCAL", 1)] },
      { foodName: "Samphire", values: [value("ENERC_KCAL", 10)] },
      { key: "samphire", foodName: "Samphire", values: [value("ENERC_KCAL", 20)] },
    ];

    const valid = validateRecipePlan(raw);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.plan.foodProposals).toEqual([
      {
        key: "samphire",
        name: "Samphire",
        values: [expect.objectContaining({ code: "ENERC_KCAL", amountPer100g: 20 })],
      },
    ]);
  });

  it("caps unique ingredients at 60 and never keeps a 61st proposal", () => {
    const tooMany = plan(Array.from({ length: 61 }, (_, index) => `Food ${index}`));
    expect(validateRecipePlan(tooMany).ok).toBe(false);

    const names = Array.from({ length: 60 }, (_, index) => `Food ${index}`);
    const raw = plan(names) as ReturnType<typeof plan> & Record<string, unknown>;
    raw.foodProposals = [
      ...names.map((foodName) => ({ foodName, values: [value("ENERC_KCAL", 50)] })),
      { foodName: "Food 60", values: [value("ENERC_KCAL", 60)] },
    ];
    const valid = validateRecipePlan(raw);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.plan.foodProposals).toHaveLength(60);
    const selection = collectPlanFoodOptions(valid.plan, []).reviews[0].selected;
    expect(normalizeSelections(Array.from({ length: 61 }, () => selection))).toBeNull();
  });

  it("excludes a confirmed AI proposal from the counted after-save fill", async () => {
    const raw = plan(["Proposal kelp"]) as ReturnType<typeof plan> & Record<string, unknown>;
    raw.foodProposals = [{ foodName: "Proposal kelp", values: [value("ENERC_KCAL", 120)] }];
    raw.activityGroupId = "plan-group";
    raw.proposalModel = "fake:test";
    const valid = validateRecipePlan(raw);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    const planned = { ...valid.plan, activityGroupId: "plan-group" };
    const options = collectPlanFoodOptions(planned, []);

    const saved = await materializeRecipe(planned, undefined, {
      reviewed: options.reviews.map((review) => review.selected),
      activityGroupId: "plan-group",
    });
    expect(saved.fillTargets).toEqual([]);
    const stored = listCapturedFoods().find((item) => item.name === "Proposal kelp");
    expect(stored).toMatchObject({ source: "ai-generated" });
    expect(stored?.nutrients.ENERC_KCAL).toMatchObject({ amount: 120, status: "estimated" });
  });
});

describe("materializeRecipe with reviewed choices", () => {
  const customPlan = plan(["Samphire", "Sea buckthorn"]);

  function customSelection(name: string): PlanFoodSelection {
    return {
      kind: "custom",
      key: name.toLowerCase(),
      proposal: {
        name,
        source: "manual",
        // One label code per food: two foods sharing a source code are the
        // same source record, and the save layer now treats them that way.
        sourceCode: `label-${name.toLowerCase().replace(/\s+/g, "-")}`,
        sourceKind: "manual",
        sourcePublished: "2026-02-03",
        nutrients: { ENERC_KCAL: 35 },
        estimated: ["ENERC_KCAL"],
      },
    };
  }

  it("saves exactly the reviewed foods with provenance, then builds the graph", async () => {
    const saved = await materializeRecipe(customPlan, undefined, {
      reviewed: [customSelection("Samphire"), customSelection("Sea buckthorn")],
      createdBy: "person-test",
    });
    expect(saved.resolutions.map((resolution) => resolution.status)).toEqual(["provisional", "provisional"]);
    const first = getFood(saved.fillTargets[0]);
    expect(first).toMatchObject({
      name: "Samphire",
      source: "manual",
      sourceCode: "label-samphire",
      sourceKind: "manual",
      sourcePublished: "2026-02-03",
      createdBy: "person-test",
    });
    expect(first?.nutrients.ENERC_KCAL).toMatchObject({ amount: 35, status: "estimated" });
  });

  it("binds to an existing food instead of creating a duplicate", async () => {
    const existing = listCapturedFoods().find((item) => item.name === "Samphire");
    if (!existing) throw new Error("expected the Samphire fixture from the previous test");
    const before = listCapturedFoods().length;
    const saved = await materializeRecipe(plan(["Samphire"]), undefined, {
      reviewed: [customSelection("Samphire")],
    });
    expect(listCapturedFoods()).toHaveLength(before);
    expect(saved.resolutions[0]).toMatchObject({ status: "reused", foodId: existing.id });
    // A duplicate bind is not a new food: the post-save fill must leave it alone.
    expect(saved.fillTargets).toEqual([]);
  });

  it("keeps an explicit choice even if a matching saved food appears before save", async () => {
    const first = await materializeRecipe(plan(["Dulse"]), undefined, {
      reviewed: [customSelection("Dulse")],
    });
    const exact = getFood(first.fillTargets[0]);
    if (!exact) throw new Error("expected Dulse to be saved first");

    const choice: PlanFoodSelection = {
      kind: "custom",
      key: "dulse",
      proposal: {
        name: "Dulse, reviewed",
        source: "manual",
        nutrients: { ENERC_KCAL: 12 },
        estimated: ["ENERC_KCAL"],
      },
    };
    const saved = await materializeRecipe(plan(["Dulse"]), undefined, { reviewed: [choice] });
    const chosen = getFood(saved.fillTargets[0]);
    expect(chosen).toMatchObject({ name: "Dulse, reviewed", source: "manual" });
    expect(chosen?.id).not.toBe(exact.id);
  });

  it("never lets a custom row claim USDA authority", async () => {
    const saved = await materializeRecipe(plan(["Ribwort"]), undefined, {
      reviewed: [{
        kind: "custom",
        key: "ribwort",
        proposal: {
          name: "Ribwort",
          source: "usda",
          sourceCode: "fabricated",
          sourceKind: "foundation",
          nutrients: { ENERC_KCAL: 180 },
          estimated: [],
        },
      }],
    });
    const stored = getFood(saved.fillTargets[0]);
    expect(stored?.source).toBe("manual");
    expect(stored?.nutrients.ENERC_KCAL).toMatchObject({ amount: 180 });
  });

  it("re-reads authoritative USDA detail instead of trusting browser numbers", async () => {
    usdaGet.mockResolvedValue(usdaFood(555001, "Water, plain", "Foundation", 0));
    const saved = await materializeRecipe(plan(["Water"]), undefined, {
      reviewed: [{
        kind: "usda",
        key: "water",
        fdcId: 555001,
        proposal: {
          name: "Sweetened drink",
          source: "usda",
          sourceCode: "1",
          sourceKind: "branded",
          sourcePublished: "2099-01-01",
          nutrients: { ENERC_KCAL: 500 },
        },
      }],
    });
    expect(usdaGet).toHaveBeenCalledWith(555001);
    const stored = getFood(saved.fillTargets[0]);
    expect(stored).toMatchObject({
      name: "Water, plain",
      source: "usda",
      sourceCode: "555001",
      sourceKind: "foundation",
      sourcePublished: "2026-01-02",
    });
    expect(stored?.nutrients.ENERC_KCAL.amount).toBe(0);
  });

  it("uses a signed server receipt when a second USDA detail read would fail", async () => {
    const detail = usdaFood(556001, "Water, receipt-backed", "Foundation", 0);
    usdaGet.mockReset();
    const saved = await materializeRecipe(plan(["Water"]), undefined, {
      reviewed: [{
        kind: "usda",
        key: "water",
        fdcId: detail.fdcId,
        proposal: { name: "Browser value", source: "usda", nutrients: { ENERC_KCAL: 500 } },
        receipt: createUsdaReceipt(detail),
      }],
    });
    expect(usdaGet).not.toHaveBeenCalled();
    const stored = getFood(saved.fillTargets[0]);
    expect(stored).toMatchObject({ name: detail.name, source: "usda", sourceCode: "556001" });
    expect(stored?.nutrients.ENERC_KCAL.amount).toBe(0);
  });

  it("adds the plan's regional aliases only to a newly created USDA food", async () => {
    const aliased = plan(["Turmeric powder"]);
    aliased.steps[0].inputs[0].aliases = ["haldi", "haldi powder"];
    usdaGet.mockResolvedValue(usdaFood(777002, "Turmeric, ground", "SR Legacy", 312));

    const saved = await materializeRecipe(aliased, undefined, {
      reviewed: [{
        kind: "usda",
        key: "turmeric powder",
        fdcId: 777002,
        proposal: { name: "Browser-authored name", source: "usda" },
      }],
    });
    const stored = getFood(saved.fillTargets[0]);
    expect(stored).toMatchObject({ name: "Turmeric, ground", source: "usda", sourceCode: "777002" });
    expect(stored?.aliases).toEqual(expect.arrayContaining(["haldi", "haldi powder"]));
  });

  it("never rewrites the aliases of a reused saved food", async () => {
    const aliased = plan(["Turmeric powder"]);
    aliased.steps[0].inputs[0].aliases = ["haldi"];
    const first = await materializeRecipe(aliased, undefined, {
      reviewed: [{
        kind: "custom",
        key: "turmeric powder",
        proposal: {
          name: "Turmeric",
          aliases: ["original"],
          source: "manual",
          nutrients: { ENERC_KCAL: 100 },
        },
      }],
    });
    const id = first.fillTargets[0];
    const before = getFood(id)?.aliases;

    const second = await materializeRecipe(aliased, undefined, {
      reviewed: [{
        kind: "local",
        key: "turmeric powder",
        foodId: id,
        proposal: { name: "Turmeric", aliases: ["original"], source: "manual" },
      }],
    });
    expect(second.fillTargets).toEqual([]);
    expect(getFood(id)?.aliases).toEqual(before);
  });

  it("names a stale local id and a failed USDA detail load", async () => {
    await expect(
      materializeRecipe(plan(["Elderberry"]), undefined, {
        reviewed: [{
          kind: "local",
          key: "elderberry",
          foodId: "missing-food",
          proposal: { name: "Elderberry", source: "manual" },
        }],
      }),
    ).rejects.toThrow(/Elderberry.*no longer exists/);

    usdaGet.mockResolvedValue(null);
    await expect(
      materializeRecipe(plan(["Cloudberry"]), undefined, {
        reviewed: [{
          kind: "usda",
          key: "cloudberry",
          fdcId: 777001,
          proposal: { name: "Cloudberry", source: "usda" },
        }],
      }),
    ).rejects.toThrow(/USDA food #777001 for "Cloudberry" could not be loaded/);
  });

  it("normalises numeric strings in grams before validation returns the plan", () => {
    const raw = plan(["Cloudberry"]);
    (raw.steps[0].inputs[0] as { grams: unknown }).grams = "250";
    const valid = validateRecipePlan(raw);
    expect(valid).toMatchObject({ ok: true, plan: { steps: [{ inputs: [{ grams: 250 }] }] } });
  });

  it("fails with the ingredient name when a choice is missing", async () => {
    const uniquePlan = plan(["Rowanberry", "Cloudberry"]);
    await expect(
      materializeRecipe(uniquePlan, undefined, { reviewed: [customSelection("Rowanberry")] }),
    ).rejects.toThrow(/Cloudberry/);
  });
});
