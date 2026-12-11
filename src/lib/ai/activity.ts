/**
 * Human-facing view of the external-call ledgers.
 *
 * `ai_calls` stores one row per outbound attempt; `usda_calls` stores one row
 * per FoodData Central lookup, including cache hits. This module turns those
 * accounting rows into groups a person can actually read: what happened,
 * why, whether it spent a quota, and how long it took.
 */

import { db } from "@/lib/db/client";
import { USDA_CALL_PURPOSES, type UsdaCallPurpose } from "@/lib/food-sources/usda";
import { parseAiCallContext, type AiCallContextDetail } from "./types";

export type ActivitySource = "ai" | "usda";
export type ActivityCallContext = AiCallContextDetail;

export interface AiActivityRow {
  id: string;
  groupId: string;
  purpose: string;
  targetType: string | null;
  targetId: string | null;
  recipeId: string | null;
  attempt: number;
  provider: string;
  model: string;
  capability: string;
  status: string;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
  error: string | null;
  context?: ActivityCallContext;
  createdAt: string;
}

export interface UsdaActivityRow {
  id: string;
  groupId: string;
  purpose: string;
  kind: "search" | "detail";
  query: string | null;
  fdcId: number | null;
  cache: "hit" | "miss";
  network: boolean;
  counted: boolean;
  status: "ok" | "failed";
  latencyMs: number | null;
  resultCount: number | null;
  entityType: string | null;
  entityId: string | null;
  error: string | null;
  createdAt: string;
}

export interface ActivityEvent {
  id: string;
  source: ActivitySource;
  groupId: string;
  purpose: string;
  title: string;
  detail: string;
  why: string;
  status: string;
  createdAt: string;
  latencyMs: number | null;
  tokens: number;
  attempt: number | null;
  cache: "hit" | "miss" | null;
  network: boolean | null;
  counted: boolean;
  provider: string | null;
  model: string | null;
  error: string | null;
  /** Parsed, bounded provenance from `ai_calls.call_context`. */
  context?: ActivityCallContext;
  contextSummary: string;
  /** Exact user turn for this attempt, from call context; never re-inferred. */
  prompt?: string;
  promptTruncated?: boolean;
  /** Exact query from `usda_calls.query`; never inferred by the UI. */
  usdaQuery?: string;
}

export interface ActivityGroup {
  key: string;
  source: ActivitySource;
  groupId: string;
  title: string;
  purpose: string;
  why: string;
  startedAt: string;
  attempts: number;
  failedAttempts: number;
  tokens: number;
  latencyMs: number;
  networkCalls: number;
  status: string;
  events: ActivityEvent[];
}

export interface ActivityDashboard {
  groups: ActivityGroup[];
  aiAttempts: number;
  aiFailedAttempts: number;
  promptTokens: number;
  completionTokens: number;
  usdaNetworkCalls: number;
  usdaCacheHits: number;
  generatedAt: string;
}

/**
 * A failed ledger read is not an empty ledger. It carries no counters at all,
 * so no caller can mistake the scaffold for a measurement. `buildDashboard`
 * remains the only producer of real counters; this is only for action/UI
 * failures and over-limit requests.
 */
export interface ActivityUnavailable {
  unavailable: true;
  message: string;
  groups: [];
  generatedAt: string;
}

export type ActivityResult = ActivityDashboard | ActivityUnavailable;

