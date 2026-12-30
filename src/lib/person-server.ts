import { browserStorage } from "@/lib/browser-storage";
import { defaultPersonId, getPerson, type Person } from "@/lib/db/people";

/**
 * Resolve the person the interface acts for.
 *
 * This used to be a cookie read on the server. The app is now file-first: the
 * active person is a UI preference stored in `localStorage`, never a
 * credential. It is validated against the roster every time, and a forged or
 * stale value simply falls back to the first active person.
 */

const ACTIVE_PERSON_KEY = "np_person";

function readStoredPersonId(): string | undefined {
  try {
    return browserStorage()?.getItem(ACTIVE_PERSON_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Pick a valid active person id from a candidate value. Exported separately
 * from storage so the selection rules can be tested without a browser.
 */
export function resolvePersonId(candidate: string | undefined): string {
  if (candidate) {
    const person = getPerson(candidate);
    if (person && !person.archivedAt) return person.id;
  }
  return defaultPersonId();
}

export function getActivePersonId(): string {
  return resolvePersonId(readStoredPersonId());
}

export function getActivePerson(): Person {
  const id = getActivePersonId();
  const person = getPerson(id);
  if (!person) throw new Error("The active person no longer exists.");
  return person;
}

export function setActivePerson(personId: string): void {
  const person = getPerson(personId);
  if (!person) throw new Error("That person no longer exists.");
  if (person.archivedAt) throw new Error("That person is archived.");
  try {
    browserStorage()?.setItem(ACTIVE_PERSON_KEY, person.id);
  } catch {
    // Private-mode storage failures fall back to the default person.
  }
}

/** Form-staleness guard: a submitted person must match the active one. */
export function assertExpectedPerson(
  expected: string | null | undefined,
  active: Pick<Person, "id">,
): void {
  if (!expected) return;
  if (expected !== active.id) {
    throw new Error("This form was submitted for a different person. Reload and try again.");
  }
}
