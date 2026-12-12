import { randomUUID } from "@/lib/random";
import { pruneActivityLogs } from "@/lib/activity-retention";
import { notifyDataChanged } from "@/lib/client-store";
import { db } from "@/lib/db/client";
import { readAiConfig, defaultAiConfig } from "./config";
import { getKey, hasKey } from "./secrets";
import { getAdapter } from "./adapters";
import { safeLogText } from "@/lib/security/errors";
import {
  serializeAiCallContext,
  type AiCallContextDetail,
  type AiCallPurpose,
  type AiConfig,
  type CallUsage,
  type ModelRequest,
  type ModelResponse,
  type ProviderId,
} from "./types";

export interface AiStatus {
  enabled: boolean;
  configured: boolean;
  imageConfigured: boolean;
  provider: string;
  model: string;
  hasKey: boolean;
  fallback?: string;
  dailyCap: number;
  callsToday: number;
}

export const DEFAULT_DAILY_CAP = 200;
const MAX_DAILY_CAP = 10_000;

/**
 * The cap is read back from the database row an action writes, so it is
 * clamped here rather than trusted: a negative or `Infinity` value would
 * turn the only cost brake into a no-op (`Infinity >= used` is never true),
 * and a nonsense string would do the same by making the comparison always
 * false.
 */
export function clampDailyCap(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DAILY_CAP;
  return Math.min(MAX_DAILY_CAP, Math.max(1, Math.floor(n)));
}

export function effectiveDailyCap(config: AiConfig): number {
  return clampDailyCap(config.dailyCallCap ?? DEFAULT_DAILY_CAP);
}

export function getAiConfig(): AiConfig {
  const config = readAiConfig() ?? defaultAiConfig();
  if (config.enabled === undefined) config.enabled = true;
  return config;
}

export function isAiEnabled(): boolean {
  return getAiConfig().enabled !== false;
}

export interface ResolvedProvider {
  provider: ProviderId;
  model: string;
  baseUrl?: string;
}

export function primaryFor(config: AiConfig, capability: "text" | "vision"): ResolvedProvider {
  if (capability === "vision" && config.imageProvider && config.imageModel) {
    return { provider: config.imageProvider, model: config.imageModel, baseUrl: config.imageBaseUrl };
  }
  return { provider: config.provider, model: config.model, baseUrl: config.baseUrl };
}

export function fallbackFor(config: AiConfig, capability: "text" | "vision"): ResolvedProvider | null {
  if (capability === "vision" && config.imageFallbackProvider && config.imageFallbackModel) {
    return {
      provider: config.imageFallbackProvider,
      model: config.imageFallbackModel,
      baseUrl: config.imageFallbackBaseUrl,
    };
  }
  if (config.fallbackProvider && config.fallbackModel) {
    return { provider: config.fallbackProvider, model: config.fallbackModel, baseUrl: config.fallbackBaseUrl };
  }
  return null;
}

export function isProviderConfigured(provider: string): boolean {
  return hasKey(provider);
}

function dayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Seed the durable counter from legacy rows once, then never read the budget
 * from ai_calls again: the user may prune that diagnostic log at any time.
 */
function seedDailyUsage(day: string): void {
  // Boot migration normally seeds every day. This is only a safety net for a
  // counter row that went missing; checking first keeps the hot path from
  // counting a large log on every call.
  if (db.prepare("SELECT 1 FROM ai_daily_usage WHERE day = ?").get(day)) return;
  db.prepare(
    `INSERT INTO ai_daily_usage (day, calls)
     SELECT ?, COUNT(*) FROM ai_calls WHERE created_at LIKE ?
     ON CONFLICT(day) DO NOTHING`,
  ).run(day, `${day}%`);
}

function claimDailySlot(day: string, cap: number): boolean {
  seedDailyUsage(day);
  return db
    .prepare(
      `INSERT INTO ai_daily_usage (day, calls) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET calls = calls + 1
       WHERE calls < ?`,
    )
    .run(day, cap).changes > 0;
}

function releaseDailySlot(day: string): void {
  db.prepare("UPDATE ai_daily_usage SET calls = MAX(0, calls - 1) WHERE day = ?").run(day);
}

