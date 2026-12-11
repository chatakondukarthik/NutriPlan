import { emptyProfile, rollup, scaleRollup, type Rollup } from "./engine";

/**
 * The shared adapter between a stored entry and a nutrient result.
 *
 * Plan entries and diary entries have different shapes, but they must not
 * disagree about what an unresolvable pinned recipe means. Both use this
 * module so an absent snapshot is reported as unknown coverage, never dropped
 * as if the entry had no nutrients.
 */

export interface RecipeOptionLike {
  name: string;
  versionNo: number;
  perServing: Rollup;
}

/** An all-unknown block with a stable, human-readable reason. */
export function unresolvedRollup(reason: string): Rollup {
  return {
    ...rollup([{ label: reason, profile: emptyProfile("unresolved"), grams: 100 }]),
    unresolved: [reason],
  };
}

/**
 * Scale a pinned version's stored per-serving rollup. A missing version or a
 * missing serving count becomes a visible unknown contribution, so `combine()`
 * lowers coverage instead of silently dropping the entry.
 */
export function pinnedRecipeRollup(
  versionId: string | null,
  servings: number | null,
  recipeByVersion: ReadonlyMap<string, RecipeOptionLike> | undefined,
): Rollup {
  const recipe = versionId ? recipeByVersion?.get(versionId) : undefined;
  if (recipe && servings != null && Number.isFinite(servings) && servings > 0) {
    return scaleRollup(recipe.perServing, servings);
  }

  const name = recipe ? `${recipe.name} · v${recipe.versionNo}` : `version ${versionId ?? "?"}`;
  const reason = recipe
    ? `Pinned recipe ${name} has no serving count`
    : `Pinned recipe ${name} unavailable — snapshot missing`;
  return unresolvedRollup(reason);
}
