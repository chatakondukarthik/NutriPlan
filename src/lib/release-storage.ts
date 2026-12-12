import { APP_VERSION } from "./release";

/**
 * Which release this browser has already shown.
 *
 * This is a UI preference, not household data: it lives in `localStorage`
 * beside the theme and the AI/USDA keys, never in the SQLite file. The dialog
 * is a courtesy, not a gate; if storage is unavailable the app still works.
 */
export const RELEASE_SEEN_KEY = "nutriplan.seenRelease";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readSeenRelease(): string | null {
  try {
    const value = storage()?.getItem(RELEASE_SEEN_KEY)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function hasUnseenRelease(version = APP_VERSION): boolean {
  return readSeenRelease() !== version;
}

export function markReleaseSeen(version = APP_VERSION): void {
  try {
    storage()?.setItem(RELEASE_SEEN_KEY, version);
  } catch {
    // Private-mode storage failure only means the note may show again.
  }
}
