/**
 * Turn an AI recipe plan into a reviewable set of ingredient decisions.
 *
 * Resolution used to pick one USDA record behind the user's back and run
 * again at save time. This module is the single source of preview choices:
 * it never writes, it only compares against the user's own saved foods, and
 * it returns an explicit selection that the save path consumes without
 * re-resolving. USDA search is strictly opt-in from the review row.
 */

import { foodToInput, provisionalFoodInput, type CapturedFoodInput } from "@/lib/captured-food";
import { MAX_USDA_RECEIPT_CHARS } from "@/lib/food-sources/usda-receipt";
import {
  LOCAL_MATCH_THRESHOLD,
  matchLocalFood,
  planFoodAliases,
  planUniqueFoodNames,
  sameFoodName,
  scoreName,
  type PlanFoodResolution,
} from "@/lib/ai/food-resolve";
import { usdaCandidate, type UsdaCandidate, type UsdaFood } from "@/lib/food-sources/usda";
import { validateProposedNutrients, type ProposedNutrient } from "@/lib/ai/estimate-food";
import type { Food, NutrientCode } from "@/lib/nutrition/types";

const USDA_THRESHOLD = 0.5;
const MAX_OPTIONS_PER_NAME = 5;
const MAX_LOCAL_OPTIONS = 8;
const MAX_CANDIDATES = 60;
const MAX_SAVED_FOOD_PICKER = 200;

export interface LocalFoodOption {
  kind: "local";
  foodId: string;
  label: string;
  score: number;
  via: "name" | "alias";
  proposal: CapturedFoodInput;
}

export interface UsdaFoodOption {
  kind: "usda";
  candidate: UsdaCandidate;
  score: number;
  proposal: CapturedFoodInput;
  /** Signed, server-authored detail for this record when it was fetched. */
  receipt?: string;
}

export interface PlanFoodProposalView {
  origin: "plan-ai";
  values: ProposedNutrient[];
  notes?: string;
  model: string;
  groupId: string;
}

export interface CustomFoodOption {
  kind: "custom";
  label: string;
  proposal: CapturedFoodInput;
  /** Present only for the row the single planning call suggested. */
  proposalView?: PlanFoodProposalView;
  /** Keeps AI provenance when a person re-selects this row's radio button. */
  aiOrigin?: AiSelectionOrigin;
}

export type PlanFoodOption = LocalFoodOption | UsdaFoodOption | CustomFoodOption;

export interface AiSelectionOrigin {
  origin: "plan-ai" | "retry-ai";
  groupId: string;
  model: string;
  note?: string;
}

export type PlanFoodSelection =
  | { kind: "local"; key: string; foodId: string; proposal: CapturedFoodInput }
  | { kind: "usda"; key: string; fdcId: number; proposal: CapturedFoodInput; receipt?: string }
  | { kind: "custom"; key: string; proposal: CapturedFoodInput; aiOrigin?: AiSelectionOrigin };

export interface PlanFoodReview {
  /** Lowercased planned name; the stable key between client and server. */
  key: string;
  /** The name as the model wrote it. */
  name: string;
  /** Regional / alternate names the model supplied for matching. */
  aliases?: string[];
  /** Total grams requested across every step. */
  grams: number;
  options: PlanFoodOption[];
  selected: PlanFoodSelection;
  /** Exact saved-food matches bypass review; they are reported separately. */
  exactLocal: boolean;
  /** Present only when the planning call proposed this exact row. */
  proposal?: PlanFoodProposalView;
  /** Explicit so the UI never has to guess where a prefilled value came from. */
  proposalOrigin: "plan-ai" | "none";
}

export interface PlanFoodOptionsResult {
  reviews: PlanFoodReview[];
  /** Backwards-compatible summary used by copy that does not need options. */
  resolutions: PlanFoodResolution[];
  /** A bounded library list so every row has a saved-food choice, even with no fuzzy hit. */
  savedFoods: Food[];
}

export interface RankedUsdaHit {
  candidate: UsdaCandidate;
  food: UsdaFood;
  score: number;
}

interface PlanLike {
  steps: Array<{ inputs: Array<{ foodName: string; grams?: number; aliases?: string[] }> }>;
  foodProposals?: Array<{
    key?: string;
    name?: string;
    foodName?: string;
    values?: ProposedNutrient[];
    notes?: string;
  }>;
  proposalModel?: string;
  activityGroupId?: string;
}

