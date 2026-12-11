/**
 * AI estimation of nutrient values for a single food (D-043 companion).
 *
 * The model proposes per-100 g amounts for nutrients the app does not know,
 * each tagged with a reason and a confidence. The engine disposes:
 *  - only nutrients that are currently `unknown` ever receive a value;
 *  - physically absurd amounts are dropped;
 *  - every fill lands as `estimated`, never `known`, and carries the model
 *    id in `method` so the UI can show provenance and the user can override.
 */

import { randomUUID } from "@/lib/random";
import { complete, getAiConfig } from "./client";
import { asData, withMaster, DATA_PREAMBLE, PROMPT_LIMITS } from "./prompt";
import { NUTRIENTS, NUTRIENT_CODES, type NutrientCode } from "@/lib/nutrition/types";
import type { AiCallContextDetail, AiCallPurpose, AiCallTarget, ImagePart } from "./types";
import type { Food } from "@/lib/nutrition/types";
import { getMasterPrompt } from "@/lib/db/settings";

export type ProposalConfidence = "low" | "medium" | "high";

/** One per-100 g suggestion, always shown to the person before it is saved. */
export interface ProposedNutrient {
  code: NutrientCode;
  amountPer100g: number;
  confidence: ProposalConfidence;
  reason: string;
}

/**
 * What the retry tells the model about an earlier attempt. `origin: "none"`
 * is an explicit statement, not an empty value: no previous AI context exists
 * for a saved-food or blank-New-Food row.
 */
export interface PriorProposalContext {
  origin: "plan-ai" | "retry-ai" | "none";
  values: ProposedNutrient[];
  notes?: string;
  note?: string;
  imageCount?: number;
}

export interface NutrientFill {
  code: NutrientCode;
  amount: number;
  confidence: ProposalConfidence;
  reason: string;
}

const MAX_NUTRIENT_REASON = 300;
const MAX_PROPOSAL_NOTES = 500;

/**
 * The single sanity boundary for model-supplied nutrient amounts.
 *
 * The plan, the per-row retry and the existing estimator all pass through
 * here, so "energy cannot exceed pure fat" cannot drift between call sites.
 * Invalid rows are dropped; a missing confidence falls back to `low` rather
 * than pretending a claim was made with high certainty.
 */
export function validateProposedNutrients(
  raw: unknown,
  opts: { requireReason?: boolean } = {},
): ProposedNutrient[] {
  if (!Array.isArray(raw)) return [];
  const out: ProposedNutrient[] = [];
  const seen = new Set<NutrientCode>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const codeValue = record.nutrient ?? record.code;
    if (typeof codeValue !== "string" || !NUTRIENT_CODES.includes(codeValue as NutrientCode)) continue;
    const code = codeValue as NutrientCode;
    if (seen.has(code)) continue;
    const amount = Number(record.amountPer100g ?? record.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    if (code === "ENERC_KCAL" ? amount > 900 : NUTRIENTS[code].unit !== "kcal" && amount > 1000) {
      continue;
    }
    const reason = typeof record.reason === "string" ? record.reason.trim().slice(0, MAX_NUTRIENT_REASON) : "";
    if (opts.requireReason && !reason) continue;
    const confidence: ProposalConfidence = ["low", "medium", "high"].includes(String(record.confidence))
      ? (record.confidence as ProposalConfidence)
      : "low";
    seen.add(code);
    out.push({ code, amountPer100g: amount, confidence, reason });
  }
  return out;
}

export interface FoodEstimate {
  fills: NutrientFill[];
  notes: string;
  /** "<provider>:<model>" from the ai_calls-adjacent config, for provenance. */
  model: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    values: {
      type: "array",
      items: {
        type: "object",
        properties: {
          nutrient: { type: "string", enum: [...NUTRIENT_CODES] },
          amountPer100g: { type: "number" },
          reason: { type: "string" },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
        },
        required: ["nutrient", "amountPer100g", "reason", "confidence"],
      },
    },
    notes: { type: "string" },
  },
  required: ["values", "notes"],
} as const;

const SYSTEM = `You are a food scientist estimating per-100 g nutrient values for a food.
Rules:
- Return ONLY the JSON object, no prose.
- Only report values you have a real-world basis for (IFCT, USDA, branded-label-ish reasoning, typical composition). OMIT anything you cannot justify. An empty values array is a perfectly good answer.
- amountPer100g means per 100 g edible portion, matching the food's basis.
- Sanity bounds: energy ≤ 900 kcal/100 g; everything else ≤ 1,000 mg-ish per 100 g unless the unit is kcal. Never a negative number.
- Never report a nutrient that is already known for this food (it will be listed under "already known").
- Prefer regional/cuisine-specific knowledge where it differs from global tables. Reasons should say where the estimate comes from (e.g. "IFCT-ish typical for moong dal, cooked").
- Be honest about low confidence; "low" costs nothing.`;