const PURPOSE_COPY: Record<string, { title: string; why: string }> = {
  "recipe-plan": {
    title: "Recipe plan (text)",
    why: "You asked NutriPlan to turn a description into a recipe diagram. Nothing is saved until you confirm.",
  },
  "recipe-plan-vision": {
    title: "Recipe plan (photo)",
    why: "You attached a photo, so the same planning request ran with vision. No separate OCR call was made.",
  },
  "ingredient-estimate-preview": {
    title: "Ingredient AI estimate",
    why: "You clicked ✨ on one review row. Each click is its own counted model call.",
  },
  "ingredient-revision": {
    title: "Ingredient AI estimate or revision",
    why: "You asked AI to estimate or revise one row. Earlier values were used only when that row came from AI; nothing was written without your confirmation.",
  },
  "nutrition-fill-after-save": {
    title: "After-save nutrition fill",
    why: "Newly saved foods had unknown nutrients. This call ran in the background after the recipe was saved.",
  },
  "step-retention-estimate": {
    title: "Cooking-step retention",
    why: "A cooking operation needed estimated nutrient retention because no table row covered it.",
  },
  "food-extract": {
    title: "Food label extraction",
    why: "You asked the app to read food text or a photo and propose nutrient values.",
  },
  "food-estimate": {
    title: "Food nutrient estimate",
    why: "A food had missing nutrients and you asked for an AI estimate.",
  },
  "ai-probe": {
    title: "Settings connection check",
    why: "You tested a provider, listed models, or checked the connection in Settings.",
  },
  "manual-review-search": {
    title: "Manual USDA search",
    why: "You typed a search in the ingredient workbench. NutriPlan did not search automatically.",
  },
  "manual-review-import": {
    title: "Manual USDA import",
    why: "You picked a USDA result, so its full record was fetched before it appeared as a choice.",
  },
  "save-usda-import": {
    title: "Save-time USDA detail",
    why: "A USDA row you chose had no server receipt, so the save fetched its authoritative detail once.",
  },
  "bulk-import-search": {
    title: "Bulk USDA lookup",
    why: "A bulk import matched names against FoodData Central.",
  },
  "bulk-import-detail": {
    title: "Bulk USDA detail",
    why: "A bulk import fetched the full record for a matched food.",
  },
  "food-search": {
    title: "Food database search",
    why: "You searched FoodData Central from a food editor or recipe step.",
  },
  "food-detail": {
    title: "Food database detail",
    why: "You imported a USDA record from a food editor or recipe step.",
  },
  "legacy-resolve": {
    title: "Legacy ingredient resolution",
    why: "An older code path resolved an ingredient without the reviewed-selection flow.",
  },
  unknown: {
    title: "External call",
    why: "An external lookup was made before call purposes were recorded.",
  },
};

const USDA_PURPOSE_SET: ReadonlySet<string> = new Set<string>(USDA_CALL_PURPOSES);

function usdaPurpose(value: unknown): UsdaCallPurpose {
  const text = typeof value === "string" ? value : "";
  return USDA_PURPOSE_SET.has(text) ? (text as UsdaCallPurpose) : "unknown";
}

