import { cleanNote, cleanOriginalPrompt } from "@/lib/notes";

export type ProviderId = "gemini" | "openai" | "anthropic" | "openai-compatible";

export interface AiConfig {
  enabled?: boolean;
  provider: ProviderId;
  model: string;
  baseUrl?: string; // for openai-compatible (primary)
  fallbackProvider?: ProviderId;
  fallbackModel?: string;
  fallbackBaseUrl?: string;
  imageProvider?: ProviderId;
  imageModel?: string;
  imageBaseUrl?: string;
  imageFallbackProvider?: ProviderId;
  imageFallbackModel?: string;
  imageFallbackBaseUrl?: string;
  dailyCallCap?: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  capabilities: ("text" | "vision" | "json")[];
  contextTokens?: number;
}

export interface ImagePart {
  mimeType: string;
  data: string; // base64, no data: prefix
}

/**
 * Why a request left the app. A capability alone ("text") cannot tell a
 * recipe plan from a Settings ping, and the activity ledger needs the why.
 */
export type AiCallPurpose =
  | "recipe-plan"
  | "recipe-plan-vision"
  | "ingredient-estimate-preview"
  | "ingredient-revision"
  | "nutrition-fill-after-save"
  | "step-retention-estimate"
  | "food-extract"
  | "food-estimate"
  | "ai-probe"
  | "unknown";

export interface AiCallTarget {
  type: "recipe" | "food" | "settings" | "preview";
  id?: string;
  /** A fill call is about a food but belongs to a recipe; keep both ids. */
  recipeId?: string;
}

/**
 * Bounded provenance stored beside a call row. It records the exact user turn
 * sent on that attempt plus the small, validated hints each call site adds —
 * never a model-authored claim about where a number came from.
 */
export type AiCallContextKind = "plan" | "plan-revision" | "other";

export interface AiCallContextDetail {
  kind: AiCallContextKind;
  /** Exact user turn sent on this attempt, captured centrally by `complete()`. */
  prompt?: string;
  promptTruncated?: boolean;
  originalPrompt?: string;
  note?: string;
  priorOrigin?: "plan-ai" | "retry-ai" | "none";
  priorValues?: Array<{ code: string; amountPer100g: number; confidence: string }>;
  imageCount?: number;
  existingRecipe?: { name?: string; servings?: number; nodes?: number };
}

const MAX_CALL_PROMPT_CHARS = 32_000;
const MAX_CALL_CONTEXT_CHARS = 40_000;
const MAX_PRIOR_VALUES = 25;

function boundedObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function boundedString(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().slice(0, max);
  return text || undefined;
}

/** Strip unknown keys and bound every field before JSON reaches SQLite. */
export function serializeAiCallContext(raw: unknown): string | null {
  const input = boundedObject(raw);
  if (!input) return null;
  const kind: AiCallContextKind =
    input.kind === "plan" || input.kind === "plan-revision" || input.kind === "other"
      ? input.kind
      : "other";
  const detail: AiCallContextDetail = { kind };
  if (typeof input.prompt === "string" && input.prompt.length > 0) {
    detail.prompt = input.prompt.slice(0, MAX_CALL_PROMPT_CHARS);
    if (input.prompt.length > MAX_CALL_PROMPT_CHARS) detail.promptTruncated = true;
  }
  const originalPrompt = cleanOriginalPrompt(input.originalPrompt);
  if (originalPrompt) detail.originalPrompt = originalPrompt;
  const note = cleanNote(input.note);
  if (note) detail.note = note;
  const priorOrigin =
    input.priorOrigin === "plan-ai" || input.priorOrigin === "retry-ai" || input.priorOrigin === "none"
      ? input.priorOrigin
      : undefined;
  if (priorOrigin) detail.priorOrigin = priorOrigin;
  if (Array.isArray(input.priorValues)) {
    const values: AiCallContextDetail["priorValues"] = [];
    for (const entry of input.priorValues.slice(0, MAX_PRIOR_VALUES)) {
      const record = boundedObject(entry);
      if (!record || typeof record.code !== "string") continue;
      const amount = Number(record.amountPer100g);
      if (!Number.isFinite(amount) || amount < 0) continue;
      values.push({
        code: record.code.slice(0, 40),
        amountPer100g: Math.min(amount, 1_000_000),
        confidence: ["low", "medium", "high"].includes(String(record.confidence))
          ? String(record.confidence)
          : "low",
      });
    }
    if (values.length > 0) detail.priorValues = values;
  }
  const imageCount = Number(input.imageCount);
  if (Number.isFinite(imageCount) && imageCount >= 0) detail.imageCount = Math.min(Math.floor(imageCount), 10);
  const recipe = boundedObject(input.existingRecipe);
  if (recipe) {
    const servings = Number(recipe.servings);
    const nodes = Number(recipe.nodes);
    detail.existingRecipe = {
      ...(boundedString(recipe.name, 200) ? { name: boundedString(recipe.name, 200) } : {}),
      ...(Number.isFinite(servings) && servings > 0 ? { servings: Math.min(servings, 1000) } : {}),
      ...(Number.isFinite(nodes) && nodes >= 0 ? { nodes: Math.min(nodes, 10_000) } : {}),
    };
  }
  const json = JSON.stringify(detail);
  return json.length <= MAX_CALL_CONTEXT_CHARS ? json : null;
}

/** Defensive read: an old row or a corrupt value becomes `undefined`. */
export function parseAiCallContext(raw: unknown): AiCallContextDetail | undefined {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw) return undefined;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  const value = boundedObject(parsed);
  if (!value || !["plan", "plan-revision", "other"].includes(String(value.kind))) return undefined;
  const json = serializeAiCallContext(value);
  return json ? (JSON.parse(json) as AiCallContextDetail) : undefined;
}

/** One logical model request. Retries and fallbacks share its group id. */
export interface AiCallContext {
  purpose: AiCallPurpose;
  groupId: string;
  target?: AiCallTarget;
  /** Bounded JSON written to `ai_calls.call_context` on every attempt. */
  context?: AiCallContextDetail;
}

export interface ModelRequest {
  capability: "text" | "vision";
  system: string;
  prompt: string;
  images?: ImagePart[];
  jsonSchema?: unknown;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  call?: AiCallContext;
}

/** Aggregate spend for one logical call, including every retry attempt. */
export interface CallUsage {
  groupId: string;
  callIds: string[];
  attempts: number;
  failedAttempts: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

export interface ModelResponse {
  text: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
  /** Attached by `complete()`, not by individual adapters. */
  usage?: CallUsage;
}

export interface ProviderAdapter {
  id: ProviderId;
  label: string;
  complete(config: AiConfig, request: ModelRequest): Promise<ModelResponse>;
  listModels(config: AiConfig): Promise<ModelInfo[]>;
}