function normalizedName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The one exact-local rule shared by preview and save. A plan may give a
 * regional alias for an English saved food ("haldi" for "turmeric"); that is
 * still an exact reuse, so it never reaches review or the USDA network.
 */
export function exactLocalFood(name: string, foods: Food[], aliases: string[] = []): Food | null {
  const names = [name, ...aliases]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
  for (const candidate of names) {
    const byName = foods.find((food) => sameFoodName(candidate, food.name));
    if (byName) return byName;
    const byAlias = foods.find((food) =>
      (food.aliases ?? []).some((alias) => sameFoodName(candidate, alias)),
    );
    if (byAlias) return byAlias;
  }
  return null;
}

function dataTypeRank(dataType?: string): number {
  if (!dataType) return 3;
  if (dataType === "Foundation" || dataType === "SR Legacy") return 0;
  if (dataType === "Survey (FNDDS)") return 1;
  if (dataType === "Branded") return 2;
  return 3;
}

/**
 * Rank USDA hits for a planned name.
 *
 * Exact descriptions and reference data types win over branded look-alikes;
 * for one-token names like "water" that is the difference between plain water
 * and a sweetened branded drink. Nothing is discarded below the threshold —
 * callers cap the returned list, but do not hide alternatives from review.
 */
export function rankUsdaCandidates(
  query: string,
  foods: UsdaFood[],
  limit = MAX_OPTIONS_PER_NAME,
): RankedUsdaHit[] {
  const target = normalizedName(query);
  return foods
    .map((food) => {
      const score = scoreName(query, food.name);
      return {
        candidate: usdaCandidate(food),
        food,
        score,
        exact: normalizedName(food.name) === target,
        typeRank: dataTypeRank(food.dataType),
      };
    })
    .filter((hit) => hit.score >= USDA_THRESHOLD && hit.candidate.fdcId > 0)
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        a.typeRank - b.typeRank ||
        b.score - a.score ||
        a.candidate.fdcId - b.candidate.fdcId,
    )
    .slice(0, Math.max(1, Math.min(limit, MAX_CANDIDATES)))
    .map(({ candidate, food, score }) => ({ candidate, food, score }));
}

function scoreFood(query: string, food: Food): { score: number; via: "name" | "alias"; matched: string } {
  let best: { score: number; via: "name" | "alias"; matched: string } = {
    score: scoreName(query, food.name),
    via: "name",
    matched: food.name,
  };
  for (const alias of food.aliases ?? []) {
    const score = scoreName(query, alias);
    if (score > best.score) best = { score, via: "alias" as const, matched: alias };
  }
  return best;
}

function localOptions(query: string, aliases: string[], foods: Food[]): LocalFoodOption[] {
  const byId = new Map<string, LocalFoodOption>();
  const consider = (food: Food, score: number, via: "name" | "alias", matched: string) => {
    // Every option here is a suggestion; a half-token overlap (turmeric →
    // "yeast protein") is noise, not a candidate.
    if (!food?.id || score < LOCAL_MATCH_THRESHOLD || byId.has(food.id)) return;
    byId.set(food.id, {
      kind: "local",
      foodId: food.id,
      label: via === "alias" ? `${food.name} (alias "${matched}")` : food.name,
      score,
      via,
      proposal: foodToInput(food),
    });
  };

  const best = matchLocalFood(query, foods, aliases);
  if (best) consider(best.food, best.score, best.via, best.matched);
  for (const food of foods) {
    let scored = scoreFood(query, food);
    for (const alias of aliases) {
      const candidate = scoreFood(alias, food);
      if (candidate.score > scored.score) scored = candidate;
    }
    consider(food, scored.score, scored.via, scored.matched);
  }
  return [...byId.values()]
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
    .slice(0, MAX_LOCAL_OPTIONS);
}

