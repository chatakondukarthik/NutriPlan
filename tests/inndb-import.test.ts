import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { foodOrigin, foodProvenance } from "@/lib/provenance";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

let dir: string;
let dbMod: typeof import("@/lib/db/client");
let importInndb: typeof import("@/lib/importer/inndb")["importInndb"];
let previewInndb: typeof import("@/lib/importer/inndb")["previewInndb"];
let DEFAULT_INNDB_MAPPING: typeof import("@/lib/importer/inndb")["DEFAULT_INNDB_MAPPING"];
let listCapturedFoods: typeof import("@/lib/db/foods")["listCapturedFoods"];

const SAMPLE_INNDB_CSV = `Food name,Food group,Energy (kcal),Protein (g),Fat (g),Carbohydrate (g),Dietary fibre (g),Sodium (mg),Calcium (mg),Iron (mg)
Paneer (homemade),Dairy,265,18.3,20.1,1.2,0,7,208,0.2
Dal (cooked),Legumes,116,9,0.4,20,7.9,2,23,1.5
Roti (wheat),Grains,297,9,1.5,63,10,2,30,3.6
`;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-inndb-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  dbMod = await import("@/lib/db/client");
  ({ importInndb, previewInndb, DEFAULT_INNDB_MAPPING } = await import("@/lib/importer/inndb"));
  ({ listCapturedFoods } = await import("@/lib/db/foods"));
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  dbMod.db.exec("DELETE FROM captured_food_portions; DELETE FROM captured_food_nutrients; DELETE FROM captured_foods;");
});

describe("INDB importer", () => {
  it("imports rows and skips duplicates", () => {
    const csv = SAMPLE_INNDB_CSV;
    const r1 = importInndb(csv, DEFAULT_INNDB_MAPPING);
    expect(r1.imported).toBe(3);
    expect(r1.skipped).toBe(0);
    // re-import skips
    const r2 = importInndb(csv, DEFAULT_INNDB_MAPPING);
    expect(r2.imported).toBe(0);
    expect(r2.skipped).toBe(3);
  });

  it("previews every row without writing and names unknown-data cells", () => {
    const csv = `Food name,Energy (kcal),Protein (g)\nPaneer,265,18.3\nBroken,not-a-number,NA\n,\n`;
    const before = listCapturedFoods().length;
    const preview = previewInndb(csv, DEFAULT_INNDB_MAPPING);

    expect(listCapturedFoods()).toHaveLength(before);
    expect(preview.rows).toHaveLength(3);
    expect(preview.createCount).toBe(2);
    expect(preview.errorCount).toBe(1);
    expect(preview.rows[1].warnings.join(" ")).toMatch(/not a nutrient amount/i);
    expect(preview.rows[1].warnings.join(" ")).toMatch(/stays unknown/i);
    expect(preview.rows[2].status).toBe("error");
    expect(preview.rows[2].message).toMatch(/no food name/i);
  });

  it("marks duplicates before anything is saved", () => {
    importInndb(SAMPLE_INNDB_CSV, DEFAULT_INNDB_MAPPING);
    const paneer = listCapturedFoods().find((food) => food.name === "Paneer (homemade)");
    if (!paneer) throw new Error("expected the first import to save Paneer");
    const preview = previewInndb(SAMPLE_INNDB_CSV, DEFAULT_INNDB_MAPPING);
    expect(preview.skipCount).toBe(3);
    expect(preview.rows[0].duplicateOf).toBe(paneer.id);
  });

  it("imports only the rows the user checked in review", () => {
    const r = importInndb(SAMPLE_INNDB_CSV, DEFAULT_INNDB_MAPPING, { includeRows: [3] });
    expect(r.imported).toBe(1);
    expect(listCapturedFoods().map((food) => food.name)).toEqual(["Dal (cooked)"]);
  });

  it("maps nutrients correctly", () => {
    const csv = SAMPLE_INNDB_CSV;
    importInndb(csv, DEFAULT_INNDB_MAPPING);
    const foods = listCapturedFoods();
    const paneer = foods.find((food) => food.name === "Paneer (homemade)");
    if (!paneer) throw new Error("expected Paneer to be imported");
    expect(paneer.nutrients.ENERC_KCAL.amount).toBe(265);
    expect(paneer.nutrients.PROCNT.amount).toBe(18.3);
  });

  it("records INDB provenance and keeps the source row code", () => {
    const csv = `Food name,Food code,Energy (kcal)\nPoha,INDB-001,130\n`;
    expect(importInndb(csv, DEFAULT_INNDB_MAPPING).imported).toBe(1);

    const poha = listCapturedFoods().find((food) => food.name === "Poha")!;
    expect(poha).toMatchObject({
      source: "indb",
      sourceKind: "indb",
      sourceCode: "INDB-001",
    });
    expect(poha.nutrients.ENERC_KCAL.sourceFoodCode).toBe("INDB-001");
    expect(foodOrigin(poha)).toBe("indb");
    expect(foodProvenance(poha.source, poha.sourceKind).short).toBe("INDB · measured");
  });

  it("recognises the same INDB row by code when its name changes", () => {
    const first = `Food name,Food code,Energy (kcal)\nPoha,INDB-001,130\n`;
    expect(importInndb(first, DEFAULT_INNDB_MAPPING).imported).toBe(1);
    const existing = listCapturedFoods().find((food) => food.sourceCode === "INDB-001")!;

    const renamed = `Food name,Food code,Energy (kcal)\nFlattened rice,INDB-001,130\n`;
    const preview = previewInndb(renamed, DEFAULT_INNDB_MAPPING);
    expect(preview.rows[0]).toMatchObject({
      status: "skip",
      duplicateOf: existing.id,
    });
    expect(preview.rows[0].message).toMatch(/source record/i);

    expect(importInndb(renamed, DEFAULT_INNDB_MAPPING).skipped).toBe(1);
    expect(listCapturedFoods().filter((food) => food.sourceCode === "INDB-001")).toHaveLength(1);
  });
});
