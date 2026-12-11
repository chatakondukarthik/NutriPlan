// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Active-person resolution (D-051, security invariants 1–3).
 *
 * The stored person id is a convenience pointer, never a credential. It is
 * validated against the roster on every read, and falls back to the default
 * person when the id is unknown, archived or absent.
 *
 * `assertExpectedPerson` is the second half: a form rendered for one person
 * must not silently write to another after a switch.
 */

let dir: string;
let db: typeof import("@/lib/db/client")["db"];
let people: typeof import("@/lib/db/people");
let server: typeof import("@/lib/person-server");
let a: string;
let b: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-person-server-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);

  db = (await import("@/lib/db/client")).db;
  people = await import("@/lib/db/people");
  server = await import("@/lib/person-server");
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  localStorage.clear();

  db.exec(`
    DELETE FROM plan_entries;
    DELETE FROM plans;
    DELETE FROM entries;
    DELETE FROM food_default_amounts;
    DELETE FROM person_settings;
    DELETE FROM profile;
    DELETE FROM people;
  `);
  people.ensureHousehold();
  a = people.defaultPersonId();
  b = people.createPerson({ displayName: "Priya" }).id;
});

describe("resolvePersonId", () => {
  it("uses an active person named by storage", () => {
    expect(server.resolvePersonId(b)).toBe(b);
    expect(server.resolvePersonId(a)).toBe(a);
  });

  it("falls back to the default for an absent value", () => {
    expect(server.resolvePersonId(undefined)).toBe(a);
  });

  it("falls back to the default for a forged or deleted id", () => {
    expect(server.resolvePersonId("not-a-person")).toBe(a);
    expect(server.resolvePersonId("local")).toBe(a);
  });

  it("never resolves an archived person", () => {
    people.archivePerson(b);
    expect(server.resolvePersonId(b)).toBe(a);
  });

  it("skips an archived default when another person is active", () => {
    people.archivePerson(a);
    expect(server.resolvePersonId(undefined)).toBe(b);
  });
});

describe("getActivePerson", () => {
  it("reads storage when it names an active person", () => {
    server.setActivePerson(b);
    expect(server.getActivePerson()).toMatchObject({
      id: b,
      displayName: "Priya",
    });
    expect(server.getActivePersonId()).toBe(b);
  });

  it("falls back to the default when the stored value is stale", () => {
    localStorage.setItem("np_person", "deleted-person");
    expect(server.getActivePerson()).toMatchObject({ id: a });
  });

  it("ignores a stale value after that person is archived", () => {
    server.setActivePerson(b);
    people.archivePerson(b);
    expect(server.getActivePersonId()).toBe(a);
  });
});

describe("setActivePerson", () => {
  it("stores only the person id", () => {
    server.setActivePerson(b);
    expect(localStorage.getItem("np_person")).toBe(b);
  });

  it("refuses an archived or unknown person", () => {
    people.archivePerson(b);

    expect(() => server.setActivePerson(b)).toThrow(/archived/i);
    expect(() => server.setActivePerson("not-a-person")).toThrow(/no longer exists/i);
    expect(localStorage.getItem("np_person")).toBeNull();
  });
});

describe("assertExpectedPerson", () => {
  it("allows a form that names no person", () => {
    expect(() => server.assertExpectedPerson(undefined, { id: a })).not.toThrow();
    expect(() => server.assertExpectedPerson(null, { id: a })).not.toThrow();
  });

  it("allows the person the form was rendered for", () => {
    expect(() => server.assertExpectedPerson(a, { id: a })).not.toThrow();
  });

  it("refuses a write after the active person changed", () => {
    expect(() => server.assertExpectedPerson(b, { id: a })).toThrow(
      /different person/i,
    );
  });
});
