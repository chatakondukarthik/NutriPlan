/**
 * The ingredient name to keep after its linked food changes.
 *
 * A recipe name that merely repeated the old food's name should follow the
 * new food, so a plain paneer line becomes a plain tofu line. Anything else
 * belongs to the cook and survives the swap — "Amma's paneer" can become
 * "Amma's tofu" without retyping it.
 */
export function labelAfterFoodSwap(
  currentLabel: string | null | undefined,
  oldFoodName: string | null | undefined,
  newFoodName: string,
): string {
  const label = currentLabel?.trim() ?? "";
  if (!label) return newFoodName;
  return label === oldFoodName?.trim() ? newFoodName : label;
}
