import { describe, expect, it } from "vitest";
import {
  cleanNote,
  cleanOriginalPrompt,
  MAX_NOTE_LENGTH,
  MAX_ORIGINAL_PROMPT_LENGTH,
} from "@/lib/notes";

/**
 * Notes are optional, bounded and text-only. Every writer (editor, AI,
 * fragments, saves) funnels through cleanNote so one long paste cannot
 * bloat a snapshot.
 */
describe("cleanNote", () => {
  it("caps at 1000 characters", () => {
    expect(MAX_NOTE_LENGTH).toBe(1000);
    expect(cleanNote("x".repeat(1500))).toHaveLength(1000);
    expect(cleanNote("x".repeat(1000))).toHaveLength(1000);
  });

  it("trims and drops anything empty or non-textual", () => {
    expect(cleanNote("  whip to a ribbon  ")).toBe("whip to a ribbon");
    expect(cleanNote("")).toBeUndefined();
    expect(cleanNote("   \n  ")).toBeUndefined();
    expect(cleanNote(undefined)).toBeUndefined();
    expect(cleanNote(null)).toBeUndefined();
    expect(cleanNote(42)).toBeUndefined();
    expect(cleanNote({ text: "hi" })).toBeUndefined();
  });

  it("keeps inner newlines", () => {
    expect(cleanNote("line one\nline two")).toBe("line one\nline two");
  });
});

describe("cleanOriginalPrompt", () => {
  it("caps at the request limit and preserves inner newlines", () => {
    expect(MAX_ORIGINAL_PROMPT_LENGTH).toBe(8000);
    expect(cleanOriginalPrompt("x".repeat(9000))).toHaveLength(8000);
    expect(cleanOriginalPrompt("line one\nline two")).toBe("line one\nline two");
  });

  it("trims and drops anything empty or non-textual", () => {
    expect(cleanOriginalPrompt("  two fried eggs  ")).toBe("two fried eggs");
    expect(cleanOriginalPrompt("")).toBeUndefined();
    expect(cleanOriginalPrompt("   \n  ")).toBeUndefined();
    expect(cleanOriginalPrompt(42)).toBeUndefined();
    expect(cleanOriginalPrompt({ text: "hi" })).toBeUndefined();
  });
});
