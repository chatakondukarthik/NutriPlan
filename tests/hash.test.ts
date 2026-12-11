import { describe, expect, it } from "vitest";
import { hashString } from "@/lib/hash";

/**
 * This hash is for cache keys and React remount keys, not security.
 *
 * The property that matters is stability: the same string must produce the
 * same key across renders and tabs, and nearby strings should not collide in
 * ordinary use. It must not throw on empty or non-ASCII input.
 */
describe("hashString", () => {
  it("is stable for the same value", () => {
    expect(hashString("nutriplan")).toBe(hashString("nutriplan"));
  });

  it("changes when one character changes", () => {
    expect(hashString("paneer")).not.toBe(hashString("paneef"));
  });

  it("handles empty and non-ASCII strings", () => {
    expect(hashString("")).toMatch(/^[0-9a-f]{16}$/);
    expect(hashString("पनीर")).toMatch(/^[0-9a-f]{16}$/);
    expect(hashString("पनीर")).not.toBe(hashString("paneer"));
  });

  it("returns a fixed-width hex key", () => {
    for (const value of ["a", "katori", "2026-12-10", "1 medium"]) {
      expect(hashString(value)).toMatch(/^[0-9a-f]{16}$/);
    }
  });
});
