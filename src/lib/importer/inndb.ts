/**
 * INDB (Indian Nutrient Databank) importer.
 *
 * INDB ships as a CSV with one row per food and one column per nutrient.
 * Column names vary between releases, so the mapping is explicit and editable.
 *
 * The importer is split in two: `previewInndb` only reads, `importInndb`
 * writes. Both use the same row parser so the review table cannot disagree
 * with what actually gets saved.
 *
 * The importer never overwrites an existing captured food; it skips rows
 * whose name or source code already exists unless `overwrite` is set.
 */

import { parseCsv } from "@/lib/importer/csv";
import { prepareCapturedFood, type PreparedCapturedFood } from "@/lib/captured-food";
import { listCapturedFoods, saveCapturedFood } from "@/lib/db/foods";
import type { NutrientCode } from "@/lib/nutrition/types";

export interface InndbMapping {
  /** CSV column holding the food name. */
  name: string;
  /** Optional CSV column for aliases (comma-separated). */
  aliases?: string;
  /** Optional CSV column for category. */
  category?: string;
  /** Optional CSV column for a food code / barcode. */
  code?: string;
  /** Map CSV column name -> nutrient code. */
  nutrients: Record<string, NutrientCode>;
  /** Default category when the column is missing. */
  defaultCategory?: string;
  /** Default kind. */
  defaultKind?: "raw" | "branded" | "composite" | "provisional";
}

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: { row: number; name: string; message: string }[];
}

export interface ImportRowPreview {
  /** 1-based line number in the pasted CSV, including the header. */
  row: number;
  name: string;
  code: string | null;
  status: "create" | "skip" | "error";
  message?: string;
  duplicateOf?: string;
  /** Cells that could not become numbers; the nutrient stays unknown. */
  warnings: string[];
}

export interface ImportPreview {
  rows: ImportRowPreview[];
  createCount: number;
  skipCount: number;
  errorCount: number;
}

interface ParsedRow {
  row: number;
  name: string;
  code: string | null;
  prepared: PreparedCapturedFood | null;
  message?: string;
  duplicateOf?: string;
  warnings: string[];
}

/**
 * Parse and validate every row once. Nothing here writes. Duplicate names and
 * source codes are resolved against the shared library *and* earlier rows in
 * the same paste so a preview shows honestly what a second import would do.
 */
function parseRows(
  csvText: string,
  mapping: InndbMapping,
  options: { overwrite?: boolean; includeRows?: readonly number[] } = {},
): ParsedRow[] {
  const { rows } = parseCsv(csvText);
  const byName = new Map<string, string>();
  const bySource = new Map<string, string>();
  const sourceKey = (source: string | undefined, code: string | null): string | null =>
    code ? `${(source ?? "").trim().toLowerCase()}\u0000${code}` : null;
  for (const food of listCapturedFoods()) {
    byName.set(food.name.trim().toLowerCase(), food.id);
    const key = sourceKey(food.source, food.sourceCode ?? null);
    if (key) bySource.set(key, food.id);
  }

  // Hoist the mapping out of the row loop: `Object.entries` per row turned a
  // long mapping into tens of millions of iterations for a full import. A
  // mapping without a `nutrients` map is allowed by the action; treat it as
  // "no nutrient columns" rather than throwing before the first row.
  const nutrientColumns = Object.entries(mapping.nutrients ?? {});
  // `row` is a plain object; a column named `__proto__` would otherwise read
  // the prototype instead of a cell. Only string cells count.
  const cell = (row: Record<string, string>, key: string | undefined): string => {
    if (!key) return "";
    const value = row[key];
    return typeof value === "string" ? value.trim() : "";
  };

  const parsed: ParsedRow[] = [];
  const included = options.includeRows ? new Set(options.includeRows) : null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const line = i + 2;
    if (included && !included.has(line)) continue;
    const name = cell(row, mapping.name);
    if (!name) {
      parsed.push({ row: line, name: "", code: null, prepared: null, message: "No food name in this row.", warnings: [] });
      continue;
    }

    const aliases = mapping.aliases
      ? cell(row, mapping.aliases)
          .split(/[,;]/)
          .map((a) => a.trim())
          .filter(Boolean)
      : [];

    const category = mapping.category
      ? cell(row, mapping.category) || (mapping.defaultCategory ?? "Custom")
      : (mapping.defaultCategory ?? "Custom");

    const code = mapping.code ? cell(row, mapping.code) || undefined : undefined;
    const nutrients: Partial<Record<NutrientCode, number | null>> = {};
    const warnings: string[] = [];
    for (const [column, nutrient] of nutrientColumns) {
      const raw = cell(row, column);
      if (raw === "") continue;
      if (raw.toLowerCase() === "na" || raw.toLowerCase() === "tr") {
        warnings.push(`${column}: "not available" — ${nutrient} stays unknown.`);
        continue;
      }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) {
        warnings.push(`${column}: "${raw}" is not a nutrient amount — ${nutrient} stays unknown.`);
        continue;
      }
      nutrients[nutrient] = value;
    }

    const prepared = prepareCapturedFood({
      name,
      aliases,
      category,
      kind: mapping.defaultKind ?? "raw",
      state: "raw",
      // `indb` is the provenance key the UI, filters and export contract
      // already use. `inndb` is the importer's name, not a source tag.
      source: "indb",
      sourceKind: "indb",
      sourceCode: code,
      nutrients,
    });

    if (!prepared.ok) {
      parsed.push({ row: line, name, code: code ?? null, prepared: null, message: prepared.message, warnings });
      continue;
    }

    const key = name.trim().toLowerCase();
    const source = sourceKey("indb", code ?? null);
    const byNameMatch = byName.get(key);
    const duplicateOf = byNameMatch ?? (source ? bySource.get(source) : undefined);
    if (duplicateOf && !options.overwrite) {
      parsed.push({
        row: line,
        name,
        code: code ?? null,
        prepared: prepared.food,
        message: byNameMatch
          ? "Already in your food library — this row will be skipped."
          : "This source record is already in your food library — this row will be skipped.",
        duplicateOf,
        warnings,
      });
      continue;
    }
    // A first row in this paste makes later identical rows duplicates too.
    byName.set(key, "pending");
    if (source) bySource.set(source, "pending");
    parsed.push({ row: line, name, code: code ?? null, prepared: prepared.food, warnings });
  }
  return parsed;
}