/**
 * Read today's spend without writing.
 *
 * `callsToday` feeds the Settings status line, so it must not touch the file:
 * a status read that seeded a counter row would mark a freshly opened database
 * unsaved. When no counter exists yet, count the calls themselves; the first
 * real call seeds the durable counter in `claimDailySlot`.
 */
export function callsToday(): number {
  const day = dayStamp();
  const row = db.prepare("SELECT calls FROM ai_daily_usage WHERE day = ?").get(day) as
    | { calls: number }
    | undefined;
  if (row) return row.calls;

  const logged = db
    .prepare("SELECT COUNT(*) AS calls FROM ai_calls WHERE created_at LIKE ?")
    .get(`${day}%`) as { calls: number } | undefined;
  return logged?.calls ?? 0;
}

function callContext(request: ModelRequest): { request: ModelRequest; groupId: string } {
  const groupId = request.call?.groupId ?? randomUUID();
  // The exact user turn belongs to every attempt, including retries and
  // fallbacks. Add it at the one seam every outbound call passes through so
  // no individual call site can forget it.
  const context: AiCallContextDetail = {
    ...(request.call?.context ?? { kind: "other" }),
    prompt: request.prompt,
  };
  return {
    request: {
      ...request,
      call: {
        purpose: request.call?.purpose ?? "unknown",
        groupId,
        ...(request.call?.target ? { target: request.call.target } : {}),
        context,
      },
    },
    groupId,
  };
}

/**
 * Atomically claim one slot of today's budget, then reserve a log row.
 *
 * The counter advances in one upsert, so concurrent requests cannot all
 * observe the same remaining budget. A rejected claim inserts no log row;
 * a failed log insert releases the claim rather than silently spending it.
 */
