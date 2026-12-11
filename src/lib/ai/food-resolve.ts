/**
 * Food resolution for AI-generated recipes.
 *
 * The model plans with dish-ingredient names in whatever form it likes
 * ("boneless chicken thigh"). This module turns those into concrete food
 * records, preferring what already exists in the app over new records:
 *
 *   1. exact normalized name/alias match against the local database
 *      (captured + seed, merged by listFoods())
 *   2. token-coverage fuzzy match against names and aliases
 *   3. USDA FoodData Central search — the best scoring hit is imported
 *      (only when persisting; preview reports it without writing)
 *   4. a provisional empty captured food, clearly marked, when nothing
 *      else has an answer
 *
 * Never silently invent nutrients for something we found or imported;
 * provisional foods start with unknown nutrients like every other
 * provisional (D-034).
 */

import type { Food } from "@/lib/nutrition/types";
import { prepareCapturedFood } from "@/lib/captured-food";
import { saveCapturedFood } from "@/lib/db/foods";
import { usdaToInput, type UsdaFood } from "@/lib/food-sources/usda";

export interface UsdaStubs {
  search: (query: string) => Promise<UsdaFood[]>;
  get: (fdcId: number) => Promise<UsdaFood | null>;
}

/** Aliases are a matching aid, not a second name field. */
export const MAX_PLAN_ALIASES = 5;
/** Matches the captured-food validator, so an alias accepted here always saves. */
export const MAX_ALIAS_LENGTH = 60;
export const MAX_CAPTURED_ALIASES = 12;

/**
 * One bounded alias sanitizer for every plan/capture boundary. The same trim,
 * cap, dedupe and primary-name rejection used to be reimplemented in three
 * files with drifting limits; keep it here so a hint can never become a
 * second food name or an oversized save payload.
 */
export function boundedAliases(
  values: unknown,
  primaryName = "",
  limit = MAX_PLAN_ALIASES,
): string[] {
  if (!Array.isArray(values)) return [];
  const nameKey = String(primaryName ?? "").trim().toLowerCase();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values.slice(0, limit * 2)) {
    if (typeof raw !== "string") continue;
    const alias = raw.trim().slice(0, MAX_ALIAS_LENGTH);
    const key = alias.toLowerCase();
    if (!alias || key === nameKey || seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
    if (out.length >= limit) break;
  }
  return out;
}

export interface LocalMatch {
  food: Food;
  score: number;
  /** Which local string matched — name or an alias. */
  via: "name" | "alias";
  matched: string;
}

export interface PlanFoodResolution {
  /** The name the plan used, trimmed. */
  name: string;
  status: "reused" | "usda-import" | "provisional";
  foodId: string | null;
  /** What it resolved to: matched local name, or USDA description. */
  matchedName: string | null;
  /** 0..1 token coverage for the chosen match (local or USDA). */
  score: number | null;
  /** USDA fdcId when the match came from FoodData Central. */
  fdcId?: number | null;
}

export interface ResolvedPlan {
  /** lowercased planned-name → food id (null only when a create failed). */
  map: Map<string, string | null>;
  resolutions: PlanFoodResolution[];
}

/* ------------------------------------------------------------------ */
/* token scoring                                                      */
/* ------------------------------------------------------------------ */

/**
 * Words that only say how much of a food was used, not which food it is.
 * "2 small onions" is an onion; "basmati rice" and "raw chicken" are NOT the
 * same saved foods as "rice" and "chicken", so variety and doneness words are
 * deliberately kept. This list affects exact reuse as well as fuzzy scoring:
 * stripping too much here would silently bind a pinned saved row.
 */
const STOPWORDS = new Set([
  "a", "an", "the", "of", "for", "and", "with",
  "small", "medium", "large", "big", "little", "whole", "half",
  "piece", "pieces", "clove", "cloves", "cube", "cubes", "bunch",
  "bunches", "sprig", "sprigs", "pinch", "pinches", "handful", "handfuls",
]);

const IRREGULAR_PLURALS: Record<string, string> = {
  chillies: "chilli",
  chilies: "chilli",
  chillis: "chilli",
  chillie: "chilli",
};

/**
 * Fold a plural to its singular. The old implementation stripped "es" from
 * every word ("cheese" → "chee"), which made the exact-match key needlessly
 * fragile. These rules never touch the common food nouns that end in "s".
 */
