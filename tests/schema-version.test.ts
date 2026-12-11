import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Schema-version compatibility.
 *
 * The file is portable across app versions, so the dangerous direction is a
 * file from the future: this build must refuse it before writing rather than
 * run older migrations over newer columns. Older files migrate forward; a
 * missing marker is a pre-household file, not an error.
 *
 * These cases open real files through the same `bootDatabase` path the
 * browser uses after reading the user's bytes.
 */

const dirs: string[] = [];

function tempDb(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nutriplan-schema-version-"));
  dirs.push(dir);
  return path.join(dir, "test.sqlite");
}

async function loadClient(dbPath: string) {
  vi.stubEnv("NUTRIPLAN_DB_PATH", dbPath);
  vi.stubEnv("NUTRIPLAN_DATA_DIR", path.dirname(dbPath));
  vi.resetModules();
  return await import("@/lib/db/client");
}

function hashFile(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function createMarkerFile(dbPath: string, version: number): void {
  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    CREATE TABLE schema_migrations (
      version    INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  raw.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
    version,
    "2026-12-01T00:00:00.000Z",
  );
  raw.close();
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("opening a database file", () => {
  it("refuses a file from a newer schema without modifying it", async () => {
    const dbPath = tempDb();
    createMarkerFile(dbPath, 2);
    const before = hashFile(dbPath);

    const client = await loadClient(dbPath);

    expect(() => client.db.prepare("SELECT 1 AS x").get()).toThrow(
      /newer version of NutriPlan \(schema 2; this build understands schema 1\)/i,
    );
    expect(hashFile(dbPath)).toBe(before);
    expect(client.databaseIsOpen()).toBe(false);
  });

  it("says the file was left untouched, so the user knows the backup is safe", async () => {
    const dbPath = tempDb();
    createMarkerFile(dbPath, 99);
    const client = await loadClient(dbPath);

    try {
      client.db.prepare("SELECT 1 AS x").get();
      throw new Error("expected the open to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/nothing in the file was changed/i);
    }
  });

  it("opens a file at the current schema and keeps its marker", async () => {
    const dbPath = tempDb();
    createMarkerFile(dbPath, 1);

    const client = await loadClient(dbPath);
    expect(client.db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({
      version: 1,
    });
  });

  it("migrates a pre-marker file forward and records the current version", async () => {
    const dbPath = tempDb();

    const client = await loadClient(dbPath);
    expect(client.db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({
      version: 1,
    });
  });

  it("tolerates unknown additive tables in a current-schema file", async () => {
    const dbPath = tempDb();
    createMarkerFile(dbPath, 1);
    const raw = new DatabaseSync(dbPath);
    raw.exec("CREATE TABLE future_feature (id TEXT PRIMARY KEY, value TEXT)");
    raw.close();

    const client = await loadClient(dbPath);
    expect(client.db.prepare("SELECT name FROM sqlite_master WHERE name = 'future_feature'").get())
      .toEqual({ name: "future_feature" });
    expect(client.db.prepare("SELECT COUNT(*) AS n FROM future_feature").get()).toEqual({ n: 0 });
  });

  it("treats an empty migrations table as a legacy file", async () => {
    const dbPath = tempDb();
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE schema_migrations (
        version    INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);
    raw.close();

    const client = await loadClient(dbPath);
    expect(client.db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({
      version: 1,
    });
  });
});
