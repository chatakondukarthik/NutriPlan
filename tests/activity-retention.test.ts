import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let dir: string;
let db: typeof import("@/lib/db/client").db;
let retention: typeof import("@/lib/activity-retention");

const stamp = (minute: number): string =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

function addAi(id: string, createdAt: string): void {
  db.prepare(
    `INSERT INTO ai_calls (id, provider, model, capability, status, created_at)
     VALUES (?, 'gemini', 'test', 'text', 'ok', ?)`,
  ).run(id, createdAt);
}

function addUsda(id: string, createdAt: string): void {
  db.prepare(
    `INSERT INTO usda_calls (id, purpose, kind, created_at)
     VALUES (?, 'food-search', 'search', ?)`,
  ).run(id, createdAt);
}

function count(table: "ai_calls" | "usda_calls"): number {
  return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-retention-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  db = (await import("@/lib/db/client")).db;
  retention = await import("@/lib/activity-retention");
});

beforeEach(() => {
  db.exec(
    "DELETE FROM ai_calls; DELETE FROM usda_calls; DELETE FROM app_settings; DELETE FROM ai_daily_usage;",
  );
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("activity log retention", () => {
  it("keeps the newest 100 AI calls and 100 USDA lookups separately", () => {
    expect(retention.getActivityRetentionEnabled()).toBe(true);

    for (let i = 0; i < 120; i += 1) addAi(`ai-${i}`, stamp(i));
    for (let i = 0; i < 120; i += 1) addUsda(`usda-${i}`, stamp(120 + i));

    const result = retention.pruneActivityLogs(new Date("2026-01-01T04:00:00.000Z"));

    expect(result).toEqual({ aiDeleted: 20, usdaDeleted: 20 });
    expect(count("ai_calls")).toBe(100);
    expect(count("usda_calls")).toBe(100);
    expect(
      (db.prepare("SELECT id FROM ai_calls ORDER BY created_at").all() as Array<{ id: string }>)[0],
    ).toEqual({ id: "ai-20" });
    expect(
      (db.prepare("SELECT id FROM usda_calls ORDER BY created_at").all() as Array<{ id: string }>)[0],
    ).toEqual({ id: "usda-20" });
  });

  it("does not let a bulk USDA import evict AI history", () => {
    for (let i = 0; i < 3; i += 1) addAi(`ai-${i}`, stamp(i));
    for (let i = 0; i < 150; i += 1) addUsda(`usda-${i}`, stamp(10 + i));

    const result = retention.pruneActivityLogs(new Date("2026-01-01T04:00:00.000Z"));

    expect(result).toEqual({ aiDeleted: 0, usdaDeleted: 50 });
    expect(count("ai_calls")).toBe(3);
    expect(count("usda_calls")).toBe(100);
  });

  it("drops rows older than 30 days even when the cap is not reached", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    const old = new Date(now.getTime() - 31 * 86_400_000).toISOString();
    const recent = new Date(now.getTime() - 86_400_000).toISOString();
    addAi("old-ai", old);
    addAi("fresh-ai", recent);
    addUsda("old-usda", old);
    addUsda("fresh-usda", recent);

    const result = retention.pruneActivityLogs(now);

    expect(result).toEqual({ aiDeleted: 1, usdaDeleted: 1 });
    expect(db.prepare("SELECT id FROM ai_calls").all()).toEqual([{ id: "fresh-ai" }]);
    expect(db.prepare("SELECT id FROM usda_calls").all()).toEqual([{ id: "fresh-usda" }]);
  });

  it("keeps every row when the user switches retention off", () => {
    retention.setActivityRetentionEnabled(false);
    expect(retention.getActivityRetentionEnabled()).toBe(false);
    addAi("old-ai", stamp(0));
    addUsda("old-usda", stamp(0));

    expect(retention.pruneActivityLogs()).toEqual({ aiDeleted: 0, usdaDeleted: 0 });
    expect(count("ai_calls")).toBe(1);
    expect(count("usda_calls")).toBe(1);
  });

  it("reads today's AI spend without writing a counter row", async () => {
    const day = new Date().toISOString().slice(0, 10);
    addAi("today-a", `${day}T00:01:00.000Z`);
    addAi("today-b", `${day}T00:02:00.000Z`);

    const { callsToday } = await import("@/lib/ai/client");

    // Reading status must not touch the portable file: an inserted zero row
    // would mark a freshly opened database dirty and prompt a pointless save.
    expect(callsToday()).toBe(2);
    expect(db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(day)).toBeUndefined();

    // The first real call seeds the durable counter (see claimDailySlot).
    expect(callsToday()).toBe(2);
    expect(db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(day)).toBeUndefined();
  });

  it("does not let pruning reset the durable daily AI budget", () => {
    const day = new Date().toISOString().slice(0, 10);
    db.prepare("INSERT INTO ai_daily_usage (day, calls) VALUES (?, 150)").run(day);
    for (let i = 0; i < 60; i += 1) addAi(`today-${i}`, `${day}T00:${String(i).padStart(2, "0")}:00.000Z`);

    retention.pruneActivityLogs();

    expect(db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(day)).toEqual({ calls: 150 });
  });
});