export type CompleteFn = typeof complete;

export interface EstimateOptions {
  completeFn?: CompleteFn;
  masterPrompt?: string | null;
  /** Why this estimation left the app; recorded in the durable call ledger. */
  purpose?: AiCallPurpose;
  target?: AiCallTarget;
  recipeId?: string;
  /** Caller-supplied ledger group so an estimate joins its parent scope. */
  groupId?: string;
  /**
   * Restrict the fill to these nutrients. Known/estimated nutrients are
   * never filled regardless; an empty set fills nothing.
   */
  codes?: ReadonlySet<NutrientCode> | null;
  /** Earlier AI proposal and the person's correction, both framed as data. */
  prior?: PriorProposalContext | null;
  /** Optional photo for an explicit retry; absent keeps the call text-only. */
  images?: ImagePart[];
  /** Bounded provenance written to the ledger row for this call. */
  context?: AiCallContextDetail;
}

/** Codes whose value is missing (status !== "known", amount null). */
export function missingNutrients(food: Food): NutrientCode[] {
  return NUTRIENT_CODES.filter((code) => {
    const entry = food.nutrients[code];
    return entry == null || entry.amount == null;
  });
}

/**
 * Intersection helper: which of `wanted` are currently missing for this
 * food. The client picks nutrients it *thinks* are missing; the server
 * re-checks against fresh state so concurrent edits don't get re-estimated.
 */
export function selectedMissing(
  food: Food,
  wanted?: ReadonlySet<NutrientCode> | null,
): NutrientCode[] {
  const missing = missingNutrients(food);
  return wanted ? missing.filter((code) => wanted.has(code)) : missing;
}

/**
 * Drop anything that is not a tracked nutrient code. Empty array means the
 * caller sent a selection with nothing usable in it — callers treat that as
 * a no-op rather than a full fill.
 */
export function sanitizeNutrientCodes(input: unknown): NutrientCode[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set(NUTRIENT_CODES);
  const seen = new Set<NutrientCode>();
  for (const item of input) {
    if (typeof item === "string" && valid.has(item as NutrientCode)) {
      seen.add(item as NutrientCode);
    }
  }
  return [...seen];
}

export async function estimateNutrients(
  food: Food,
  opts: EstimateOptions = {},
): Promise<FoodEstimate> {
  const completeFn = opts.completeFn ?? complete;
  const masterPrompt = opts.masterPrompt ?? getMasterPrompt();

  // The client picks; the server re-checks against fresh state.
  const missing = selectedMissing(food, opts.codes);
  if (missing.length === 0) {
    const cfg = getAiConfig();
    return { fills: [], notes: "", model: `${cfg.provider}:${cfg.model}` };
  }
  const already = NUTRIENT_CODES.filter((code) => !missing.includes(code));
  const knownLines = already
    .map((code) => {
      const v = food.nutrients[code];
      return `${code}: ${v.amount} (${v.status})`;
    })
    .filter((line) => !line.endsWith(": null (unknown)"))
    .join("\n");

  // Food names and aliases come from the user, from USDA, from Open Food
  // Facts and from earlier model output — all untrusted in a prompt. They
  // are tagged as data rather than interpolated raw.
  const identity = [
    `Food: ${food.name}`,
    food.aliases.length ? `Also known as: ${food.aliases.join(", ")}` : null,
    `Category: ${food.category} · state: ${food.state} · kind: ${food.kind} · basis: ${food.basis ?? "per_100g"}`,
    food.densityGPerMl ? `Density: ${food.densityGPerMl} g/ml` : null,
    food.servingSizeG ? `Serving size: ${food.servingSizeG} g` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const priorSection = opts.prior
    ? [
        "",
        opts.prior.origin !== "none" && opts.prior.values.length > 0
          ? asData(
              "earlier-ai-proposal",
              JSON.stringify({
                values: opts.prior.values,
                ...(opts.prior.notes ? { notes: opts.prior.notes } : {}),
              }),
              3000,
            )
          : asData(
              "prior-context",
              "No prior AI context — this row came from a saved food or a blank New Food, not from the plan call.",
              300,
            ),
        ...(opts.prior.note
          ? [asData("correction-note", `Revise the proposal using this request: ${opts.prior.note}`, 1200)]
          : []),
      ]
    : [];

  const userPrompt = [
    DATA_PREAMBLE,
    asData("food", identity, PROMPT_LIMITS.name * 6),
    "",
    "Missing nutrients to estimate (per 100 g):",
    ...missing.map((code) => `- ${NUTRIENTS[code].label} [${code}] (unit: ${NUTRIENTS[code].unit})`),
    "",
    "Already known (do NOT report these):",
    knownLines || "(nothing)",
    ...priorSection,
    "",
    "Return the JSON object now.",
  ].join("\n");

  const hasImages = Array.isArray(opts.images) && opts.images.length > 0;
  const response = await completeFn({
    capability: hasImages ? "vision" : "text",
    call: {
      purpose: opts.purpose ?? "food-estimate",
      groupId: opts.groupId ?? randomUUID(),
      target: opts.target ?? {
        type: "food",
        id: food.id,
        ...(opts.recipeId ? { recipeId: opts.recipeId } : {}),
      },
      ...(opts.context ? { context: opts.context } : {}),
    },
    // The master prompt lives in the system turn here exactly as it does in
    // recipe planning, extraction and retention estimation.
    system: withMaster(
      hasImages
        ? `${SYSTEM}\n- The attached photo is context from the person, not an authoritative nutrition label.`
        : SYSTEM,
      masterPrompt,
    ),
    prompt: userPrompt,
    ...(hasImages ? { images: opts.images } : {}),
    jsonSchema: SCHEMA as unknown as Record<string, unknown>,
    temperature: 0,
    maxTokens: 2048,
  });

  const raw = response.text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: { values: Array<{ nutrient: string; amountPer100g: number; reason: string; confidence: string }>; notes?: string };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The model did not return usable JSON.");
  }
  if (!Array.isArray(parsed?.values)) {
    throw new Error("The model returned no values array.");
  }

  const missingSet = new Set(missing);
  const fills: NutrientFill[] = [];
  const cfg = getAiConfig();
  const model = `${cfg.provider}:${cfg.model}`;
  for (const value of validateProposedNutrients(parsed.values)) {
    if (!missingSet.has(value.code)) continue; // never overwrite known/estimated
    fills.push({
      code: value.code,
      amount: value.amountPer100g,
      confidence: value.confidence,
      reason: value.reason,
    });
  }

  return { fills, notes: String(parsed.notes ?? "").slice(0, MAX_PROPOSAL_NOTES), model };
}

