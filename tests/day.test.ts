import { describe, expect, it } from "vitest";
import { SEED_FOODS } from "@/lib/data/foods";
import { dayRollup as diaryDayRollup } from "@/lib/day";
import { makeProfile, perServing, rollup } from "@/lib/nutrition/engine";
import type { Food } from "@/lib/nutrition/types";
import { dayRollup as planDayRollup, type PlanEntry, type PlanRecipeOption } from "@/lib/plan";
import type { Entry } from "@/lib/db/entries";

/** The diary and the plan must tell the same story about a pinned recipe. */

const paneer = SEED_FOODS.find((food) => food.id === "paneer")!;
const foodById = new Map<string, Food>(SEED_FOODS.map((food) => [food.id, food]));
const resolveFood = (id: string): Food => foodById.get(id)!;

const recipeProfile = makeProfile({ ENERC_KCAL: 300, PROCNT: 20 }, "test");
const recipe: PlanRecipeOption = {
  recipeId: "r1",
  name: "Test dish",
  versionId: "v1",
  versionNo: 1,
  label: null,
  isCurrent: true,
  servings: 2,
  perServing: perServing(rollup([{ label: "x", profile: recipeProfile, grams: 100 }]), 2),
};
const recipeByVersion = new Map([[recipe.versionId, recipe]]);

function diaryEntry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: "d1",
    personId: "p1",
    foodId: paneer.id,
    recipeVersionId: null,
    grams: 100,
    amount: 100,
    unit: "g",
    day: "2026-11-09",
    createdAt: "2026-11-09T08:00:00.000Z",
    ...overrides,
  };
}

function pinnedEntry(overrides: Partial<Entry> = {}): Entry {
  return diaryEntry({
    id: "d2",
    foodId: null,
    recipeVersionId: recipe.versionId,
    grams: 0,
    amount: 1,
    unit: "serving",
    ...overrides,
  });
}

function planEntry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: "p1",
    planId: "plan-1",
    day: "2026-11-09",
    slot: "breakfast",
    position: 0,
    foodId: paneer.id,
    recipeVersionId: null,
    grams: 100,
    amount: null,
    unit: null,
    servings: null,
    ...overrides,
  };
}

function pinnedPlanEntry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return planEntry({
    id: "p2",
    slot: "lunch",
    foodId: null,
    recipeVersionId: recipe.versionId,
    grams: null,
    servings: 1,
    ...overrides,
  });
}

describe("diary day rollup", () => {
  it("keeps known food data and flags an unavailable pinned version", () => {
    const known = diaryDayRollup([diaryEntry()], resolveFood);
    const result = diaryDayRollup(
      [diaryEntry(), pinnedEntry({ recipeVersionId: "gone" })],
      resolveFood,
      new Map(),
    );

    expect(result.totals.ENERC_KCAL).toBeCloseTo(known.totals.ENERC_KCAL!, 5);
    expect(result.coverage.ENERC_KCAL).toEqual({ known: 1, total: 2 });
    expect(result.status.ENERC_KCAL).toBe("estimated");
    expect(result.unresolved).toEqual([
      "Pinned recipe version gone unavailable — snapshot missing",
    ]);
  });

  it("does not return a food-only day for an empty recipe map", () => {
    const result = diaryDayRollup(
      [pinnedEntry({ recipeVersionId: "gone" })],
      resolveFood,
      new Map(),
    );

    expect(result.totals.ENERC_KCAL).toBeNull();
    expect(result.coverage.ENERC_KCAL).toEqual({ known: 0, total: 1 });
    expect(result.status.ENERC_KCAL).toBe("unknown");
    expect(result.unresolved).toHaveLength(1);
  });

  it("matches the plan adapter for an equivalent day", () => {
    const diary = diaryDayRollup(
      [diaryEntry(), pinnedEntry()],
      resolveFood,
      recipeByVersion,
    );
    const plan = planDayRollup(
      [planEntry(), pinnedPlanEntry()],
      foodById,
      recipeByVersion,
    );

    expect(diary.totals).toEqual(plan.totals);
    expect(diary.status).toEqual(plan.status);
    expect(diary.coverage).toEqual(plan.coverage);
    expect(diary.unresolved ?? []).toEqual(plan.unresolved ?? []);
  });
});
