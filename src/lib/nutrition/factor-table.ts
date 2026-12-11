/**
 * Retention-factor table, shared by server and client. No database imports
 * so the canvas can rebuild the lookup in the browser.
 */

import { type NutrientCode } from "./types";
import type { FactorTable } from "./graph";
import { isNutrientCode, MAX_FACTOR } from "./graph-validate";

export interface FactorRow {
  operation: string;
  qualifier: string | null;
  nutrient: string;
  factor: number;
  source: string;
}

const MAX_OPERATION = 60;
const MAX_SOURCE = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * The one row → `FactorTable` adapter.
 *
 * DB rows, seed fixtures and client rows all arrive as untrusted data here.
 * A bad nutrient key is harmless only because the engine walks its own code
 * list; a `NaN` or negative factor would be persisted as a plausible total.
 * Validate once, with a reason that names the row, instead of casting at each
 * boundary.
 */
export function tableFromRows(rows: readonly FactorRow[]): FactorTable {
  const lookup = new Map<
    string,
    Map<string | null, Map<NutrientCode, { factor: number; source: string }>>
  >();

  for (const [index, raw] of rows.entries()) {
    const nutrient = isRecord(raw) && typeof raw.nutrient === "string" ? raw.nutrient : "?";
    const label = `Retention factor row ${index + 1} (${nutrient})`;

    if (!isRecord(raw)) throw new Error(`${label} is not valid.`);
    if (typeof raw.operation !== "string" || !raw.operation.trim() || raw.operation.length > MAX_OPERATION) {
      throw new Error(`${label} has an invalid operation.`);
    }
    if (raw.qualifier != null && typeof raw.qualifier !== "string") {
      throw new Error(`${label} has an invalid qualifier.`);
    }
    if (typeof raw.nutrient !== "string" || !isNutrientCode(raw.nutrient)) {
      throw new Error(`${label} names an unknown nutrient.`);
    }
    if (
      typeof raw.factor !== "number" ||
      !Number.isFinite(raw.factor) ||
      raw.factor < 0 ||
      raw.factor > MAX_FACTOR
    ) {
      throw new Error(`${label} has an out-of-range factor.`);
    }
    if (typeof raw.source !== "string" || !raw.source.trim() || raw.source.length > MAX_SOURCE) {
      throw new Error(`${label} has no readable source.`);
    }

    const operation = raw.operation;
    const qualifier = raw.qualifier ?? null;
    let byQualifier = lookup.get(operation);
    if (!byQualifier) lookup.set(operation, (byQualifier = new Map()));
    let byNutrient = byQualifier.get(qualifier);
    if (!byNutrient) byQualifier.set(qualifier, (byNutrient = new Map()));
    byNutrient.set(raw.nutrient, { factor: raw.factor, source: raw.source });
  }

  return { lookup };
}
