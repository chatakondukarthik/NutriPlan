// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUsdaReceipt,
  readUsdaReceipt,
  resetUsdaReceiptKeyForTests,
} from "@/lib/food-sources/usda-receipt";
import type { UsdaFood } from "@/lib/food-sources/usda";

/**
 * A reviewed USDA detail is handed back through the browser as an opaque
 * token into a short-lived local cache. The save path can still tell "this
 * detail came from the USDA call I made moments ago" from numbers the model
 * invented, and an unknown or expired token simply falls back to a network
 * read. There is no server key to protect any more.
 */

const detail: UsdaFood = {
  fdcId: 1001,
  name: "Water, plain",
  dataType: "Foundation",
  nutrients: { ENERC_KCAL: 0 },
  portions: [{ label: "1 cup", grams: 237, source: "USDA" }],
};

beforeEach(() => {
  resetUsdaReceiptKeyForTests();
});

describe("USDA review receipts", () => {
  it("round-trips a detail record fetched by this browser", () => {
    expect(readUsdaReceipt(createUsdaReceipt(detail), detail.fdcId)).toEqual(detail);
  });

  it("refuses a token for a different food id", () => {
    expect(readUsdaReceipt(createUsdaReceipt(detail), 1002)).toBeNull();
  });

  it("refuses a tampered or malformed token", () => {
    const token = createUsdaReceipt(detail);
    expect(readUsdaReceipt(`${token.slice(0, -1)}x`, detail.fdcId)).toBeNull();
    expect(readUsdaReceipt(`${token}.extra`, detail.fdcId)).toBeNull();
    expect(readUsdaReceipt("local.not-a-real-token", detail.fdcId)).toBeNull();
    expect(readUsdaReceipt(42, detail.fdcId)).toBeNull();
  });

  it("expires after six hours", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));
      const token = createUsdaReceipt(detail);
      expect(readUsdaReceipt(token, detail.fdcId)).toEqual(detail);
      vi.setSystemTime(new Date("2026-02-01T06:01:00Z"));
      expect(readUsdaReceipt(token, detail.fdcId)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a stored record that does not match the requested id", () => {
    const token = createUsdaReceipt(detail);
    const raw = JSON.parse(localStorage.getItem("nutriplan.usdaReceipts") ?? "{}");
    raw[token].food.fdcId = 2002;
    localStorage.setItem("nutriplan.usdaReceipts", JSON.stringify(raw));
    expect(readUsdaReceipt(token, detail.fdcId)).toBeNull();
  });
});
