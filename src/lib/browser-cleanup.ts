/**
 * Clear browser-side copies of household data.
 *
 * The database purge removes SQLite rows and evidence files, but two copies
 * live in the browser: rendered documents in Cache Storage (diary, plan,
 * profile, and their App Router flight payloads) and the food editor's
 * unsaved draft in localStorage. A purge that says "cannot be undone" has
 * to remove those too, otherwise reopening the app offline still renders
 * deleted people and entries.
 *
 * Client-only. Every failure is swallowed: storage may be disabled, and the
 * database delete has already committed by the time this runs.
 */

const DRAFT_PREFIX = "nutriplan-food-draft:";
const COLUMNS_KEY = "nutriplan-item-sheet-columns";

export async function clearBrowserCaches(): Promise<void> {
  try {
    if (typeof caches !== "undefined") {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // Cache Storage unavailable or blocked; nothing else to do here.
  }

  try {
    if (typeof localStorage === "undefined") return;
    const doomed: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && (key.startsWith(DRAFT_PREFIX) || key === COLUMNS_KEY)) {
        doomed.push(key);
      }
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch {
    // Storage disabled; the purge itself already succeeded.
  }
}
