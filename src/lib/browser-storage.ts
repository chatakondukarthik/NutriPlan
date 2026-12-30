/**
 * The browser's `localStorage`, or `null` outside a browser window.
 *
 * These stores hold UI preferences and user-entered keys, never household
 * data. Node 26 defines a `globalThis.localStorage` getter that emits an
 * `ExperimentalWarning` when read without `--localstorage-file`; server-side
 * paths and node unit tests used to trigger that warning on every access.
 * Checking for `window` first keeps non-browser execution quiet while still
 * returning the real store in browsers and jsdom.
 */
export function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}
