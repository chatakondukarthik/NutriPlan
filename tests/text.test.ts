import { describe, expect, it } from "vitest";
import { normalizeInstructions, splitInstructionBlocks } from "@/lib/text";

describe("normalizeInstructions", () => {
  it("turns escaped line breaks into real ones", () => {
    expect(normalizeInstructions("Cook on medium heat\\nFold, and serve hot.")).toBe(
      "Cook on medium heat\nFold, and serve hot.",
    );
  });
});

describe("splitInstructionBlocks", () => {
  it("keeps plain prose as one block", () => {
    expect(splitInstructionBlocks("Whisk the eggs and cook gently.")).toEqual([
      { number: null, text: "Whisk the eggs and cook gently." },
    ]);
  });

  it("splits run-on numbered steps without rewriting the text", () => {
    const text =
      "1. Mix chilli powder, salt, and 1 tsp water into a thin slurry. 2. Crack in eggs and whisk until combined. 3. Pan-fry until cooked through.";
    expect(splitInstructionBlocks(text)).toEqual([
      {
        number: "1",
        text: "Mix chilli powder, salt, and 1 tsp water into a thin slurry.",
      },
      { number: "2", text: "Crack in eggs and whisk until combined." },
      { number: "3", text: "Pan-fry until cooked through." },
    ]);
  });

  it("keeps real line breaks inside a step and a lead paragraph before step 1", () => {
    const text = "Rest the batter for 10 minutes.\n1. Heat the pan.\n2. Pour the batter.";
    expect(splitInstructionBlocks(text)).toEqual([
      { number: null, text: "Rest the batter for 10 minutes." },
      { number: "1", text: "Heat the pan." },
      { number: "2", text: "Pour the batter." },
    ]);
  });

  it("does not treat a decimal quantity as a step marker", () => {
    expect(splitInstructionBlocks("Add 1.5 tsp salt and 2.0 g pepper.")).toEqual([
      { number: null, text: "Add 1.5 tsp salt and 2.0 g pepper." },
    ]);
  });

  it("returns an empty list for empty input", () => {
    expect(splitInstructionBlocks("")).toEqual([]);
    expect(splitInstructionBlocks(null)).toEqual([]);
  });
});
