/**
 * Plain-language explanations for operation-level nutrient changes (D-043,
 * D-057). This is *not* food-value provenance: it explains why a cooking
 * step changed a nutrient, not where a nutrient number came from.
 *
 * The model proposes the wording, but the cook is the author of the recipe.
 * Every explanation therefore keeps the original AI wording (`ai`) beside
 * the currently displayed wording (`text`) and a `source` marker, so a cook
 * edit is honest about who wrote it and can be reset to the AI text.
 *
 * All records are plain JSON so they survive a recipe version snapshot and
 * an archive export without a format bump. Older snapshots simply have no
 * such fields.
 */

import { NUTRIENT_CODES, type NutrientCode } from "./types";

/** Matches the AI parser's per-factor reason cap. */
export const MAX_FACTOR_EXPLANATION_LENGTH = 500;
/** Matches the AI parser's step-level notes cap. */
export const MAX_ESTIMATE_EXPLANATION_LENGTH = 2_000;

export type ExplanationSource = "ai" | "cook";
export type ExplanationConfidence = "low" | "medium" | "high";

export interface ExplanationRecord {
  /** Original wording returned by the model. Kept so an edit can be undone. */
  ai: string;
  /** Wording currently shown to the user — the AI's or the cook's own. */
  text: string;
  /** Who wrote `text`. */
  source: ExplanationSource;
  /** Model confidence in the underlying estimate, when available. */
  confidence?: ExplanationConfidence;
}

export type FactorExplanations = Partial<Record<NutrientCode, ExplanationRecord>>;

const CODES = new Set<string>(NUTRIENT_CODES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Rebuild one explanation from untrusted input. Missing text falls back to
 * the AI wording; a cook edit with no AI original simply has `ai: ""` (and
 * therefore no "reset" affordance).
 */
export function cleanExplanation(value: unknown, max: number): ExplanationRecord | undefined {
  if (!isRecord(value)) return undefined;
  const ai = typeof value.ai === "string" ? value.ai.trim().slice(0, max) : "";
  const text = typeof value.text === "string" ? value.text.trim().slice(0, max) : ai;
  if (!ai && !text) return undefined;
  const source: ExplanationSource = value.source === "cook" && text ? "cook" : "ai";
  const confidence =
    value.confidence === "low" || value.confidence === "medium" || value.confidence === "high"
      ? value.confidence
      : undefined;
  return { ai, text: text || ai, source, ...(confidence ? { confidence } : {}) };
}

/** Unknown nutrient codes and malformed records are dropped, never stored. */
export function cleanFactorExplanations(value: unknown): FactorExplanations {
  const out: FactorExplanations = {};
  if (!isRecord(value)) return out;
  for (const [code, record] of Object.entries(value)) {
    if (!CODES.has(code)) continue;
    const clean = cleanExplanation(record, MAX_FACTOR_EXPLANATION_LENGTH);
    if (clean) out[code as NutrientCode] = clean;
  }
  return out;
}

/**
 * The step-level summary has a larger cap than a single nutrient reason. The
 * estimator returns its summary as a plain string, so accept both that and a
 * full record (for a sanitised snapshot or fragment).
 */
export function cleanStepExplanation(value: unknown): ExplanationRecord | undefined {
  if (typeof value === "string") {
    return cleanExplanation(
      { ai: value, text: value, source: "ai" },
      MAX_ESTIMATE_EXPLANATION_LENGTH,
    );
  }
  return cleanExplanation(value, MAX_ESTIMATE_EXPLANATION_LENGTH);
}
