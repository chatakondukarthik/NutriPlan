import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Food } from "@/lib/nutrition/types";
import type { RecipePlan } from "@/lib/ai-generate-recipe";
import type { UsdaStubs } from "@/lib/ai/food-resolve";

// The resolver module pulls in the database at import time, so the database
// path MUST be pointed at a throwaway file before any of these are loaded.
let matchLocalFood: typeof import("@/lib/ai/food-resolve")["matchLocalFood"];
let planUniqueFoodNames: typeof import("@/lib/ai/food-resolve")["planUniqueFoodNames"];
let resolvePlanFoods: typeof import("@/lib/ai/food-resolve")["resolvePlanFoods"];
let scoreName: typeof import("@/lib/ai/food-resolve")["scoreName"];

let dir: string;

const food = (id: string, name: string, aliases: string[] = []): Food =>
  ({ id, name, aliases }) as unknown as Food;

const PANEER = food("f-paneer", "Paneer", ["cottage cheese", "panir", "chhena"]);
const ONION = food("f-onion", "Onion");
const THIGH = food("f-thigh", "Chicken, thigh, boneless, raw");
const MRICE = food("f-rice", "Rice, raw milled", ["chawal"]);

function plan(inputs: string[]): RecipePlan {
  return {
    name: "Test dish",
    servings: 2,
    instructions: "",
    steps: [
      {
        name: "Prep",
        operation: "prep",
        inputs: inputs.map((foodName) => ({ foodName, grams: 100 })),
      },
    ],
  };
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-resolve-import-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "import.sqlite"));
  ({ matchLocalFood, planUniqueFoodNames, resolvePlanFoods, scoreName } = await import(
    "@/lib/ai/food-resolve"
  ));
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function usdaStub(hits: Array<{ fdcId: number; name: string }> | "throw"): UsdaStubs {
  return {
    search: async () => {
      if (hits === "throw") throw new Error("network down");
      return hits.map((h) => ({
        fdcId: h.fdcId,
        name: h.name,
        nutrients: { ENERC_KCAL: 150, PROCNT: 20 },
      }));
    },
    get: async (fdcId: number) =>
      hits === "throw"
        ? null
        : (() => {
            const hit = hits.find((h) => h.fdcId === fdcId);
            return hit ? { ...hit, nutrients: { ENERC_KCAL: 150, PROCNT: 20 } } : null;
          })(),
  };
}

describe("scoreName", () => {
  it("scores full coverage at 1 regardless of punctuation and case", () => {
    expect(scoreName("PANEER", "Paneer")).toBe(1);
    expect(scoreName("chicken, thigh", "Chicken thigh")).toBe(1);
  });

  it("scores partial coverage proportionally", () => {
    // Size/count words are dropped; cut, variety and doneness words are not.
    expect(scoreName("small chicken thighs", "chicken thigh")).toBe(1);
    expect(scoreName("boneless chicken thigh", "chicken thigh")).toBe(2 / 3);
    expect(scoreName("chicken quinoa", "chicken")).toBe(0.5);
    expect(scoreName("basmati rice", "rice")).toBe(0.5);
    expect(scoreName("raw chicken", "chicken")).toBe(0.5);
  });
});

describe("matchLocalFood", () => {
  const foods = [PANEER, ONION, THIGH, MRICE];

  it("matches exact names case-insensitively, ignoring surrounding space", () => {
    expect(matchLocalFood("  paneer ", foods)?.food.id).toBe("f-paneer");
    expect(matchLocalFood("ONION", foods)?.food.id).toBe("f-onion");
  });

  it("matches aliases", () => {
    expect(matchLocalFood("dahi", [food("f-curd", "Curd", ["dahi", "yogurt"])])?.food.id).toBe("f-curd");
    expect(matchLocalFood("chhena", foods)?.food.id).toBe("f-paneer");
  });

  it("uses a plan's regional alias as an exact reuse of an English food", () => {
    const turmeric = food("f-turmeric", "Turmeric powder", ["haldi"]);
    expect(matchLocalFood("Turmeric powder", [turmeric], ["haldi"])?.food.id).toBe("f-turmeric");
    expect(matchLocalFood("haldi", [turmeric], ["haldi"])?.food.id).toBe("f-turmeric");
  });

  it("ignores size and count words when looking for the same food", () => {
    expect(matchLocalFood("small onion", [ONION])?.food.id).toBe("f-onion");
    expect(matchLocalFood("2 small green chillies", [food("f-chilli", "Green chilli")])?.food.id).toBe("f-chilli");
  });

  it("matches planned names to structured names by token coverage", () => {
    expect(matchLocalFood("boneless chicken thigh", foods)?.food.id).toBe("f-thigh");
    expect(matchLocalFood("raw milled rice", foods)?.food.id).toBe("f-rice");
  });

  it("rejects matches below the coverage threshold", () => {
    expect(matchLocalFood("quinoa", foods)).toBeNull();
    expect(matchLocalFood("chicken quinoa salmon", foods)).toBeNull();
  });
});

