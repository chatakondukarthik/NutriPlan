import { describe, expect, it } from "vitest";
import { GLOSSARY } from "@/lib/glossary";
import { NUTRIENT_CODES } from "@/lib/nutrition/types";

/**
 * The glossary is descriptive text only: this pins vocabulary completeness
 * without reading or synthesising any nutrient amounts.
 */
describe("glossary vocabulary", () => {
  it("covers every canonical nutrient exactly once, in canonical order", () => {
    expect(GLOSSARY).toHaveLength(NUTRIENT_CODES.length);
    expect(GLOSSARY.map((entry) => entry.code)).toEqual([...NUTRIENT_CODES]);
    expect(new Set(GLOSSARY.map((entry) => entry.code))).toEqual(new Set(NUTRIENT_CODES));
  });

  it("has plain-language text for every entry", () => {
    for (const entry of GLOSSARY) {
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.plain.length).toBeGreaterThan(0);
      expect(entry.why.length).toBeGreaterThan(0);
      expect(entry.unit.length).toBeGreaterThan(0);
      expect(entry.dailyOrWeekly.length).toBeGreaterThan(0);
    }
  });
});
