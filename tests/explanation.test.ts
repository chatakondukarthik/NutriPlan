import { describe, expect, it } from "vitest";
import {
  cleanExplanation,
  cleanFactorExplanations,
  cleanStepExplanation,
  MAX_FACTOR_EXPLANATION_LENGTH,
  MAX_ESTIMATE_EXPLANATION_LENGTH,
} from "@/lib/nutrition/explanation";

describe("explanation records", () => {
  it("keeps AI wording and a cook rewrite separately, with an honest source", () => {
    const clean = cleanExplanation(
      { ai: "Oil is retained.", text: "I used less oil.", source: "cook", confidence: "low" },
      MAX_FACTOR_EXPLANATION_LENGTH,
    );
    expect(clean).toEqual({
      ai: "Oil is retained.",
      text: "I used less oil.",
      source: "cook",
      confidence: "low",
    });
  });

  it("falls back to AI wording when no displayed text is given", () => {
    const clean = cleanExplanation({ ai: "Water was drained." }, MAX_FACTOR_EXPLANATION_LENGTH);
    expect(clean?.text).toBe("Water was drained.");
    expect(clean?.source).toBe("ai");
  });

  it("drops empty or non-textual records", () => {
    expect(cleanExplanation({ ai: "", text: "   " }, MAX_FACTOR_EXPLANATION_LENGTH)).toBeUndefined();
    expect(cleanExplanation("why", MAX_FACTOR_EXPLANATION_LENGTH)).toBeUndefined();
    expect(cleanExplanation(null, MAX_FACTOR_EXPLANATION_LENGTH)).toBeUndefined();
  });

  it("caps both fields and uses the step-level cap for summaries", () => {
    const long = "x".repeat(3_000);
    const factor = cleanExplanation({ ai: long, text: long }, MAX_FACTOR_EXPLANATION_LENGTH)!;
    expect(factor.ai).toHaveLength(MAX_FACTOR_EXPLANATION_LENGTH);
    expect(factor.text).toHaveLength(MAX_FACTOR_EXPLANATION_LENGTH);
    const step = cleanStepExplanation({ ai: long, text: long })!;
    expect(step.ai).toHaveLength(MAX_ESTIMATE_EXPLANATION_LENGTH);
    expect(step.text).toHaveLength(MAX_ESTIMATE_EXPLANATION_LENGTH);
  });

  it("accepts the estimator's plain-string step summary", () => {
    expect(cleanStepExplanation("Water-soluble vitamins leach into the discarded water.")).toEqual({
      ai: "Water-soluble vitamins leach into the discarded water.",
      text: "Water-soluble vitamins leach into the discarded water.",
      source: "ai",
    });
    expect(cleanStepExplanation("   ")).toBeUndefined();
  });

  it("drops unknown nutrient codes and malformed factor explanations", () => {
    const clean = cleanFactorExplanations({
      FAT: { ai: "Oil is retained.", text: "Oil is retained.", source: "ai" },
      NOPE: { ai: "nonsense", text: "nonsense", source: "ai" },
      VITC: "not a record",
    });
    expect(Object.keys(clean)).toEqual(["FAT"]);
    expect(clean.FAT?.source).toBe("ai");
  });
});
