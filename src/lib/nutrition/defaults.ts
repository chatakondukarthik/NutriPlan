/**
 * What a food pre-fills with when it is added to a plan, diary, recipe
 * or canvas — "how much of this do I usually take?".
 *
 * Pure: no database, no network, safe on client and server. The caller
 * supplies the two stored candidates (a user pin and the last amount
 * used); everything below them is derived from the food record itself,
 * so a food imported tomorrow gets a sensible default with no code
 * changes:
 *
 *   pin → last-used → household measure → portion → serving size
 *       → name/category rules → 100 g
 *
 * Stored candidates are validated before use: a pin pointing at a
 * portion the food no longer has is ignored rather than crashing the
 * add. The rules are patterns, not a per-food list — "oil" catches
 * mustard oil, sesame oil, and any oil added later.
 */

import type { Food } from "./types";
import { UNITS, findPortion, parseUnitKey } from "./units";

export type DefaultSource =
  | "pin"
  | "last-used"
  | "portion"
  | "serving"
  | "rule"
  | "fallback";

export interface DefaultAmount {
  amount: number;
  /** Unit key: a universal unit ("g", "tbsp"…) or `portion:<label>`. */
  unit: string;
  source: DefaultSource;
}

export interface StoredAmount {
  amount: number;
  unit: string;
}

const UNIVERSAL_UNITS = new Set(UNITS.map((unit) => unit.value));

/**
 * The write and read seams must agree on what a stored default means. This is
 * the single validator for both: the food editor writes `portion:<label>`,
 * and `defaultAmountFor` silently falls back when that label no longer exists.
 * The action layer needs the same rule plus a specific rejection message.
 */
export function validateStoredAmount(
  food: Food,
  candidate: StoredAmount | null | undefined,
): string | null {
  if (!candidate) return null;
  const { amount, unit } = candidate;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return "Default amount must be a positive number.";
  }
  if (typeof unit !== "string" || unit.length === 0) return "Unsupported unit.";
  const parsed = parseUnitKey(unit);
  if (parsed.unit === "portion") {
    if (!parsed.portionLabel || !findPortion(food, parsed.portionLabel)) {
      return `That portion is no longer defined for ${food.name}.`;
    }
    return null;
  }
  if (!UNIVERSAL_UNITS.has(parsed.unit)) return "Unsupported unit.";
  return null;
}

/** A stored amount only counts if it is still usable for this food. */
function usable(food: Food, candidate: StoredAmount | null | undefined): StoredAmount | null {
  if (!candidate) return null;
  if (validateStoredAmount(food, candidate)) return null;
  return { amount: candidate.amount, unit: candidate.unit };
}

/**
 * Produce that a household weighs, even when USDA also offers cup portions.
 * A curry recipe says "200 g tomato", not "1 cup cherry tomatoes"; the cup
 * happens to be first in the imported portion list, so it must not win.
 */
const GRAM_PREFERRED = /\b(paneer|tomato(?:es)?|onions?)\b/i;

/**
 * The portion that best matches how a person would describe one item:
 * "1 medium" first, then a whole/large/small item, then a bowl or piece.
 * The last fallback keeps foods with only a volume portion usable.
 */
