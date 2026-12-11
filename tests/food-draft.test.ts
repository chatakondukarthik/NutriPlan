import { describe, expect, it } from "vitest";
import {
  applyFoodProposal,
  foodDraftFromFood,
  foodDraftFromInput,
  foodDraftToInput,
  type FoodDraft,
} from "@/lib/food-draft";
import type { Food } from "@/lib/nutrition/types";

const empty = (): FoodDraft => foodDraftFromInput();

describe("shared food draft", () => {
  it("marks AI-supplied nutrients as estimated even when the model omits estimated[]", () => {
    const next = applyFoodProposal(empty(), {
      name: "Mom's curd",
      nutrients: { ENERC_KCAL: 61, PROCNT: 3.5 },
      source: "manual",
      estimated: [],
    }, "ai");

    expect(next.source).toBe("ai-generated");
    expect(next.estimated).toEqual(new Set(["ENERC_KCAL", "PROCNT"]));
    expect(foodDraftToInput(next)).toMatchObject({
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 61, PROCNT: 3.5 },
      estimated: ["ENERC_KCAL", "PROCNT"],
    });
  });

  it("keeps USDA provenance through the shared editor round-trip", () => {
    const next = applyFoodProposal(empty(), {
      name: "Chicken, thigh, raw",
      source: "usda",
      sourceCode: "171111",
      sourceKind: "foundation",
      sourcePublished: "2026-01-02",
      nutrients: { ENERC_KCAL: 120 },
    }, "usda");

    expect(next).toMatchObject({
      source: "usda",
      sourceCode: "171111",
      sourceKind: "foundation",
      sourcePublished: "2026-01-02",
    });
    expect(foodDraftToInput(next)).toMatchObject({
      source: "usda",
      sourceCode: "171111",
      sourceKind: "foundation",
      sourcePublished: "2026-01-02",
    });
  });

  it("reads status and provenance from a saved food", () => {
    const saved = {
      id: "f-1",
      name: "Curd",
      category: "Dairy",
      kind: "provisional",
      state: "raw",
      basis: "per_100g",
      source: "manual",
      sourceCode: "label-9",
      sourceKind: "manual",
      sourcePublished: "2026-02-03",
      nutrients: { ENERC_KCAL: { amount: 61, status: "estimated" } },
    } as unknown as Food;

    const draft = foodDraftFromFood(saved);
    expect(draft.sourceCode).toBe("label-9");
    expect(draft.estimated.has("ENERC_KCAL")).toBe(true);
    expect(foodDraftToInput(draft)).toMatchObject({
      sourceCode: "label-9",
      sourcePublished: "2026-02-03",
      estimated: ["ENERC_KCAL"],
    });
  });

  it("edits a per-serving food at its label value without double conversion", () => {
    const saved = {
      id: "f-2",
      name: "Curd",
      category: "Dairy",
      kind: "provisional",
      state: "raw",
      basis: "per_serving",
      servingSizeG: 40,
      source: "manual",
      nutrients: { ENERC_KCAL: { amount: 150, status: "known" } },
    } as unknown as Food;

    const draft = foodDraftFromFood(saved);
    expect(draft.basis).toBe("per_serving");
    expect(draft.nutrients.ENERC_KCAL).toBe("60");
    expect(foodDraftToInput(draft)).toMatchObject({
      basis: "per_serving",
      nutrients: { ENERC_KCAL: 60 },
    });
  });

  it("replaces, never merges, nutrients from a second proposal", () => {
    const first = applyFoodProposal(empty(), { name: "One", nutrients: { ENERC_KCAL: 90 } }, "ai");
    const second = applyFoodProposal(first, { name: "Two", nutrients: { PROCNT: 2 } }, "manual");
    expect(second.nutrients).toEqual({ PROCNT: "2" });
    expect(second.estimated).toEqual(new Set());
  });
});