function reserveCallSlot(cfg: AiConfig, request: ModelRequest, attempt: number): string | null {
  const id = randomUUID();
  const call = request.call;
  const day = dayStamp();
  let claimed = false;
  try {
    if (!claimDailySlot(day, effectiveDailyCap(cfg))) return null;
    claimed = true;
    db.prepare(
      `INSERT INTO ai_calls (
         id, provider, model, capability, purpose, request_group_id,
         entity_type, entity_id, attempt, call_context, status, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(
      id,
      cfg.provider,
      cfg.model,
      request.capability,
      call?.purpose ?? "unknown",
      call?.groupId ?? null,
      call?.target?.type ?? null,
      call?.target?.recipeId ?? call?.target?.id ?? null,
      attempt,
      serializeAiCallContext(call?.context),
      new Date().toISOString(),
    );
    // Pruning is housekeeping, never a reason to fail a reserved call.
    try {
      pruneActivityLogs();
    } catch {
      // The budget and the row are durable; pruning can retry on the next call.
    }
    return id;
  } catch {
    // A logging failure must not become a silent bypass of the budget.
    if (claimed) {
      try {
        releaseDailySlot(day);
      } catch {
        // Stay conservative: a failed release is better than a free call.
      }
    }
    return null;
  }
}

function finalizeCall(
  id: string,
  cfg: AiConfig,
  request: ModelRequest,
  result: ModelResponse | null,
  status: string,
  error: string | null,
): void {
  try {
    db.prepare(
      `UPDATE ai_calls SET prompt_tokens = ?, completion_tokens = ?, latency_ms = ?, status = ?, error = ?
       WHERE id = ?`,
    ).run(
      result?.promptTokens ?? null,
      result?.completionTokens ?? null,
      result?.latencyMs ?? null,
      status,
      safeLogText(error),
      id,
    );
  } catch {
    /* logging must never break a call */
  }
  // The ledger is part of what Settings renders. Notify after the row reaches
  // its final state so a connection test or model listing appears without
  // leaving and returning to the page. Logging still cannot break a call.
  try {
    notifyDataChanged();
  } catch {
    /* a UI refresh is not a reason to fail a model call */
  }
}

/**
 * Budget gate for outbound calls that bypass `complete()` — the connection
 * test, the custom-provider test and the model lister. All three used to
 * hit the provider uncounted, which made the daily cap decorative.
 */
export async function withAiBudget<T>(
  capability: "text" | "vision",
  fn: () => Promise<T>,
  purpose: AiCallPurpose = "ai-probe",
): Promise<T> {
  const config = getAiConfig();
  if (config.enabled === false) throw new Error("AI is turned off in Settings.");
  const probeRequest: ModelRequest = {
    capability,
    system: "",
    prompt: "",
    call: { purpose, groupId: randomUUID(), target: { type: "settings" } },
  };
  const slot = reserveCallSlot({ ...config, provider: config.provider, model: config.model }, probeRequest, 0);
  if (!slot) throw new Error("You have reached today's AI call limit. Raise it in Settings or try tomorrow.");
  try {
    const out = await fn();
    finalizeCall(slot, config, probeRequest, null, "probe", null);
    return out;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    finalizeCall(slot, config, probeRequest, null, "failed", message);
    throw error;
  }
}

const LIMIT_MESSAGE = "You have reached today's AI call limit. Raise it in Settings or try tomorrow.";

export async function complete(
  request: ModelRequest,
  options?: { preferFallback?: boolean },
): Promise<ModelResponse> {
  const config = getAiConfig();
  if (config.enabled === false) throw new Error("AI is turned off in Settings.");

  const traced = callContext(request);
  const tracedRequest = traced.request;
  const usage: CallUsage = {
    groupId: traced.groupId,
    callIds: [],
    attempts: 0,
    failedAttempts: 0,
    promptTokens: 0,
    completionTokens: 0,
    latencyMs: 0,
  };

  const primaryResolved = primaryFor(config, tracedRequest.capability);
  const fallbackResolved = fallbackFor(config, tracedRequest.capability);

  const primary: AiConfig = {
    ...config,
    provider: primaryResolved.provider,
    model: primaryResolved.model,
    baseUrl: primaryResolved.baseUrl,
  };
  const fallback: AiConfig | null = fallbackResolved
    ? { ...config, provider: fallbackResolved.provider, model: fallbackResolved.model, baseUrl: fallbackResolved.baseUrl }
    : null;

  const attempts: AiConfig[] =
    options?.preferFallback && fallback
      ? [fallback, primary]
      : [primary, ...(fallback ? [fallback] : [])];
  let lastError: Error | null = null;

  for (const cfg of attempts) {
    if (!hasKey(cfg.provider)) {
      lastError = new Error(`No key configured for ${cfg.provider}.`);
      continue;
    }
    let adapter;
    try {
      adapter = getAdapter(cfg.provider);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      continue;
    }
    const backoffs = [1000, 2000, 4000];
    for (let i = 0; i <= backoffs.length; i++) {
      // Reserved per outbound attempt: retries are real spend, and a
      // rejected claim stops the whole chain instead of slipping past.
      const slot = reserveCallSlot(cfg, tracedRequest, usage.attempts);
      if (!slot) throw new Error(LIMIT_MESSAGE);
      usage.callIds.push(slot);
      usage.attempts += 1;
      try {
        const result = await adapter.complete(cfg, tracedRequest);
        finalizeCall(slot, cfg, tracedRequest, result, "ok", null);
        usage.promptTokens += result.promptTokens ?? 0;
        usage.completionTokens += result.completionTokens ?? 0;
        usage.latencyMs += result.latencyMs;
        return { ...result, usage };
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        const transient = /HTTP (429|500|502|503|529)/.test(err.message) || /timeout|aborted/i.test(err.message);
        finalizeCall(slot, cfg, tracedRequest, null, "failed", err.message);
        usage.failedAttempts += 1;
        lastError = err;
        if (!transient || i === backoffs.length) break;
        await new Promise((resolve) => setTimeout(resolve, backoffs[i]));
      }
    }
  }

  throw lastError ?? new Error("AI call failed.");
}

export function aiStatus(): AiStatus {
  const config = getAiConfig();
  return {
    enabled: config.enabled !== false,
    configured: hasKey(config.provider),
    imageConfigured: !!(config.imageProvider && hasKey(config.imageProvider)),
    provider: config.provider,
    model: config.model,
    hasKey: hasKey(config.provider),
    fallback: config.fallbackProvider,
    dailyCap: effectiveDailyCap(config),
    callsToday: callsToday(),
  };
}