function copyFor(purpose: string): { title: string; why: string } {
  return PURPOSE_COPY[purpose] ?? { title: purpose, why: "This call was made by NutriPlan on your behalf." };
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function contextSummary(context: ActivityCallContext | undefined): string {
  if (!context) return "Not recorded";
  const parts: string[] = [];
  const prompt = context.prompt ?? context.originalPrompt;
  if (prompt) {
    parts.push(`Prompt: “${prompt.slice(0, 160)}”`);
  } else if (context.kind === "plan" || context.kind === "plan-revision") {
    parts.push("Prompt: not recorded for this call");
  }
  if (context.note) parts.push(`Note: “${context.note.slice(0, 160)}”`);
  if (context.priorOrigin === "none") {
    parts.push("No prior AI context — this row came from a saved food or a blank New Food.");
  } else if (context.priorOrigin === "plan-ai" || context.priorOrigin === "retry-ai") {
    const codes = (context.priorValues ?? []).map((value) => value.code).join(", ");
    const from = context.priorOrigin === "plan-ai" ? "the plan call" : "an earlier revision";
    parts.push(codes ? `Prior AI values used from ${from}: ${codes}.` : `Prior AI context came from ${from}.`);
  }
  if (context.imageCount) parts.push(`${context.imageCount} photo${context.imageCount === 1 ? "" : "s"} attached.`);
  return parts.join(" ") || "Not recorded";
}

function aiRows(sql: string, params: Array<string | number | null>): AiActivityRow[] {
  return (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((row) => ({
    id: asString(row.id),
    groupId: asString(row.request_group_id) || asString(row.id),
    purpose: asString(row.purpose) || "unknown",
    targetType: typeof row.entity_type === "string" ? row.entity_type : null,
    targetId: typeof row.entity_id === "string" ? row.entity_id : null,
    recipeId: typeof row.entity_id === "string" ? row.entity_id : null,
    attempt: asNumber(row.attempt),
    provider: asString(row.provider),
    model: asString(row.model),
    capability: asString(row.capability),
    status: asString(row.status),
    promptTokens: nullableNumber(row.prompt_tokens),
    completionTokens: nullableNumber(row.completion_tokens),
    latencyMs: nullableNumber(row.latency_ms),
    error: typeof row.error === "string" ? row.error : null,
    context: parseAiCallContext(row.call_context),
    createdAt: asString(row.created_at),
  }));
}

function usdaRows(sql: string, params: Array<string | number | null>): UsdaActivityRow[] {
  return (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((row) => ({
    id: asString(row.id),
    groupId: asString(row.request_group_id) || asString(row.id),
    purpose: usdaPurpose(row.purpose),
    kind: row.kind === "detail" ? "detail" : "search",
    query: typeof row.query === "string" ? row.query : null,
    fdcId: nullableNumber(row.fdc_id),
    cache: row.cache === "hit" ? "hit" : "miss",
    network: asNumber(row.network) > 0,
    counted: asNumber(row.counted) > 0,
    status: row.status === "failed" ? "failed" : "ok",
    latencyMs: nullableNumber(row.latency_ms),
    resultCount: nullableNumber(row.result_count),
    entityType: typeof row.entity_type === "string" ? row.entity_type : null,
    entityId: typeof row.entity_id === "string" ? row.entity_id : null,
    error: typeof row.error === "string" ? row.error : null,
    createdAt: asString(row.created_at),
  }));
}

function aiEvent(row: AiActivityRow): ActivityEvent {
  const info = copyFor(row.purpose);
  const tokens = (row.promptTokens ?? 0) + (row.completionTokens ?? 0);
  const target = row.targetId ? ` · ${row.targetId.slice(0, 40)}` : "";
  return {
    id: row.id,
    source: "ai",
    groupId: row.groupId,
    purpose: row.purpose,
    title: info.title,
    detail: `${row.provider}:${row.model} · ${row.capability}${target}`,
    why: info.why,
    status: row.status,
    createdAt: row.createdAt,
    latencyMs: row.latencyMs,
    tokens,
    attempt: row.attempt,
    cache: null,
    network: true,
    counted: true,
    provider: row.provider,
    model: row.model,
    error: row.error,
    ...(row.context ? { context: row.context } : {}),
    contextSummary: contextSummary(row.context),
    ...(row.context?.prompt || row.context?.originalPrompt
      ? { prompt: row.context.prompt ?? row.context.originalPrompt }
      : {}),
    ...(row.context?.promptTruncated ? { promptTruncated: true } : {}),
  };
}

function usdaEvent(row: UsdaActivityRow): ActivityEvent {
  const info = copyFor(row.purpose);
  const subject = row.kind === "search" ? `“${row.query ?? ""}”` : `FDC #${row.fdcId ?? "?"}`;
  return {
    id: row.id,
    source: "usda",
    groupId: row.groupId,
    purpose: row.purpose,
    title: info.title,
    detail: `${row.kind} ${subject} · ${row.cache}${row.network ? " · network" : " · no network"}`,
    why: info.why,
    status: row.status,
    createdAt: row.createdAt,
    latencyMs: row.latencyMs,
    tokens: 0,
    attempt: null,
    cache: row.cache,
    network: row.network,
    counted: row.counted,
    provider: "usda",
    model: "FoodData Central",
    error: row.error,
    contextSummary: "No model context — this was a FoodData Central lookup.",
    ...(row.query ? { usdaQuery: row.query } : {}),
  };
}

function buildDashboard(ai: AiActivityRow[], usda: UsdaActivityRow[]): ActivityDashboard {
  const events = [...ai.map(aiEvent), ...usda.map(usdaEvent)].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const groups = new Map<string, ActivityGroup>();
  for (const event of events) {
    const key = `${event.source}:${event.groupId}`;
    let group = groups.get(key);
    if (!group) {
      const info = copyFor(event.purpose);
      group = {
        key,
        source: event.source,
        groupId: event.groupId,
        title: info.title,
        purpose: event.purpose,
        why: info.why,
        startedAt: event.createdAt,
        attempts: 0,
        failedAttempts: 0,
        tokens: 0,
        latencyMs: 0,
        networkCalls: 0,
        status: "ok",
        events: [],
      };
      groups.set(key, group);
    }
    group.events.push(event);
    group.attempts += 1;
    if (event.status === "failed") group.failedAttempts += 1;
    if (event.status === "failed") group.status = "failed";
    group.tokens += event.tokens;
    group.latencyMs += event.latencyMs ?? 0;
    if (event.network) group.networkCalls += 1;
  }

  return {
    groups: [...groups.values()].reverse(),
    aiAttempts: ai.length,
    aiFailedAttempts: ai.filter((row) => row.status === "failed").length,
    promptTokens: ai.reduce((sum, row) => sum + (row.promptTokens ?? 0), 0),
    completionTokens: ai.reduce((sum, row) => sum + (row.completionTokens ?? 0), 0),
    usdaNetworkCalls: usda.filter((row) => row.network).length,
    usdaCacheHits: usda.filter((row) => !row.network).length,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * The newest recorded calls across the whole app, newest groups first.
 *
 * Settings used to ask for *today's* rows only, so every call vanished at
 * midnight and the panel looked empty even though the log was healthy. Read
 * the retained window instead; the bound is per ledger so a USDA import
 * cannot push AI history out of the panel.
 */
export function recentActivity(limit = 100): ActivityDashboard {
  const ai = aiRows(
    `SELECT id, request_group_id, purpose, entity_type, entity_id, attempt, provider, model,
            capability, status, prompt_tokens, completion_tokens, latency_ms, error, call_context, created_at
       FROM ai_calls ORDER BY created_at DESC LIMIT ?`,
    [limit],
  );
  const usda = usdaRows(
    `SELECT id, request_group_id, purpose, kind, query, fdc_id, cache, network, counted,
            status, latency_ms, result_count, entity_type, entity_id, error, created_at
       FROM usda_calls ORDER BY created_at DESC LIMIT ?`,
    [limit],
  );
  return buildDashboard(ai, usda);
}

/** Exactly the groups a caller knows about (used by the preview panel). */
export function activityForGroups(groupIds: string[]): ActivityDashboard {
  const ids = [...new Set(groupIds.filter((id) => typeof id === "string" && id.length < 200))];
  if (ids.length === 0) return buildDashboard([], []);
  const placeholders = ids.map(() => "?").join(",");
  const ai = aiRows(
    `SELECT id, request_group_id, purpose, entity_type, entity_id, attempt, provider, model,
            capability, status, prompt_tokens, completion_tokens, latency_ms, error, call_context, created_at
       FROM ai_calls WHERE request_group_id IN (${placeholders}) ORDER BY created_at DESC`,
    ids,
  );
  const usda = usdaRows(
    `SELECT id, request_group_id, purpose, kind, query, fdc_id, cache, network, counted,
            status, latency_ms, result_count, entity_type, entity_id, error, created_at
       FROM usda_calls WHERE request_group_id IN (${placeholders}) ORDER BY created_at DESC`,
    ids,
  );
  return buildDashboard(ai, usda);
}

/** Everything recorded for one recipe, including after-save background fills. */
export function activityForRecipe(recipeId: string): ActivityDashboard {
  if (!recipeId || recipeId.length > 200) return buildDashboard([], []);
  const ai = aiRows(
    `SELECT id, request_group_id, purpose, entity_type, entity_id, attempt, provider, model,
            capability, status, prompt_tokens, completion_tokens, latency_ms, error, call_context, created_at
       FROM ai_calls WHERE entity_id = ? ORDER BY created_at DESC`,
    [recipeId],
  );
  const usda = usdaRows(
    `SELECT id, request_group_id, purpose, kind, query, fdc_id, cache, network, counted,
            status, latency_ms, result_count, entity_type, entity_id, error, created_at
       FROM usda_calls WHERE entity_id = ? ORDER BY created_at DESC`,
    [recipeId],
  );
  return buildDashboard(ai, usda);
}

/**
 * A preview has no recipe id yet. Combine the plan's group with rows tagged
 * with the preview entity so manual lookups appear in the same dialog panel.
 */
export function activityForScope(groupIds: string[], entityId?: string): ActivityDashboard {
  const ids = [...new Set(groupIds.filter((id) => typeof id === "string" && id.length < 200))];
  const entity = typeof entityId === "string" && entityId.length < 200 ? entityId : null;
  if (ids.length === 0 && !entity) return buildDashboard([], []);

  const clauses: string[] = [];
  const params: Array<string | number | null> = [];
  if (ids.length > 0) {
    clauses.push(`request_group_id IN (${ids.map(() => "?").join(",")})`);
    params.push(...ids);
  }
  if (entity) {
    clauses.push("entity_id = ?");
    params.push(entity);
  }
  const where = `WHERE (${clauses.join(" OR ")})`;
  const ai = aiRows(
    `SELECT DISTINCT id, request_group_id, purpose, entity_type, entity_id, attempt, provider, model,
            capability, status, prompt_tokens, completion_tokens, latency_ms, error, call_context, created_at
       FROM ai_calls ${where} ORDER BY created_at DESC`,
    params,
  );
  const usda = usdaRows(
    `SELECT DISTINCT id, request_group_id, purpose, kind, query, fdc_id, cache, network, counted,
            status, latency_ms, result_count, entity_type, entity_id, error, created_at
       FROM usda_calls ${where} ORDER BY created_at DESC`,
    params,
  );
  return buildDashboard(ai, usda);
}
