/**
 * Token-bucket rate limits for actions that spend upstream quota or hold a
 * request open.
 *
 * The AI layer has a daily budget; USDA and Open Food Facts have none, and a
 * rapid loop can drain a provider key or tie up sequential 10-second calls.
 * A bucket is cheap to keep in memory and only trips when this tab is looping.
 *
 * This is a courtesy, not a security boundary: the code runs in the user's
 * browser and anyone can run their own build. It keeps an accidental loop
 * from consuming the user's provider quota.
 */

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimit {
  ok: boolean;
  /** Seconds until a token is available again. */
  retryAfter?: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimit {
  const now = Date.now();
  const refill = ((now - (buckets.get(key)?.updatedAt ?? now)) / windowMs) * limit;
  const bucket = buckets.get(key) ?? { tokens: limit, updatedAt: now };
  bucket.tokens = Math.min(limit, bucket.tokens + (buckets.get(key) ? refill : 0));
  bucket.updatedAt = now;

  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    const waitMs = ((1 - bucket.tokens) / limit) * windowMs;
    return { ok: false, retryAfter: Math.max(1, Math.ceil(waitMs / 1000)) };
  }
  bucket.tokens -= 1;
  buckets.set(key, bucket);
  return { ok: true };
}

/** Test seam. */
export function resetRateLimits(): void {
  buckets.clear();
}
