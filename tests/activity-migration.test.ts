import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nutriplan-activity-migration-"));
  dirs.push(dir);
  return dir;
}

async function loadClient(dbPath: string) {
  vi.stubEnv("NUTRIPLAN_DB_PATH", dbPath);
  vi.stubEnv("NUTRIPLAN_DATA_DIR", path.dirname(dbPath));
  vi.resetModules();
  delete (globalThis as { __nutriplanDb?: unknown }).__nutriplanDb;
  return await import("@/lib/db/client");
}

function seedLegacyCalls(dbPath: string, createdAt = "2026-01-01T00:00:00.000Z", count = 1): void {
  const raw = new DatabaseSync(dbPath);
  try {
    // The shape an installation had before the activity ledger existed.
    raw.exec(`
      CREATE TABLE ai_calls (
        id                TEXT PRIMARY KEY,
        provider          TEXT NOT NULL,
        model             TEXT NOT NULL,
        capability        TEXT NOT NULL,
        prompt_tokens     INTEGER,
        completion_tokens INTEGER,
        latency_ms        INTEGER,
        status            TEXT NOT NULL,
        error             TEXT,
        created_at        TEXT NOT NULL
      );
      INSERT INTO ai_calls (id, provider, model, capability, status, created_at)
      VALUES ('old-call', 'gemini', 'flash', 'text', 'ok', '${createdAt}');
    `);
    const insert = raw.prepare(
      `INSERT INTO ai_calls (id, provider, model, capability, status, created_at)
       VALUES (?, 'gemini', 'flash', 'text', 'ok', ?)`,
    );
    for (let i = 0; i < count; i += 1) insert.run(`legacy-${i}`, createdAt);
  } finally {
    raw.close();
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("activity ledger migration", () => {
  it("adds ledger columns and indexes to an existing ai_calls table at boot", async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, "test.sqlite");
    seedLegacyCalls(dbPath);

    // A regression here used to fail inside SCHEMA: CREATE INDEX referenced
    // request_group_id before migrate() had added it.
    const { db } = await loadClient(dbPath);
    const columns = db.prepare(`PRAGMA table_info(ai_calls)`).all() as unknown as Array<{ name: string }>;
    const names = columns.map((column) => column.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "purpose",
        "request_group_id",
        "entity_type",
        "entity_id",
        "attempt",
        "call_context",
      ]),
    );

    const indexes = db.prepare(`PRAGMA index_list(ai_calls)`).all() as unknown as Array<{ name: string }>;
    expect(indexes.map((index) => index.name)).toContain("ai_calls_group_idx");

    const row = db.prepare(`SELECT * FROM ai_calls WHERE id = ?`).get("old-call") as Record<string, unknown>;
    expect(row).toMatchObject({ purpose: "unknown", attempt: 0, status: "ok" });
    db.close();
  });

  it("seeds the durable daily budget before any pruning can remove legacy rows", async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, "test.sqlite");
    const today = new Date().toISOString().slice(0, 10);
    seedLegacyCalls(dbPath, `${today}T00:00:00.000Z`, 120);

    const { db } = await loadClient(dbPath);
    const { pruneActivityLogs } = await import("@/lib/activity-retention");
    const seeded = db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(today) as
      | { calls: number }
      | undefined;
    expect(seeded?.calls).toBe(121);

    pruneActivityLogs(new Date(`${today}T12:00:00.000Z`));

    const after = db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(today) as
      | { calls: number }
      | undefined;
    expect(after?.calls).toBe(121);
    expect((db.prepare("SELECT COUNT(*) AS n FROM ai_calls").get() as { n: number }).n).toBe(100);
    db.close();
  });
});
