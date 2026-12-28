/**
 * USDA FoodData Central search. Public domain data, read straight from the
 * browser with the person's saved key. NutriPlan ships no shared key and never
 * falls back to DEMO_KEY automatically; a user may still enter USDA's public
 * DEMO_KEY in Settings.
 */

import { randomUUID } from "@/lib/random";
import { pruneActivityLogs } from "@/lib/activity-retention";
import { db } from "@/lib/db/client";
import { requireUsdaKey } from "@/lib/food-sources/usda-key";
import type { CapturedFoodInput } from "@/lib/captured-food";
import { NUTRIENT_CODES, type NutrientCode } from "@/lib/nutrition/types";

/**
 * Why FoodData Central was contacted. Unlike the AI cap, USDA quota is not
 * enforced locally, but the activity ledger still records every real read so
 * the app can explain what happened and what was only served from cache.
 */
export const USDA_CALL_PURPOSES = [
  "manual-review-search",
  "manual-review-import",
  "save-usda-import",
  "bulk-import-search",
  "bulk-import-detail",
  "food-search",
  "food-detail",
  "legacy-resolve",
  "unknown",
] as const;

export type UsdaCallPurpose = (typeof USDA_CALL_PURPOSES)[number];

export interface UsdaCallOptions {
  dataType?: string;
  sortBy?: string;
  purpose?: UsdaCallPurpose;
  requestGroupId?: string;
  entityType?: string;
  entityId?: string;
}

interface UsdaLogInput {
  purpose: UsdaCallPurpose;
  kind: "search" | "detail";
  query?: string;
  fdcId?: number;
  cache: "hit" | "miss";
  network: boolean;
  status: "ok" | "failed";
  latencyMs: number;
  resultCount?: number;
  requestGroupId: string;
  entityType?: string;
  entityId?: string;
  error?: string;
}

