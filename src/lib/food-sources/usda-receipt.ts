import { randomUUID } from "@/lib/random";
import type { UsdaFood } from "@/lib/food-sources/usda";

/**
 * A short-lived receipt for a USDA detail that was just fetched.
 *
 * The server version signed the record with a private HMAC key so a client
 * could not invent nutrition values between the preview and the save. There
 * is no server now, and the database belongs to the same person making the
 * claim, so cryptography would only be ceremony. The receipt is instead an
 * opaque token into a `localStorage` cache: the save path can still tell
 * "this detail came from the USDA call I made moments ago" from "the model
 * made these numbers up", and it expires.
 */

const RECEIPT_TTL_MS = 6 * 60 * 60_000;
export const MAX_USDA_RECEIPT_CHARS = 20_000;
const STORE_KEY = "nutriplan.usdaReceipts";
const MAX_RECEIPTS = 100;

interface ReceiptPayload {
  fdcId: number;
  food: UsdaFood;
  exp: number;
}

type ReceiptStore = Record<string, ReceiptPayload>;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStore(): ReceiptStore {
  try {
    const raw = storage()?.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as ReceiptStore;
  } catch {
    return {};
  }
}

function writeStore(store: ReceiptStore): void {
  const entries = Object.entries(store)
    .filter(([, value]) => value && typeof value.exp === "number" && value.exp > Date.now())
    .slice(-MAX_RECEIPTS);
  storage()?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(entries)));
}

function isUsdaFood(value: unknown, fdcId: number): value is UsdaFood {
  if (!value || typeof value !== "object") return false;
  const food = value as Partial<UsdaFood>;
  if (food.fdcId !== fdcId || typeof food.name !== "string" || !food.name.trim()) return false;
  if (food.name.length > 200) return false;
  if (!food.nutrients || typeof food.nutrients !== "object" || Array.isArray(food.nutrients)) return false;
  for (const value of Object.values(food.nutrients)) {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
  }
  if (food.portions !== undefined) {
    if (!Array.isArray(food.portions) || food.portions.length > 50) return false;
    for (const portion of food.portions) {
      if (
        !portion ||
        typeof portion.label !== "string" ||
        typeof portion.grams !== "number" ||
        !Number.isFinite(portion.grams) ||
        typeof portion.source !== "string"
      ) {
        return false;
      }
    }
  }
  for (const field of [
    "brand",
    "brandOwner",
    "category",
    "dataType",
    "publishedDate",
    "ingredients",
    "gtinUpc",
    "packageWeight",
  ] as const) {
    if (food[field] !== undefined && typeof food[field] !== "string") return false;
  }
  return true;
}

/** Store a detail record and return the token that refers to it. */
export function createUsdaReceipt(food: UsdaFood): string {
  const token = `local.${randomUUID()}`;
  const store = readStore();
  store[token] = { fdcId: food.fdcId, food, exp: Date.now() + RECEIPT_TTL_MS };
  writeStore(store);
  return token;
}

/**
 * Verify a returned token. A bad or expired token is never an error the user
 * has to fix: the caller falls back to the authoritative network read.
 */
export function readUsdaReceipt(token: unknown, fdcId: number): UsdaFood | null {
  if (typeof token !== "string" || !token || token.length > MAX_USDA_RECEIPT_CHARS) return null;
  if (!token.startsWith("local.")) return null;
  const entry = readStore()[token];
  if (!entry || entry.exp <= Date.now() || entry.fdcId !== fdcId) return null;
  return isUsdaFood(entry.food, fdcId) ? entry.food : null;
}

export function resetUsdaReceiptKeyForTests(): void {
  try {
    storage()?.removeItem(STORE_KEY);
  } catch {
    // No storage in this environment.
  }
}