function singularize(token: string): string {
  const irregular = IRREGULAR_PLURALS[token];
  if (irregular) return irregular;
  if (token.length <= 3) return token;
  if (token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.endsWith("oes")) return token.slice(0, -2);
  if (/(?:ch|sh|ss|x|z)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

export function foodTokens(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOPWORDS.has(t) && !/^\d+(?:\.\d+)?$/.test(t));
  return words.map(singularize).filter((t) => t.length > 0);
}

/**
 * Identity key for a food name. Two names are the same food when their
 * descriptor-stripped, singularised tokens agree: "Small Onions" and
 * "Onion" both become "onion". Used only for exact reuse, never to guess
 * between different cuts or forms.
 */
export function foodMatchKey(text: string): string {
  return foodTokens(text).join(" ");
}

export function sameFoodName(a: string, b: string): boolean {
  const key = foodMatchKey(a);
  return key.length > 0 && key === foodMatchKey(b);
}

/** Fraction of the query's tokens present in the candidate. */
export function scoreName(query: string, candidate: string): number {
  const q = new Set(foodTokens(query));
  if (q.size === 0) return 0;
  const c = new Set(foodTokens(candidate));
  let hit = 0;
  for (const token of q) if (c.has(token)) hit += 1;
  return hit / q.size;
}

/* ------------------------------------------------------------------ */
/* local matching                                                     */
/* ------------------------------------------------------------------ */

/** Fuzzy reuse needs two of every three query tokens (was a loose 1/2). */
export const LOCAL_MATCH_THRESHOLD = 2 / 3;
const USDA_THRESHOLD = 0.5;

/** Every name a planned ingredient may be known by. */
function plannedNames(query: string, aliases: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [query, ...aliases]) {
    const name = String(raw ?? "").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * Best local food for a planned name. Exact (descriptor-normalised) and
 * alias matches are preferred over fuzzy ones; an alias supplied by the plan
 * ("haldi" for "turmeric") counts as the plan's name, so a regional name can
 * resolve to an English saved food without a USDA search.
 */
export function matchLocalFood(query: string, foods: Food[], aliases: string[] = []): LocalMatch | null {
  const names = plannedNames(query, aliases);
  // 1) exact normalised match on name or alias
  for (const name of names) {
    for (const food of foods) {
      if (sameFoodName(name, food.name)) {
        return { food, score: 1, via: "name", matched: food.name };
      }
      for (const alias of food.aliases ?? []) {
        if (sameFoodName(name, alias)) {
          return { food, score: 1, via: "alias", matched: alias };
        }
      }
    }
  }
  // 2) fuzzy token coverage, using the best of every planned name and every
  // saved name/alias pair.
  let best: LocalMatch | null = null;
  for (const food of foods) {
    const candidates: Array<{ via: "name" | "alias"; matched: string }> = [
      { via: "name" as const, matched: food.name },
      ...(food.aliases ?? []).map((alias) => ({ via: "alias" as const, matched: alias })),
    ];
    for (const name of names) {
      for (const candidate of candidates) {
        const score = scoreName(name, candidate.matched);
        if (score < LOCAL_MATCH_THRESHOLD) continue;
        if (!best || score > best.score) {
          best = { food, score, via: candidate.via, matched: candidate.matched };
        }
      }
    }
  }
  return best;
}

/**
 * Merge the plan's regional aliases into a food that is about to be created.
 * Existing aliases win their spelling; the result is capped like the capture
 * boundary itself. This must only be called for NEW records — a reused food
 * is never rewritten.
 */
export function addFoodAliases<T extends { name: string; aliases?: string[] }>(
  input: T,
  aliases: string[],
): T {
  if (aliases.length === 0) return input;
  const before = input.aliases ?? [];
  const merged = boundedAliases([...before, ...aliases], input.name, MAX_CAPTURED_ALIASES);
  return JSON.stringify(merged) === JSON.stringify(before)
    ? input
    : ({ ...input, aliases: merged } as T);
}

/** Bounded aliases the plan attached to each unique ingredient name. */
export function planFoodAliases(plan: {
  steps: Array<{ inputs: Array<{ foodName: string; aliases?: string[] }> }>;
}): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const step of plan.steps) {
    for (const input of step.inputs) {
      const name = String(input.foodName ?? "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const aliases = byName.get(key) ?? [];
      for (const alias of boundedAliases(input.aliases, name)) {
        if (aliases.length >= MAX_PLAN_ALIASES) break;
        if (aliases.some((existing) => existing.toLowerCase() === alias.toLowerCase())) continue;
        aliases.push(alias);
      }
      byName.set(key, aliases);
    }
  }
  return byName;
}

/** Unique planned ingredient names, preserving plan order. */
export function planUniqueFoodNames(plan: { steps: Array<{ inputs: Array<{ foodName: string }> }> }): string[] {
  const seen = new Map<string, string>();
  for (const step of plan.steps) {
    for (const input of step.inputs) {
      const name = String(input.foodName ?? "").trim().slice(0, 200);
      if (!name) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, name);
        // One USDA search per unique name; a plan with hundreds of names
        // would fan out into hundreds of outbound requests.
        if (seen.size >= 60) return [...seen.values()];
      }
    }
  }
  return [...seen.values()];
}

/* ------------------------------------------------------------------ */
/* aggregate deadline                                                  */
/* ------------------------------------------------------------------ */