describe("planUniqueFoodNames", () => {
  it("deduplicates case-insensitively, preserving order", () => {
    const p = plan(["Paneer", "paneer", "Onion", " PANEER ", "onion"]);
    expect(planUniqueFoodNames(p)).toEqual(["Paneer", "Onion"]);
  });

  it("stops at 60 unique names so USDA fan-out is bounded", () => {
    const p = plan(Array.from({ length: 70 }, (_, i) => `food ${i}`));
    expect(planUniqueFoodNames(p)).toHaveLength(60);
  });
});

describe("validateRecipePlan caps", () => {
  async function validate(raw: unknown) {
    const { validateRecipePlan } = await import("@/lib/ai-generate-recipe");
    return validateRecipePlan(raw);
  }

  const validPlan = {
    name: "Test dish",
    servings: 2,
    instructions: "",
    steps: [
      {
        name: "Mix",
        operation: "mix",
        inputs: [
          { foodName: "Paneer", grams: 100 },
          { foodName: "Onion", grams: 50 },
        ],
      },
    ],
  };

  it("rejects a plan with more than 60 unique ingredients", async () => {
    const tooMany = {
      ...validPlan,
      steps: [
        {
          name: "Mix",
          operation: "mix",
          inputs: Array.from({ length: 61 }, (_, i) => ({ foodName: `food ${i}`, grams: 100 })),
        },
      ],
    };
    expect((await validate(tooMany)).ok).toBe(false);
  });

  it("moves known regional primary names into aliases instead of storing Hindglish", async () => {
    const valid = await validate({
      ...validPlan,
      steps: [{
        name: "Mix",
        operation: "mix",
        inputs: [
          { foodName: "Lal Mirchi Powder", grams: 5 },
          { foodName: "Haldi", grams: 3 },
        ],
      }],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    const inputs = valid.plan.steps[0].inputs;
    expect(inputs.map((input) => input.foodName)).toEqual(["red chilli powder", "turmeric powder"]);
    expect(inputs[0].aliases).toContain("Lal Mirchi Powder");
    expect(inputs[1].aliases).toContain("Haldi");
  });

  it("rejects an oversized ingredient name and instructions", async () => {
    const longName = {
      ...validPlan,
      steps: [
        {
          name: "Mix",
          operation: "mix",
          inputs: [{ foodName: "x".repeat(201), grams: 1 }],
        },
      ],
    };
    expect((await validate(longName)).ok).toBe(false);

    const longInstructions = { ...validPlan, instructions: "x".repeat(20_001) };
    expect((await validate(longInstructions)).ok).toBe(false);
  });

  it("accepts a normal plan", async () => {
    expect((await validate(validPlan)).ok).toBe(true);
  });

  it("bounds aliases without changing the English food name", async () => {
    const result = await validate({
      ...validPlan,
      steps: [{
        ...validPlan.steps[0],
        inputs: [{
          foodName: "Turmeric powder",
          grams: 4,
          aliases: ["haldi", " haldi ", "Turmeric powder", 7, "haldi powder"],
        }],
      }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.steps[0].inputs[0].foodName).toBe("Turmeric powder");
    expect(result.plan.steps[0].inputs[0].aliases).toEqual(["haldi", "haldi powder"]);
  });
});

describe("resolvePlanFoods (persist: false — preview)", () => {
  const foods = [PANEER, ONION, THIGH, MRICE];

  it("reuses local foods without calling USDA at all", async () => {
    let searches = 0;
    const stub: UsdaStubs = {
      search: async () => {
        searches += 1;
        return [];
      },
      get: async () => null,
    };

    const result = await resolvePlanFoods(plan(["paneer", "Onion"]), foods, {
      persist: false,
      usda: stub,
    });

    expect(result.resolutions.map((r) => [r.name, r.status])).toEqual([
      ["paneer", "reused"],
      ["Onion", "reused"],
    ]);
    expect(searches).toBe(0);
  });

  it("matches the plan's alias to a saved English food without a USDA lookup", async () => {
    let searches = 0;
    const aliased = plan(["Turmeric powder"]);
    aliased.steps[0].inputs[0].aliases = ["haldi"];
    const result = await resolvePlanFoods(aliased, [food("f-turmeric", "Turmeric", ["haldi"])], {
      persist: false,
      usda: {
        search: async () => {
          searches += 1;
          return [];
        },
        get: async () => null,
      },
    });
    expect(result.resolutions[0]).toMatchObject({ status: "reused", foodId: "f-turmeric" });
    expect(searches).toBe(0);
  });

  it("reports a USDA import for a miss with a confident USDA hit", async () => {
    // no chicken in the local fixtures for this one
    const withoutChicken = [PANEER, ONION, MRICE];
    const result = await resolvePlanFoods(plan(["chicken breast"]), withoutChicken, {
      persist: false,
      usda: usdaStub([{ fdcId: 171077, name: "Chicken, broilers or fryers, breast, meat only, raw" }]),
    });

    expect(result.resolutions).toHaveLength(1);
    expect(result.resolutions[0]).toMatchObject({
      status: "usda-import",
      fdcId: 171077,
      foodId: null, // nothing written at preview time
    });
  });

  it("falls back to provisional when USDA finds nothing and when USDA is down", async () => {
    const empty = await resolvePlanFoods(plan(["drumstick leaves"]), foods, {
      persist: false,
      usda: usdaStub([]),
    });
    expect(empty.resolutions[0].status).toBe("provisional");

    const down = await resolvePlanFoods(plan(["drumstick leaves"]), foods, {
      persist: false,
      usda: usdaStub("throw"),
    });
    expect(down.resolutions[0].status).toBe("provisional");
  });

  it("does not reuse a different cut just because one token matches", async () => {
    const result = await resolvePlanFoods(plan(["chicken breast"]), foods, {
      persist: false,
      usda: usdaStub([{ fdcId: 171077, name: "Chicken breast raw" }]),
    });
    // A thigh is not a breast. The USDA reference record wins over a noisy
    // one-token local guess.
    expect(result.resolutions[0].status).toBe("usda-import");
    expect(result.resolutions[0].matchedName).toContain("Chicken breast");
  });

  it("handles singular/plural forms on both sides of the match", () => {
    expect(matchLocalFood("chicken thighs", [THIGH])?.food.id).toBe("f-thigh");
    expect(matchLocalFood("boneless chicken thighs", [THIGH])?.food.id).toBe("f-thigh");
    expect(matchLocalFood("garlic cloves", [food("f-garlic", "Garlic")])?.food.id).toBe("f-garlic");
    expect(matchLocalFood("tomatoes", [food("f-tomato", "Tomato")])?.food.id).toBe("f-tomato");
  });

  it("does not treat identity-changing words as descriptors", () => {
    expect(matchLocalFood("chicken fillets", [THIGH])).toBeNull();
    expect(matchLocalFood("basmati rice", [MRICE])).toBeNull();
    expect(matchLocalFood("fresh paneer", [PANEER])).toBeNull();
  });

  it("does not write anything in preview mode", async () => {
    const withoutChicken = [PANEER, ONION, MRICE];
    const result = await resolvePlanFoods(plan(["chicken breast"]), withoutChicken, {
      persist: false,
      usda: usdaStub([{ fdcId: 171077, name: "Chicken breast raw" }]),
    });
    expect(result.map.get("chicken breast")).toBeNull();
  });
});

describe("resolvePlanFoods (persist: true — confirm)", () => {
  let listFoods: typeof import("@/lib/db/foods")["listFoods"];
  let getFood: typeof import("@/lib/db/foods")["getFood"];

  beforeAll(async () => {
    ({ listFoods, getFood } = await import("@/lib/db/foods"));
  });

  it("creates a USDA-sourced captured food and reuses it on the next resolution", async () => {
    // Deliberately not a name the bundled reference snapshot already covers:
    // this test is about the live-import fallback, not local reuse.
    const dish = plan(["chicken thigh test cut alpha"]);
    const stub = usdaStub([{ fdcId: 171111, name: "Chicken thigh test cut alpha" }]);

    const first = await resolvePlanFoods(dish, listFoods(), { persist: true, usda: stub });
    expect(first.resolutions[0].status).toBe("usda-import");
    const savedId = first.map.get("chicken thigh test cut alpha");
    if (!savedId) throw new Error("expected a saved USDA food id");

    const saved = getFood(savedId);
    expect(saved?.source).toBe("usda");

    // second time, the local database has it — USDA is never consulted
    let searches = 0;
    const counting: UsdaStubs = {
      search: async () => {
        searches += 1;
        return [];
      },
      get: async () => null,
    };
    const second = await resolvePlanFoods(dish, listFoods(), { persist: true, usda: counting });
    expect(second.resolutions[0].status).toBe("reused");
    expect(searches).toBe(0);
    expect(second.map.get("chicken thigh test cut alpha")).toBe(savedId);
  });

  it("creates a provisional food when nothing has an answer", async () => {
    const dish = plan(["murgh malai leaves xyzzy"]);
    const result = await resolvePlanFoods(dish, listFoods(), { persist: true, usda: usdaStub([]) });

    expect(result.resolutions[0].status).toBe("provisional");
    const id = result.map.get("murgh malai leaves xyzzy");
    if (!id) throw new Error("expected a provisional food id");
    expect(getFood(id)?.source).toBe("ai-generated");
  });

  it("reuses manual/captured foods exactly, so hand-made records are used first", async () => {
    // Descriptor-only words still resolve to the exact saved food.
    const result = await resolvePlanFoods(plan(["small paneer"]), listFoods(), {
      persist: false,
      usda: false,
    });
    expect(result.resolutions[0].status).toBe("reused");
  });

  it("does not silently reuse a differently prepared saved food", async () => {
    const result = await resolvePlanFoods(plan(["fresh paneer"]), listFoods(), {
      persist: false,
      usda: false,
    });
    expect(result.resolutions[0].status).toBe("provisional");
  });
});