/** Read-only review data. No database writes, no network calls. */
export function previewInndb(
  csvText: string,
  mapping: InndbMapping,
  options: { overwrite?: boolean } = {},
): ImportPreview {
  const rows = parseRows(csvText, mapping, options).map((row) => ({
    row: row.row,
    name: row.name,
    code: row.code,
    status: (row.prepared && !row.message ? "create" : row.duplicateOf ? "skip" : "error") as ImportRowPreview["status"],
    ...(row.message ? { message: row.message } : {}),
    ...(row.duplicateOf ? { duplicateOf: row.duplicateOf } : {}),
    warnings: row.warnings,
  }));
  return {
    rows,
    createCount: rows.filter((row) => row.status === "create").length,
    skipCount: rows.filter((row) => row.status === "skip").length,
    errorCount: rows.filter((row) => row.status === "error").length,
  };
}

export function importInndb(
  csvText: string,
  mapping: InndbMapping,
  options: { overwrite?: boolean; includeRows?: readonly number[] } = {},
): ImportResult {
  const result: ImportResult = { imported: 0, skipped: 0, errors: [] };

  for (const row of parseRows(csvText, mapping, options)) {
    if (!row.prepared || row.message) {
      if (row.duplicateOf) result.skipped++;
      else result.errors.push({ row: row.row, name: row.name, message: row.message ?? "This row could not be imported." });
      continue;
    }
    const saved = saveCapturedFood(row.prepared, { allowDuplicate: options.overwrite });
    if (!saved.ok) {
      if (saved.duplicateOf && !options.overwrite) {
        result.skipped++;
        continue;
      }
      result.errors.push({ row: row.row, name: row.name, message: saved.message });
      continue;
    }
    result.imported++;
  }

  return result;
}

/**
 * A default mapping for a typical INDB export. Column names are best guesses;
 * edit to match the actual file's header.
 */
export const DEFAULT_INNDB_MAPPING: InndbMapping = {
  name: "Food name",
  aliases: "Aliases",
  category: "Food group",
  code: "Food code",
  defaultCategory: "Indian",
  defaultKind: "raw",
  nutrients: {
    "Energy (kcal)": "ENERC_KCAL",
    "Protein (g)": "PROCNT",
    "Fat (g)": "FAT",
    "Carbohydrate (g)": "CHOCDF",
    "Dietary fibre (g)": "FIBTG",
    "Total sugars (g)": "SUGAR",
    "Sodium (mg)": "NA",
    "Potassium (mg)": "K",
    "Calcium (mg)": "CA",
    "Iron (mg)": "FE",
    "Zinc (mg)": "ZN",
    "Magnesium (mg)": "MG",
    "Vitamin A (µg)": "VITA_RAE",
    "Vitamin C (mg)": "VITC",
    "Vitamin D (µg)": "VITD",
    "Vitamin B12 (µg)": "VITB12",
    "Folate (µg)": "FOL",
    "Vitamin B6 (mg)": "VITB6",
  },
};