function logUsdaCall(entry: UsdaLogInput): void {
  try {
    db.prepare(
      `INSERT INTO usda_calls (
         id, purpose, kind, query, fdc_id, cache, network, counted,
         status, latency_ms, result_count, request_group_id, entity_type, entity_id, error, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      entry.purpose,
      entry.kind,
      entry.query ? entry.query.slice(0, 200) : null,
      entry.fdcId ?? null,
      entry.cache,
      entry.network ? 1 : 0,
      entry.network ? 1 : 0,
      entry.status,
      Math.round(entry.latencyMs),
      entry.resultCount ?? null,
      entry.requestGroupId,
      entry.entityType ?? null,
      entry.entityId ?? null,
      entry.error ? entry.error.slice(0, 500) : null,
      new Date().toISOString(),
    );
    // Keep the same bounded ledger the AI path uses. This is housekeeping;
    // a failed prune must never turn a successful lookup into an error.
    try {
      pruneActivityLogs();
    } catch {
      /* retry on the next logged call */
    }
  } catch {
    /* operational logging must never turn a successful lookup into an error */
  }
}

function usdaGroupId(options: { requestGroupId?: string }): string {
  return options.requestGroupId ?? randomUUID();
}

const USDA_NUTRIENT_MAP: Record<number, NutrientCode> = {
  1008: "ENERC_KCAL",
  1003: "PROCNT",
  1004: "FAT",
  1005: "CHOCDF",
  1079: "FIBTG",
  2000: "SUGAR",
  1093: "NA",
  1092: "K",
  1087: "CA",
  1089: "FE",
  1095: "ZN",
  1090: "MG",
  1106: "VITA_RAE",
  1162: "VITC",
  1114: "VITD",
  1178: "VITB12",
  1177: "FOL",
  1175: "VITB6",
};

/**
 * The compact, display-safe view of a USDA hit. The same shape is used by
 * manual search, AI ingredient review and the bulk import preview, so a
 * candidate's calories and data type are shown before it is accepted.
 */
export interface UsdaCandidate {
  fdcId: number;
  name: string;
  brand?: string;
  brandOwner?: string;
  category?: string;
  dataType?: string;
  publishedDate?: string;
  ingredients?: string;
  gtinUpc?: string;
  packageWeight?: string;
  kcalPer100g: number | null;
  nutrientCount: number;
}

export interface UsdaFood {
  fdcId: number;
  name: string;
  brand?: string;
  brandOwner?: string;
  category?: string;
  /** "Branded" | "Foundation" | "SR Legacy" | "Survey (FNDDS)". */
  dataType?: string;
  /** YYYY-MM-DD, as USDA publishes it. */
  publishedDate?: string;
  /** Label owner, for branded rows. */
  ingredients?: string;
  gtinUpc?: string;
  packageWeight?: string;
  nutrients: Partial<Record<NutrientCode, number>>;
  /** Household measures the USDA publishes for this food ("1 cup = 237 g"). */
  portions?: { label: string; grams: number; source: string }[];
}

/** USDA's canonical data sources, collapsed for display. */
export const USDA_DATA_TYPES = [
  { value: "Foundation", label: "Foundation (research-grade)" },
  { value: "SR Legacy", label: "Reference (SR Legacy)" },
  { value: "Survey (FNDDS)", label: "Survey (FNDDS)" },
  { value: "Branded", label: "Branded products" },
] as const;

export type UsdaDataType = (typeof USDA_DATA_TYPES)[number]["value"];

export const USDA_SORTS = [
  { value: "score", label: "Best match" },
  { value: "publishedDate", label: "Newest first" },
  { value: "description", label: "A–Z" },
] as const;

export type UsdaSort = (typeof USDA_SORTS)[number]["value"];

const DATA_TYPE_VALUES = new Set<string>(USDA_DATA_TYPES.map((t) => t.value));
const SORT_VALUES = new Set<string>(USDA_SORTS.map((t) => t.value));

/** Past this the body is not a food record — refuse before JSON.parse. */
const MAX_RESPONSE_CHARS = 5_000_000;

/** USDA FoodData Central is called directly from the browser. */
const USDA_BASE = "https://api.nal.usda.gov/fdc/v1";

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

/**
 * A single preview can search every ingredient, and the user often runs the
 * preview more than once. The save path then re-reads the detail record that
 * an import already fetched. Without a cache that is a fresh upstream
 * request each time — exactly how a key's quota disappears.
 *
 * This is deliberately a small in-process cache: successful answers only,
 * bounded, and short-lived. A cold cache still fails honestly.
 */
const USDA_CACHE_TTL_MS = 30 * 60_000;
const USDA_CACHE_MAX_ENTRIES = 100;

const searchCache = new Map<string, CacheRecord<UsdaFood[]>>();
const detailCache = new Map<string, CacheRecord<UsdaFood>>();

function readCache<T>(cache: Map<string, CacheRecord<T>>, key: string): T | null {
  const record = cache.get(key);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  // Re-insert so a hot entry is not evicted first.
  cache.delete(key);
  cache.set(key, record);
  return record.value;
}

function writeCache<T>(cache: Map<string, CacheRecord<T>>, key: string, value: T): void {
  cache.set(key, { value, expiresAt: Date.now() + USDA_CACHE_TTL_MS });
  while (cache.size > USDA_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Test hook: every test starts from a cold cache. */
export function resetUsdaCache(): void {
  searchCache.clear();
  detailCache.clear();
}

/** USDA answered with an HTTP error — never silently downgraded to "no results". */
export class UsdaHttpError extends Error {
  /** What the person sees; the raw status stays for the ledger. */
  public readonly publicMessage: string;

  constructor(public readonly status: number) {
    super(`USDA answered with HTTP ${status}.`);
    this.name = "UsdaHttpError";
    if (status === 429) {
      this.publicMessage =
        "USDA's rate limit was hit. Wait a minute, or use a different USDA key.";
    } else if (status === 401 || status === 403) {
      this.publicMessage =
        "USDA refused the request. Check your USDA key in Settings → Data sources.";
    } else if (status >= 500) {
      this.publicMessage = `USDA is having trouble (HTTP ${status}). Try again shortly.`;
    } else {
      this.publicMessage = `USDA answered with HTTP ${status}.`;
    }
  }
}

/**
 * Read and parse a response with a size cap. `res.json()` would buffer
 * whatever the endpoint sends first; reading the text lets us bound it
 * (security checklist: response size capped before parsing).
 */
async function readBoundedJson(res: Response): Promise<any> {
  const text = await res.text();
  // `.length` counts UTF-16 units rather than bytes — close enough to
  // bound the memory a hostile or broken endpoint can make us allocate.
  if (text.length > MAX_RESPONSE_CHARS) {
    throw new Error("The USDA response was too large.");
  }
  return JSON.parse(text);
}

export async function searchUsda(query: string, options: UsdaCallOptions = {}): Promise<UsdaFood[]> {
  const q = query.trim();
  if (!q) return [];
  const started = Date.now();
  const groupId = usdaGroupId(options);
  const purpose = options.purpose ?? "unknown";
  const log = (entry: Omit<UsdaLogInput, "entityType" | "entityId">): void =>
    logUsdaCall({ ...entry, entityType: options.entityType, entityId: options.entityId });
  const key = requireUsdaKey();
  const params = new URLSearchParams({
    query: q,
    pageSize: "12",
    api_key: key,
  });
  const dataType = (options.dataType ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => DATA_TYPE_VALUES.has(part))
    .join(",");
  if (dataType) params.set("dataType", dataType);
  const sortBy = SORT_VALUES.has(options.sortBy ?? "") ? options.sortBy! : "score";
  params.set("sortBy", sortBy);
  params.set("sortOrder", sortBy === "description" ? "asc" : "desc");
  const cacheKey = `${USDA_BASE}|search|${q.toLowerCase()}|${dataType}|${sortBy}`;
  const cached = readCache(searchCache, cacheKey);
  if (cached) {
    log({
      purpose,
      kind: "search",
      query: q,
      cache: "hit",
      network: false,
      status: "ok",
      latencyMs: Date.now() - started,
      resultCount: cached.length,
      requestGroupId: groupId,
    });
    return cached;
  }
  const url = `${USDA_BASE}/foods/search?${params.toString()}`;
  // Bounded: this runs inside recipe saves and searches — a stalled
  // connection must fail fast, not hang the request indefinitely.
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    log({
      purpose,
      kind: "search",
      query: q,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  if (!res.ok) {
    log({
      purpose,
      kind: "search",
      query: q,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: `HTTP ${res.status}`,
    });
    throw new UsdaHttpError(res.status);
  }
  let data: any;
  try {
    data = await readBoundedJson(res);
  } catch (error) {
    log({
      purpose,
      kind: "search",
      query: q,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  const foods = (data?.foods ?? []) as any[];
  const mapped = foods.map((f) => {
    const nutrients: Partial<Record<NutrientCode, number>> = {};
    for (const n of f.foodNutrients ?? []) {
      const code = USDA_NUTRIENT_MAP[n.nutrientId];
      if (code && typeof n.value === "number" && Number.isFinite(n.value)) {
        nutrients[code] = n.value;
      }
    }
    return {
      fdcId: f.fdcId,
      name: f.description ?? f.lowercaseDescription ?? `Food ${f.fdcId}`,
      brand: f.brandName,
      brandOwner: f.brandOwner,
      category: f.foodCategory,
      dataType: f.dataType,
      publishedDate: f.publishedDate,
      ingredients: typeof f.ingredients === "string" ? f.ingredients.slice(0, 500) : undefined,
      gtinUpc: f.gtinUpc,
      packageWeight: f.packageWeight,
      nutrients,
    };
  });
  writeCache(searchCache, cacheKey, mapped as UsdaFood[]);
  log({
    purpose,
    kind: "search",
    query: q,
    cache: "miss",
    network: true,
    status: "ok",
    latencyMs: Date.now() - started,
    resultCount: mapped.length,
    requestGroupId: groupId,
  });
  return mapped as UsdaFood[];
}

/**
 * Household measures from a USDA food-detail response.
 *
 * `foodPortions` rows carry a measure ("1 cup", "1 tbsp") and a
 * `gramWeight`, which is exactly a `Portion`. Rows without a weight, or
 * with "none" measures, are skipped — an unusable portion would break
 * conversion rather than help it.
 */
function mapUsdaPortions(f: any): { label: string; grams: number; source: string }[] {
  const rows = f.foodPortions ?? f.portions ?? [];
  const out: { label: string; grams: number; source: string }[] = [];
  for (const row of rows) {
    const grams = Number(row.gramWeight ?? row.gram_weight);
    if (!Number.isFinite(grams) || grams <= 0) continue;
    const measure = row.measureUnit?.name ?? row.measure_unit?.name ?? "";
    const description = row.portionDescription ?? row.portion_description ?? "";
    const amount = Number(row.amount);
    const label =
      (description && !/^none/i.test(description) ? description : "") ||
      (measure && !/^none$/i.test(measure)
        ? `${Number.isFinite(amount) && amount > 0 ? amount : 1} ${measure}`
        : "");
    if (!label) continue;
    out.push({ label, grams, source: "USDA household measure" });
  }
  return out;
}

export async function getUsdaFood(
  fdcId: number,
  options: Pick<UsdaCallOptions, "purpose" | "requestGroupId" | "entityType" | "entityId"> = {},
): Promise<UsdaFood | null> {
  // The id is spliced into the URL path below. The action layer validates
  // it too, but a non-integer here would be a path-injection vector, so
  // reject it before the request exists.
  if (!Number.isInteger(fdcId) || fdcId <= 0) {
    throw new Error("Invalid USDA food id.");
  }
  const started = Date.now();
  const groupId = usdaGroupId(options);
  const purpose = options.purpose ?? "unknown";
  const log = (entry: Omit<UsdaLogInput, "entityType" | "entityId">): void =>
    logUsdaCall({ ...entry, entityType: options.entityType, entityId: options.entityId });
  const base = USDA_BASE;
  const cacheKey = `${base}|food|${fdcId}`;
  const cached = readCache(detailCache, cacheKey);
  if (cached) {
    log({
      purpose,
      kind: "detail",
      fdcId,
      cache: "hit",
      network: false,
      status: "ok",
      latencyMs: Date.now() - started,
      resultCount: 1,
      requestGroupId: groupId,
    });
    return cached;
  }
  const key = requireUsdaKey();
  const url = `${base}/food/${fdcId}?api_key=${encodeURIComponent(key)}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    log({
      purpose,
      kind: "detail",
      fdcId,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  if (!res.ok) {
    log({
      purpose,
      kind: "detail",
      fdcId,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: `HTTP ${res.status}`,
    });
    throw new UsdaHttpError(res.status);
  }
  let f: any;
  try {
    f = await readBoundedJson(res);
  } catch (error) {
    log({
      purpose,
      kind: "detail",
      fdcId,
      cache: "miss",
      network: true,
      status: "failed",
      latencyMs: Date.now() - started,
      requestGroupId: groupId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  const nutrients: Partial<Record<NutrientCode, number>> = {};
  for (const n of f.foodNutrients ?? []) {
    const id = n.nutrient?.id ?? n.nutrientId;
    const code = USDA_NUTRIENT_MAP[id];
    if (code && typeof n.amount === "number" && Number.isFinite(n.amount)) {
      nutrients[code] = n.amount;
    }
  }
  const portions = mapUsdaPortions(f);
  const food: UsdaFood = {
    fdcId: f.fdcId,
    name: f.description ?? `Food ${f.fdcId}`,
    brand: f.brandName,
    brandOwner: f.brandOwner,
    category: f.foodCategory?.description ?? f.foodCategory,
    dataType: f.dataType,
    publishedDate: f.publishedDate,
    ingredients: typeof f.ingredients === "string" ? f.ingredients.slice(0, 500) : undefined,
    gtinUpc: f.gtinUpc,
    packageWeight: f.packageWeight,
    nutrients,
    portions: portions.length > 0 ? portions : undefined,
  };
  writeCache(detailCache, cacheKey, food);
  log({
    purpose,
    kind: "detail",
    fdcId,
    cache: "miss",
    network: true,
    status: "ok",
    latencyMs: Date.now() - started,
    resultCount: 1,
    requestGroupId: groupId,
  });
  return food;
}

/** Project a food record into the shared candidate shape (no network calls). */
export function usdaCandidate(food: UsdaFood): UsdaCandidate {
  const kcal = food.nutrients.ENERC_KCAL;
  return {
    fdcId: food.fdcId,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    ...(food.brandOwner ? { brandOwner: food.brandOwner } : {}),
    ...(food.category ? { category: food.category } : {}),
    ...(food.dataType ? { dataType: food.dataType } : {}),
    ...(food.publishedDate ? { publishedDate: food.publishedDate } : {}),
    ...(food.ingredients ? { ingredients: food.ingredients } : {}),
    ...(food.gtinUpc ? { gtinUpc: food.gtinUpc } : {}),
    ...(food.packageWeight ? { packageWeight: food.packageWeight } : {}),
    kcalPer100g: typeof kcal === "number" && Number.isFinite(kcal) ? Math.round(kcal) : null,
    nutrientCount: Object.keys(food.nutrients).length,
  };
}

export function usdaToInput(food: UsdaFood): CapturedFoodInput {
  const USDA_TYPES: Record<string, string> = {
    Foundation: "foundation",
    "SR Legacy": "sr_legacy",
    "Survey (FNDDS)": "fndds",
    Branded: "branded",
  };
  return {
    name: food.brand ? `${food.name} (${food.brand})` : food.name,
    aliases: food.brand ? [food.brand] : [],
    category: food.category || "Custom",
    // Reference and survey records are not branded products; calling them
    // "branded" mislabelled accurate USDA data in the saved food library.
    kind: food.dataType === "Branded" ? "branded" : "raw",
    state: "raw",
    basis: "per_100g",
    source: "usda",
    sourceCode: String(food.fdcId),
    sourceKind: (food.dataType && USDA_TYPES[food.dataType]) ?? null,
    sourcePublished: food.publishedDate ?? null,
    nutrients: food.nutrients,
    portions: food.portions,
  };
}
