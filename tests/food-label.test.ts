import { describe, expect, it } from "vitest";
import { labelAfterFoodSwap } from "@/lib/nutrition/food-label";

describe("ingredient name after a food swap", () => {
  it("follows the new food when the name was just the old food", () => {
    expect(labelAfterFoodSwap("Paneer", "Paneer", "Tofu")).toBe("Tofu");
    expect(labelAfterFoodSwap("  Paneer  ", "Paneer", "Tofu")).toBe("Tofu");
  });

  it("uses the new food when the recipe never had its own name", () => {
    expect(labelAfterFoodSwap("", "Paneer", "Tofu")).toBe("Tofu");
    expect(labelAfterFoodSwap(null, "Paneer", "Tofu")).toBe("Tofu");
    expect(labelAfterFoodSwap(undefined, undefined, "Tofu")).toBe("Tofu");
  });

  it("keeps a name the cook wrote", () => {
    expect(labelAfterFoodSwap("Amma's paneer", "Paneer", "Tofu")).toBe("Amma's paneer");
  });
});
