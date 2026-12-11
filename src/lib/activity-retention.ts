import { db } from "./db/client";
import { ACTIVITY_LOG_LIMIT, ACTIVITY_LOG_TTL_DAYS } from "./activity-retention-limits";

export { ACTIVITY_LOG_LIMIT, ACTIVITY_LOG_TTL_DAYS } from "./activity-retention-limits";

/**
 * Local activity-log retention.
 *
 * The ledger is diagnostic, not a bill: it should explain recent calls without
 * quietly accumulating forever on someone's machine. The user can switch this
 * off, but the default is on — keep the newest 100 AI calls and the newest 100
 * USDA lookups, and drop rows older than 30 days.
 *
 * The caps are per ledger on purpose. A bulk USDA import can write hundreds of
 * rows in one action; a single shared cap used to evict every AI call, which is
 * exactly the history someone opens this panel to read.
 *
 * The daily AI budget deliberately lives in `ai_daily_usage`, not here, so
 * pruning a diagnostic row can never hand the user another free AI call.
 */
const RETENTION_KEY = "activity_log_retention";

export interface PruneResult {
  aiDeleted: number;
  usdaDeleted: number;
}

export function getActivityRetentionEnabled(): boolean {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(RETENTION_KEY) as unknown as { value: string } | undefined;
  // Absent means the shipped default: on. Only an explicit "0" disables it.
  return row?.value !== "0";
}

export function setActivityRetentionEnabled(enabled: boolean): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(RETENTION_KEY, enabled ? "1" : "0");
}

export function resetActivityRetentionEnabled(): void {
  db.prepare("DELETE FROM app_settings WHERE key = ?").run(RETENTION_KEY);
}

/** Delete expired rows, then keep the newest rows in each ledger. */
export function pruneActivityLogs(now = new Date()): PruneResult {
  if (!getActivityRetentionEnabled()) return { aiDeleted: 0, usdaDeleted: 0 };

  const cutoff = new Date(now.getTime() - ACTIVITY_LOG_TTL_DAYS * 86_400_000).toISOString();
  let aiDeleted = Number(db.prepare("DELETE FROM ai_calls WHERE created_at < ?").run(cutoff).changes);
  let usdaDeleted = Number(db.prepare("DELETE FROM usda_calls WHERE created_at < ?").run(cutoff).changes);

  for (const table of ["ai", "usda"] as const) {
    const name = table === "ai" ? "ai_calls" : "usda_calls";
    // SQLite has no DELETE ... LIMIT, so select the ids beyond the cap first.
    const beyondCap = db
      .prepare(
        `SELECT id FROM ${name}
          ORDER BY created_at DESC, id DESC
          LIMIT -1 OFFSET ?`,
      )
      .all(ACTIVITY_LOG_LIMIT) as unknown as Array<{ id: string }>;
    if (beyondCap.length === 0) continue;
    const placeholders = beyondCap.map(() => "?").join(",");
    const changes = Number(
      db
        .prepare(`DELETE FROM ${name} WHERE id IN (${placeholders})`)
        .run(...beyondCap.map((row) => row.id)).changes,
    );
    if (table === "ai") aiDeleted += changes;
    else usdaDeleted += changes;
  }

  return { aiDeleted, usdaDeleted };
}