function totalGrams(plan: PlanLike): Map<string, number> {
  const grams = new Map<string, number>();
  for (const step of plan.steps) {
    for (const input of step.inputs) {
      const name = String(input.foodName ?? "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      grams.set(key, (grams.get(key) ?? 0) + (Number.isFinite(input.grams) ? Number(input.grams) : 0));
    }
  }
  return grams;
}

function selectionSummary(
  name: string,
  selection: PlanFoodSelection,
  options: PlanFoodOption[],
): PlanFoodResolution {
  if (selection.kind === "local") {
    const option = options.find((o) => o.kind === "local" && o.foodId === selection.foodId);
    const local = option?.kind === "local" ? option : null;
    return {
      name,
      status: "reused",
      foodId: selection.foodId,
      matchedName: local?.label ?? selection.proposal.name,
      score: local?.score ?? null,
    };
  }
  if (selection.kind === "usda") {
    const option = options.find((o) => o.kind === "usda" && o.candidate.fdcId === selection.fdcId);
    const usda = option?.kind === "usda" ? option : null;
    return {
      name,
      status: "usda-import",
      foodId: null,
      matchedName: selection.proposal.name,
      score: usda?.score ?? null,
      fdcId: selection.fdcId,
    };
  }
  return {
    name,
    status: "provisional",
    foodId: null,
    matchedName: null,
    score: null,
  };
}

function exactSelection(name: string, food: Food): PlanFoodSelection {
  const proposal = foodToInput(food);
  return { kind: "local", key: name.toLowerCase(), foodId: food.id, proposal };
}

/**
 * Turn a bounded proposal view into the same draft shape the manual editor
 * uses. Every supplied number stays `estimated`, with its reason and
 * confidence kept beside it; nothing here writes a food or recipe.
 */
export function proposedCapturedInput(
  view: PlanFoodProposalView,
  name: string,
  aliases: string[] = [],
): CapturedFoodInput {
  const nutrients: Partial<Record<NutrientCode, number>> = {};
  const estimatedNotes: Partial<Record<NutrientCode, string>> = {};
  for (const value of view.values) {
    nutrients[value.code] = value.amountPer100g;
    estimatedNotes[value.code] = `[${value.confidence}] ${value.reason}`.trim().slice(0, 300);
  }
  return {
    name,
    ...(aliases.length > 0 ? { aliases } : {}),
    kind: "provisional",
    state: "raw",
    source: "ai-generated",
    nutrients,
    estimated: view.values.map((value) => value.code),
    estimatedNotes,
  };
}

/**
 * Preview-only: gather options for every ingredient that is not an exact
 * saved-food match. No food is created here — the client reviews the result
 * and sends back one explicit selection per ingredient.
 */
export function collectPlanFoodOptions(plan: PlanLike, foods: Food[]): PlanFoodOptionsResult {
  const grams = totalGrams(plan);
  const names = planUniqueFoodNames(plan);
  const aliasesByKey = planFoodAliases(plan);
  const proposals = new Map<string, PlanFoodProposalView>();
  for (const raw of plan.foodProposals ?? []) {
    const values = validateProposedNutrients(raw?.values, { requireReason: true });
    if (values.length === 0) continue;
    const key = String(raw?.key ?? raw?.foodName ?? "").trim().toLowerCase();
    if (!key || proposals.has(key)) continue;
    proposals.set(key, {
      origin: "plan-ai",
      values,
      ...(typeof raw?.notes === "string" && raw.notes.trim()
        ? { notes: raw.notes.trim().slice(0, 500) }
        : {}),
      model: String(plan.proposalModel ?? "unknown").slice(0, 120),
      groupId: String(plan.activityGroupId ?? "").slice(0, 200),
    });
  }
  const reviews: PlanFoodReview[] = [];
  const resolutions: PlanFoodResolution[] = [];

  for (const name of names) {
    const key = name.toLowerCase();
    const aliases = aliasesByKey.get(key) ?? [];

    const exact = exactLocalFood(name, foods, aliases);
    if (exact) {
      const selection = exactSelection(name, exact);
      resolutions.push(selectionSummary(name, selection, []));
      continue;
    }

    const locals = localOptions(name, aliases, foods);
    const proposal = proposals.get(key);
    // No USDA is fetched on the planning path. Search is a user action in
    // the review row; the only automatic comparison here is local data.
    const proposalOption: CustomFoodOption | null = proposal
      ? {
          kind: "custom",
          label: `AI proposal from the plan — every value marked estimated (${proposal.values.length})`,
          proposal: proposedCapturedInput(proposal, name, aliases),
          proposalView: proposal,
          aiOrigin: { origin: "plan-ai", groupId: proposal.groupId, model: proposal.model },
        }
      : null;
    const options: PlanFoodOption[] = [
      ...locals,
      ...(proposalOption ? [proposalOption] : []),
      {
        kind: "custom",
        label: "New Food — all nutrients unknown",
        proposal: provisionalFoodInput(name),
      },
    ];

    // A single planning call can propose this row. That prefilled value is the
    // suggested choice, but it is still only a suggestion: the save action
    // requires the explicit `reviewed[]` array the UI sends back.
    const preferred = proposalOption ?? locals.find((option) => option.score >= 0.85) ?? locals[0] ?? options[options.length - 1];
    let selected: PlanFoodSelection;
    if (proposalOption && proposal) {
      selected = {
        kind: "custom",
        key,
        proposal: proposalOption.proposal,
        aiOrigin: proposalOption.aiOrigin,
      };
    } else if (preferred.kind === "local") {
      selected = { kind: "local", key, foodId: preferred.foodId, proposal: preferred.proposal };
    } else {
      selected = { kind: "custom", key, proposal: preferred.proposal };
    }

    reviews.push({
      key,
      name,
      ...(aliases.length > 0 ? { aliases } : {}),
      grams: Math.round((grams.get(key) ?? 0) * 100) / 100,
      options,
      selected,
      exactLocal: false,
      ...(proposal ? { proposal } : {}),
      proposalOrigin: proposal ? "plan-ai" : "none",
    });
    resolutions.push(selectionSummary(name, selected, options));
  }

  return {
    reviews,
    resolutions,
    savedFoods: [...foods]
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_SAVED_FOOD_PICKER),
  };
}