/**
 * A single deadline for the whole resolution run. Each USDA call has its
 * own 10 s timeout, but 60 names x 2 calls used to add up to ~20 minutes.
 * The underlying fetch is not cancelled here, but the request cannot be
 * held open by the loop.
 */
export function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("Food resolution timed out."));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("Food resolution timed out."));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Resolve every ingredient in a plan. With `persist: false` nothing is
 * written — the USDA match is reported but not imported (preview).
 */
export async function resolvePlanFoods(
  plan: { steps: Array<{ inputs: Array<{ foodName: string; aliases?: string[] }> }> },
  foods: Food[],
  opts: { persist?: boolean; usda?: UsdaStubs | false } = {},
): Promise<ResolvedPlan> {
  const persist = opts.persist ?? false;
  const deadline = AbortSignal.timeout(30_000);
  const usda =
    opts.usda === false
      ? null
      : (opts.usda ?? {
          search: (q: string) =>
            import("@/lib/food-sources/usda").then((m) =>
              m.searchUsda(q, { purpose: "legacy-resolve" }),
            ),
          get: (id: number) =>
            import("@/lib/food-sources/usda").then((m) =>
              m.getUsdaFood(id, { purpose: "legacy-resolve" }),
            ),
        });

  const names = planUniqueFoodNames(plan);
  const aliasesByKey = planFoodAliases(plan);
  const resolutions: PlanFoodResolution[] = [];
  const map = new Map<string, string | null>();

  for (const name of names) {
    const key = name.toLowerCase();
    const aliases = aliasesByKey.get(key) ?? [];

    const local = matchLocalFood(name, foods, aliases);
    if (local) {
      map.set(key, local.food.id);
      resolutions.push({
        name,
        status: "reused",
        foodId: local.food.id,
        matchedName: local.via === "alias" ? `${local.food.name} (alias "${local.matched}")` : local.food.name,
        score: local.score,
      });
      continue;
    }

    let usdaPick: { food: UsdaFood; score: number } | null = null;
    if (usda) {
      try {
        const hits = await withDeadline(usda.search(name), deadline);
        let bestHit: { food: UsdaFood; score: number } | null = null;
        for (const hit of hits) {
          const score = scoreName(name, hit.name);
          if (score >= USDA_THRESHOLD && (!bestHit || score > bestHit.score)) {
            bestHit = { food: hit, score };
          }
        }
        usdaPick = bestHit;
      } catch {
        usdaPick = null; // offline / rate-limited — fall through to provisional
      }
    }

    if (usdaPick) {
      if (persist && usda) {
        try {
          const detail = await withDeadline(usda.get(usdaPick.food.fdcId), deadline);
          const source = detail ?? usdaPick.food;
          const prepared = prepareCapturedFood(addFoodAliases(usdaToInput(source), aliases));
          if (prepared.ok) {
            const saved = saveCapturedFood(prepared.food, { allowDuplicate: false });
            if (!saved.ok && saved.duplicateOf) {
              map.set(key, saved.duplicateOf);
              resolutions.push({
                name,
                status: "reused",
                foodId: saved.duplicateOf,
                matchedName: `${prepared.food.name} (already in your foods)`,
                score: usdaPick.score,
              });
              continue;
            }
            if (saved.ok) {
              map.set(key, saved.food.id);
              resolutions.push({
                name,
                status: "usda-import",
                foodId: saved.food.id,
                matchedName: source.name,
                score: usdaPick.score,
                fdcId: source.fdcId,
              });
              continue;
            }
          }
        } catch {
          // fall through to provisional
        }
      } else {
        map.set(key, null); // resolved at confirm time
        resolutions.push({
          name,
          status: "usda-import",
          foodId: null,
          matchedName: usdaPick.food.name,
          score: usdaPick.score,
          fdcId: usdaPick.food.fdcId,
        });
        continue;
      }
    }

    if (persist) {
      const prepared = prepareCapturedFood({
        name,
        aliases,
        kind: "provisional",
        state: "raw",
        source: "ai-generated",
        nutrients: {},
      });
      if (prepared.ok) {
        const saved = saveCapturedFood(prepared.food, { allowDuplicate: false });
        if (!saved.ok && saved.duplicateOf) {
          map.set(key, saved.duplicateOf);
          resolutions.push({
            name,
            status: "reused",
            foodId: saved.duplicateOf,
            matchedName: `${prepared.food.name} (already in your foods)`,
            score: null,
          });
          continue;
        }
        if (saved.ok) {
          map.set(key, saved.food.id);
          resolutions.push({
            name,
            status: "provisional",
            foodId: saved.food.id,
            matchedName: null,
            score: null,
          });
          continue;
        }
      }
    }

    map.set(key, null);
    resolutions.push({ name, status: "provisional", foodId: null, matchedName: null, score: null });
  }

  return { map, resolutions };
}

