import { describe, expect, it } from "vitest";
import { SEED_FOODS } from "@/lib/data/foods";
import { getReferenceFood } from "@/lib/db/reference";
import { defaultAmountFor } from "@/lib/nutrition/defaults";
import { fmtQuantity } from "@/lib/format";
import type { Food } from "@/lib/nutrition/types";

function seed(id: string): Food {
  const food = SEED_FOODS.find((candidate) => candidate.id === id);
  if (!food) throw new Error(`Missing seed food ${id}`);
  return food;
}

function reference(id: string): Food {
  const food = getReferenceFood(id);
  if (!food) throw new Error(`Missing reference food ${id}`);
  return food;
}

describe("household defaults", () => {
  it("weighs paneer, tomato and onion in grams instead of cups", () => {
    const paneer = defaultAmountFor(seed("paneer"));
    expect(paneer).toMatchObject({ amount: 100, unit: "g" });

    const tomato = defaultAmountFor(seed("tomato"));
    expect(tomato.unit).toBe("g");
    expect(tomato.amount).toBe(123);

    const onion = defaultAmountFor(seed("onion"));
    expect(onion.unit).toBe("g");
    expect(onion.amount).toBe(110);
  });

  it("uses the household-weight rule for the USDA rows too, where cups come first", () => {
    expect(defaultAmountFor(reference("usda-170457"))).toMatchObject({ amount: 123, unit: "g" });
    expect(defaultAmountFor(reference("usda-170000"))).toMatchObject({ amount: 110, unit: "g" });
  });

  it("counts eggs as pieces, including the USDA row", () => {
    for (const food of [seed("egg"), reference("usda-171287")]) {
      const chosen = defaultAmountFor(food);
      expect(chosen.amount).toBe(1);
      expect(chosen.unit).toBe("portion:1 large");
    }
  });

  it("keeps a user pin and the last amount used above the household rule", () => {
    const food = seed("tomato");
    expect(defaultAmountFor(food, { pin: { amount: 2, unit: "portion:1 medium" } })).toEqual({
      amount: 2,
      unit: "portion:1 medium",
      source: "pin",
    });
    expect(defaultAmountFor(food, { lastUsed: { amount: 50, unit: "g" } })).toEqual({
      amount: 50,
      unit: "g",
      source: "last-used",
    });
  });

  it("falls back to 100 g when a weighed household food has no usable portion", () => {
    const tomato: Food = { ...seed("tomato"), portions: [] };
    expect(defaultAmountFor(tomato)).toMatchObject({ amount: 100, unit: "g", source: "rule" });
  });

  it("leaves the existing spoon and cup rules alone", () => {
    const oil = seed("mustard-oil");
    expect(defaultAmountFor(oil).unit).toBe("portion:1 tbsp");
    const salt = seed("salt");
    expect(defaultAmountFor(salt).unit).toBe("portion:1 pinch");
  });
});

describe("egg quantities", () => {
  it("reads as a count, not a USDA portion label", () => {
    expect(fmtQuantity(1, "portion:1 large", "Egg, whole")).toBe("1 egg");
    expect(fmtQuantity(2, "portion:1 large", "Egg, whole")).toBe("2 eggs");
    expect(fmtQuantity(1, "portion:1 large", "Egg, white, raw")).toBe("1 egg white");
    expect(fmtQuantity(3, "portion:1 large", "Egg, yolk, raw")).toBe("3 egg yolks");
  });

  it("does not rewrite an unrelated large portion", () => {
    expect(fmtQuantity(2, "portion:1 large", "Onions, raw")).toBe("2 × 1 large");
  });
});
