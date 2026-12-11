import { describe, expect, it } from "vitest";
import { capturedFoodToFood, foodToInput, prepareCapturedFood } from "@/lib/captured-food";

describe("prepareCapturedFood", () => {
  it("rejects an empty name", () => {
    const r = prepareCapturedFood({ name: "  " });
    expect(r.ok).toBe(false);
  });

  it("keeps omitted nutrients unknown", () => {
    const r = prepareCapturedFood({ name: "Test food" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.food.nutrients.every((n) => n.status === "unknown" && n.amount == null)).toBe(true);
    }
  });

  it("marks estimated nutrients as estimated", () => {
    const r = prepareCapturedFood({
      name: "Test food",
      nutrients: { ENERC_KCAL: 100, PROCNT: 5 },
      estimated: ["PROCNT"],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const kcal = r.food.nutrients.find((n) => n.nutrient === "ENERC_KCAL")!;
      const prot = r.food.nutrients.find((n) => n.nutrient === "PROCNT")!;
      expect(kcal.status).toBe("known");
      expect(prot.status).toBe("estimated");
    }
  });

  it("keeps a model reason only on its estimated nutrient", () => {
    const r = prepareCapturedFood({
      name: "Test food",
      nutrients: { ENERC_KCAL: 100, PROCNT: 5 },
      estimated: ["PROCNT"],
      estimatedNotes: { PROCNT: "[low] Typical dal range" },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.food.nutrients.find((n) => n.nutrient === "PROCNT")?.note)
        .toBe("[low] Typical dal range");
      expect(r.food.nutrients.find((n) => n.nutrient === "ENERC_KCAL")?.note).toBeFalsy();
    }
  });

  it("rejects estimate notes that are malformed or attached to known values", () => {
    expect(prepareCapturedFood({
      name: "X",
      nutrients: { ENERC_KCAL: 100 },
      estimatedNotes: { ENERC_KCAL: "not marked estimated" },
    }).ok).toBe(false);
    expect(prepareCapturedFood({
      name: "X",
      nutrients: { PROCNT: 5 },
      estimated: ["PROCNT"],
      estimatedNotes: { PROCNT: 42 as never },
    }).ok).toBe(false);
  });

  it("rejects energy above 900 kcal/100g", () => {
    const r = prepareCapturedFood({ name: "X", nutrients: { ENERC_KCAL: 950 } });
    expect(r.ok).toBe(false);
  });

  it("rejects a non-positive portion weight", () => {
    const r = prepareCapturedFood({ name: "X", portions: [{ label: "bowl", grams: 0 }] });
    expect(r.ok).toBe(false);
  });

  it("rejects too many portions", () => {
    const portions = Array.from({ length: 21 }, (_, i) => ({ label: `p${i}`, grams: 10 }));
    const r = prepareCapturedFood({ name: "X", portions });
    expect(r.ok).toBe(false);
  });

  it("dedupes aliases", () => {
    const r = prepareCapturedFood({ name: "X", aliases: ["a", "a", " b ", ""] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.food.aliases).toEqual(["a", "b"]);
  });

  it("ignores a non-string image path instead of throwing", () => {
    const r = prepareCapturedFood({ name: "X", imagePath: 123 as never });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.food.imagePath).toBeNull();
  });

  it("caps aliases and estimated codes before materialising them", () => {
    const aliases = Array.from({ length: 10_000 }, (_, i) => `alias ${i}`);
    const r = prepareCapturedFood({ name: "X", aliases });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.food.aliases).toHaveLength(12);

    const estimated = new Array(101).fill("FAT");
    expect(prepareCapturedFood({ name: "X", estimated }).ok).toBe(false);
  });
});

describe("nutrition basis conversion (F-01)", () => {
  it("converts per-serving label amounts to per 100 g", () => {
    const r = prepareCapturedFood({
      name: "Curd",
      basis: "per_serving",
      servingSizeG: 40,
      nutrients: { ENERC_KCAL: 60, PROCNT: 4 },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.food.basis).toBe("per_serving");
      expect(r.food.nutrients.find((n) => n.nutrient === "ENERC_KCAL")?.amount).toBe(150);
      expect(r.food.nutrients.find((n) => n.nutrient === "PROCNT")?.amount).toBe(10);
    }
  });

  it("converts pack amounts using serving size × servings per pack", () => {
    const r = prepareCapturedFood({
      name: "Pack",
      basis: "per_pack",
      servingSizeG: 25,
      servingsPerPack: 4,
      nutrients: { ENERC_KCAL: 500 },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.food.nutrients.find((n) => n.nutrient === "ENERC_KCAL")?.amount).toBe(500);
  });

  it("blocks an ambiguous non-100 g basis instead of guessing", () => {
    expect(prepareCapturedFood({
      name: "X",
      basis: "per_serving",
      nutrients: { ENERC_KCAL: 100 },
    }).ok).toBe(false);
    expect(prepareCapturedFood({
      name: "X",
      basis: "per_pack",
      servingSizeG: 30,
      nutrients: { ENERC_KCAL: 100 },
    }).ok).toBe(false);
  });

  it("keeps editor round-trips at the label value, not double-converted", () => {
    const prepared = prepareCapturedFood({
      name: "Curd",
      basis: "per_serving",
      servingSizeG: 40,
      nutrients: { ENERC_KCAL: 60 },
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const saved = capturedFoodToFood({ ...prepared.food, id: "f-1" });
    const proposal = foodToInput(saved);

    expect(proposal.basis).toBe("per_serving");
    expect(proposal.nutrients?.ENERC_KCAL).toBe(60);
    const again = prepareCapturedFood(proposal);
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.food.nutrients.find((n) => n.nutrient === "ENERC_KCAL")?.amount).toBe(150);
    }
  });
});
