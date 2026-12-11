import { foodOrigin, type FoodOrigin } from "@/lib/provenance";
import type { Food } from "./types";

/** Origin pills shared by the Foods page and the review-row library pane. */
export const FOOD_ORIGINS: Array<{ value: "all" | FoodOrigin; label: string }> = [
  { value: "all", label: "All" },
  { value: "seed", label: "Built-in" },
  { value: "usda", label: "USDA" },
  { value: "indb", label: "INDB" },
  { value: "off", label: "Open Food Facts" },
  { value: "manual", label: "Yours" },
  { value: "llm", label: "AI-filled" },
];

/**
 * Deliberately simple search: case-insensitive prefix and substring matching
 * over the name and aliases. Good enough for a personal food list, and a known
 * limitation for later — see docs/research/RESEARCH.md.
 *
 * Pure on purpose: the caller already holds the list (a page read it, a
 * client component received it as a prop), and keeping the function free of
 * database imports means it can run in the browser.
 */
export function searchFoods(foods: Food[], query: string): Food[] {
  const q = query.trim().toLowerCase();
  if (!q) return foods;

  const scored = foods
    .map((food) => {
      const name = food.name.toLowerCase();
      const aliases = food.aliases.map((alias) => alias.toLowerCase());

      if (name === q) return { food, score: 0 };
      if (name.startsWith(q)) return { food, score: 1 };
      if (aliases.some((alias) => alias === q)) return { food, score: 2 };
      if (aliases.some((alias) => alias.startsWith(q))) return { food, score: 3 };
      if (name.includes(q)) return { food, score: 4 };
      if (aliases.some((alias) => alias.includes(q))) return { food, score: 5 };
      return null;
    })
    .filter((entry): entry is { food: Food; score: number } => entry !== null);

  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.food);
}

export interface FoodFilters {
  query?: string;
  category?: string;
  origin?: "all" | FoodOrigin;
  state?: "all" | Food["state"];
  kind?: "all" | Food["kind"];
  /** Only rows the household captured, regardless of where they came from. */
  capturedOnly?: boolean;
}

/** What a fuzzy local search sends to the server. */
export interface FoodSearchQuery extends FoodFilters {
  limit?: number;
  offset?: number;
}

/** One local filter implementation for every food browser surface. */
export function filterFoods(foods: Food[], filters: FoodFilters = {}): Food[] {
  const {
    query = "",
    category = "All",
    origin = "all",
    state = "all",
    kind = "all",
    capturedOnly = false,
  } = filters;
  let list = searchFoods(foods, query);
  if (category !== "All") list = list.filter((food) => food.category === category);
  if (origin !== "all") list = list.filter((food) => foodOrigin(food) === origin);
  if (state !== "all") list = list.filter((food) => food.state === state);
  if (kind !== "all") list = list.filter((food) => food.kind === kind);
  if (capturedOnly) list = list.filter((food) => !!food.source);
  return list;
}
