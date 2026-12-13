export function fmt(value: number | null, precision = 1): string {
  if (value == null) return "—";
  if (precision === 0) return Math.round(value).toLocaleString("en-IN");
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

/** Render a stored quantity in the unit the user originally chose. */
/**
 * Eggs are counted, not measured: USDA labels a whole egg's portion
 * "1 large", but a household says "1 egg", "2 eggs". Return the noun to
 * use for that portion, or null when the label is not a single egg.
 */
export function eggPortionNoun(
  portionLabel: string,
  foodName?: string | null,
): string | null {
  if (!foodName || !/\beggs?\b/i.test(foodName)) return null;
  if (!/^1\s+(extra large|large|medium|small|jumbo|egg)\b/i.test(portionLabel)) return null;
  if (/\bwhite\b/i.test(foodName)) return "egg white";
  if (/\byolk\b/i.test(foodName)) return "egg yolk";
  return "egg";
}

/** Render a stored quantity in the unit the user originally chose. */
export function fmtQuantity(amount: number, unit: string, foodName?: string | null): string {
  const precision = amount % 1 === 0 ? 0 : 1;
  if (unit.startsWith("portion:")) {
    const label = unit.slice("portion:".length);
    const noun = eggPortionNoun(label, foodName);
    if (noun) return `${fmt(amount, precision)} ${noun}${amount === 1 ? "" : "s"}`;
    return amount === 1 ? label : `${fmt(amount, precision)} × ${label}`;
  }
  return `${fmt(amount, precision)} ${unit}`;
}

/**
 * Render a mass. Small amounts keep one decimal so a pinch of salt does
 * not read as "0 g"; anything over 10 g rounds, because false precision
 * on a portion weight implies accuracy the data does not have.
 */
export function fmtMass(grams: number | null): string {
  if (grams == null) return "—";
  if (Math.abs(grams) < 10) {
    return grams.toLocaleString("en-IN", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
  }
  return Math.round(grams).toLocaleString("en-IN");
}

export function fmtDay(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  return date.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}