/**
 * The save path accepts only bounded, well-shaped choices. Values are still
 * re-validated by `prepareCapturedFood`; this guard stops huge or malformed
 * arrays before they reach the write path.
 */
export function normalizeSelections(input: unknown): PlanFoodSelection[] | null {
  if (!Array.isArray(input) || input.length > MAX_CANDIDATES) return null;
  const seen = new Set<string>();
  const out: PlanFoodSelection[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const key = typeof item.key === "string" ? item.key.trim().toLowerCase() : "";
    if (!key || key.length > 200 || seen.has(key)) return null;
    seen.add(key);
    const proposal = item.proposal;
    if (!proposal || typeof proposal !== "object") return null;
    if (item.kind === "local") {
      if (typeof item.foodId !== "string" || !item.foodId) return null;
      out.push({ kind: "local", key, foodId: item.foodId, proposal: proposal as CapturedFoodInput });
    } else if (item.kind === "usda") {
      const fdcId = Number(item.fdcId);
      if (!Number.isInteger(fdcId) || fdcId <= 0 || fdcId > 2_147_483_647) return null;
      const receipt =
        typeof item.receipt === "string" && item.receipt.length <= MAX_USDA_RECEIPT_CHARS
          ? item.receipt
          : undefined;
      if (item.receipt != null && !receipt) return null;
      out.push({
        kind: "usda",
        key,
        fdcId,
        proposal: proposal as CapturedFoodInput,
        ...(receipt ? { receipt } : {}),
      });
    } else if (item.kind === "custom") {
      const rawOrigin = item.aiOrigin;
      const aiOrigin: AiSelectionOrigin | undefined =
        rawOrigin && typeof rawOrigin === "object" && !Array.isArray(rawOrigin)
          ? (() => {
              const origin = rawOrigin as Record<string, unknown>;
              const kind = origin.origin === "plan-ai" || origin.origin === "retry-ai" ? origin.origin : null;
              if (!kind) return undefined;
              const groupId = typeof origin.groupId === "string" ? origin.groupId.slice(0, 200) : "";
              const model = typeof origin.model === "string" ? origin.model.slice(0, 120) : "";
              if (!groupId || !model) return undefined;
              const note = typeof origin.note === "string" ? origin.note.trim().slice(0, 1000) : "";
              return { origin: kind, groupId, model, ...(note ? { note } : {}) };
            })()
          : undefined;
      out.push({
        kind: "custom",
        key,
        proposal: proposal as CapturedFoodInput,
        ...(aiOrigin ? { aiOrigin } : {}),
      });
    } else {
      return null;
    }
  }
  return out;
}