const PREFERRED_PORTION_LABELS = [
  /^1\s+medium\b/i,
  /^1\s+whole\b/i,
  /^1\s+(?:extra\s+)?large\b/i,
  /^1\s+small\b/i,
  /^1\s+(?:katori|bowl|piece|slice)\b/i,
  /^1[\s(]/,
];

function preferredPortion(food: Food) {
  for (const pattern of PREFERRED_PORTION_LABELS) {
    const portion = food.portions.find((candidate) => pattern.test(candidate.label));
    if (portion) return portion;
  }
  return null;
}

/**
 * Foods counted by the piece, not weighed or poured. "1 large" is a count
 * (USDA's name for one egg), so it must not compete with "1 cup".
 */
function countedEggPortion(food: Food) {
  if (!/\beggs?\b/i.test(food.name)) return null;
  return (
    food.portions.find((portion) =>
      /^1\s+(?:extra large|large|medium|small|jumbo)\b/i.test(portion.label),
    ) ??
    food.portions.find((portion) => !/\b(cup|tbsp|tsp|ml|g)\b/i.test(portion.label)) ??
    null
  );
}

/**
 * Household stage: the answer a person would give before consulting a
 * measuring cup. Returns null when the food has no household shape and the
 * generic portion/serving/rule chain should decide.
 */
function householdAmount(food: Food): DefaultAmount | null {
  const eggPortion = countedEggPortion(food);
  if (eggPortion) {
    return { amount: 1, unit: `portion:${eggPortion.label}`, source: "portion" };
  }

  if (GRAM_PREFERRED.test(food.name)) {
    const portion = preferredPortion(food);
    const grams =
      portion && Number.isFinite(portion.grams) && portion.grams > 0
        ? Math.round(portion.grams)
        : 100;
    return { amount: grams, unit: "g", source: "rule" };
  }

  return null;
}

interface Rule {
  test: (name: string, category: string) => boolean;
  amount: number;
  unit: string;
}

/**
 * The safety net for foods with no portions and no serving size. Only
 * the items where 100 g would be absurd get a rule — energy-dense or
 * potent things measured by the spoon. Everything else keeps the
 * 100 g floor, which is correct for most solids (paneer, rice, veg).
 *
 * Order matters: powders before wet condiments, so "peanut chutney
 * powder" lands on a teaspoon rather than a tablespoon.
 */
const RULES: Rule[] = [
  {
    test: (name) => /\b(powder|masala mix|seasoning mix)\b/.test(name),
    amount: 1,
    unit: "tsp",
  },
  {
    test: (name, category) =>
      /\b(oil|ghee|butter|margarine|shortening)\b/.test(name) ||
      /\bfats?\b|\boils?\b/.test(category),
    amount: 1,
    unit: "tbsp",
  },
  {
    test: (name, category) =>
      /\b(salt|masala|spice|spices|seasoning|turmeric|cumin|coriander|chilli|chili|paprika|pepper|garam|saffron|oregano|thyme|yeast)\b/.test(
        name,
      ) || /\bspices?\b|\bherbs?\b|\bseasonings?\b/.test(category),
    amount: 1,
    unit: "tsp",
  },
  {
    test: (name, category) =>
      /\b(sugar|honey|jaggery|syrup|molasses)\b/.test(name) || /\bsugars?\b/.test(category),
    amount: 1,
    unit: "tbsp",
  },
  {
    test: (name) =>
      /\b(ketchup|sauce|mayonnaise|mayo|chutney|pickle|jam|relish)\b/.test(name),
    amount: 1,
    unit: "tbsp",
  },
  {
    test: (name, category) =>
      /\b(milk|water|tea|coffee|juice|lassi|buttermilk|shake|smoothie|drink)\b/.test(
        name,
      ) || /\bbeverages?\b|\bdrinks?\b/.test(category),
    amount: 1,
    unit: "cup",
  },
];

export interface DefaultAmountCandidates {
  /** User-pinned default from the food editor; beats everything. */
  pin?: StoredAmount | null;
  /** Most recently used amount+unit for this food anywhere in the app. */
  lastUsed?: StoredAmount | null;
}

export function defaultAmountFor(
  food: Food,
  candidates: DefaultAmountCandidates = {},
): DefaultAmount {
  const pinned = usable(food, candidates.pin);
  if (pinned) return { ...pinned, source: "pin" };

  const lastUsed = usable(food, candidates.lastUsed);
  if (lastUsed) return { ...lastUsed, source: "last-used" };

  const household = householdAmount(food);
  if (household) return household;

  // The food's own household measures: "1 banana", "1 katori", "1 glass".
  if (food.portions.length > 0) {
    const chosen =
      food.portions.find((portion) => /^1[\s(]/.test(portion.label)) ?? food.portions[0];
    return { amount: 1, unit: `portion:${chosen.label}`, source: "portion" };
  }

  if (food.servingSizeG != null && Number.isFinite(food.servingSizeG) && food.servingSizeG > 0) {
    return { amount: food.servingSizeG, unit: "g", source: "serving" };
  }

  const name = food.name;
  const category = food.category ?? "";
  for (const rule of RULES) {
    if (rule.test(name, category)) return { amount: rule.amount, unit: rule.unit, source: "rule" };
  }

  return { amount: 100, unit: "g", source: "fallback" };
}