import { listCapturedFoods, fillEstimatedCapturedFood } from "@/lib/db/foods";

/**
 * Estimate every captured food that still has unknown nutrients.
 *
 * One LLM call per food (all missing nutrients bundled into one prompt),
 * never one call per nutrient, and never a value that is already known.
 * Capped so one run cannot drain a free-tier quota in a loop.
 */
export async function fillAllWithAi(opts: {
  completeFn?: CompleteFn;
  masterPrompt?: string | null;
  maxFoods?: number;
  /** Restrict to this set of food ids (e.g. the ingredients of one recipe). */
  foodIds?: string[];
  /** Override the ledger purpose for callers other than after-save fills. */
  purpose?: AiCallPurpose;
  /** The recipe behind an after-save fill, kept with every call row. */
  recipeId?: string;
  /** Restrict to this set of nutrient codes. Empty array fills nothing. */
  nutrientCodes?: NutrientCode[];
} = {}): Promise<{
  foodsEstimated: number;
  nutritionEntries: number;
  skipped: number;
  failed: Array<{ name: string; reason: string }>;
}> {
  if (opts.nutrientCodes && opts.nutrientCodes.length === 0) {
    return { foodsEstimated: 0, nutritionEntries: 0, skipped: 0, failed: [] };
  }
  const wanted = opts.nutrientCodes ? new Set(opts.nutrientCodes) : null;
  const selected = opts.foodIds ? new Set(opts.foodIds) : null;
  const foods = listCapturedFoods();
  const pending = foods.filter(
    (food) =>
      (!selected || selected.has(food.id)) &&
      NUTRIENT_CODES.some(
        (code) => food.nutrients[code]?.amount == null && (!wanted || wanted.has(code)),
      ),
  );
  const cap = opts.maxFoods ?? 50;
  const failed: Array<{ name: string; reason: string }> = [];
  let nutritionEntries = 0;
  let foodsEstimated = 0;
  let skipped = 0;

  const codes = opts.nutrientCodes ? new Set(opts.nutrientCodes) : null;
  for (const food of pending.slice(0, cap)) {
    try {
      const estimate = await estimateNutrients(food, {
        ...opts,
        codes,
        purpose: opts.purpose ?? "nutrition-fill-after-save",
        recipeId: opts.recipeId,
      });
      if (estimate.fills.length === 0) {
        skipped += 1;
        continue;
      }
      const result = fillEstimatedCapturedFood(food.id, estimate.fills.map((fill) => ({
        code: fill.code,
        amount: fill.amount,
        confidence: fill.confidence,
        reason: fill.reason,
        model: estimate.model,
      })));
      if (result.filled > 0) nutritionEntries += result.filled;
      else skipped += 1;
      foodsEstimated += 1;
    } catch (error) {
      failed.push({ name: food.name, reason: error instanceof Error ? error.message : "failed" });
    }
  }

  return { foodsEstimated, nutritionEntries, skipped, failed };
}
