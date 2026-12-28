/**
 * A person's own USDA FoodData Central key.
 *
 * Requests go straight from the browser to USDA. The key is stored in
 * `localStorage` and never written into the database, so a shared or exported
 * `.sqlite` file carries no credential. Settings explains USDA's no-signup
 * `DEMO_KEY` and links a free personal key from
 * <https://fdc.nal.usda.gov/api-key-signup.html>.
 */

import { UserFacingError } from "@/lib/security/errors";

const KEY = "nutriplan.usdaKey";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getUsdaKey(): string | null {
  try {
    const value = storage()?.getItem(KEY)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function setUsdaKey(value: string | null): void {
  try {
    const trimmed = value?.trim();
    if (!trimmed) storage()?.removeItem(KEY);
    else storage()?.setItem(KEY, trimmed);
  } catch {
    // Private-mode storage failure is reported by the next request.
  }
}

export function hasUsdaKey(): boolean {
  return getUsdaKey() !== null;
}

export function requireUsdaKey(): string {
  const key = getUsdaKey();
  if (!key) {
    throw new Error(
      "Add a USDA FoodData Central key in Settings → Data sources — try DEMO_KEY for a quick start or create a free personal key.",
    );
  }
  return key;
}
