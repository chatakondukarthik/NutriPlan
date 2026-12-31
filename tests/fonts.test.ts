import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FONT_FILE_EXTENSIONS,
  FONT_ROLE_IDS,
  FONT_ROLE_INFO,
  MAX_FONT_FILE_BYTES,
  MAX_FONT_LIBRARY_BYTES,
  checkFontFile,
  createDefaultFontSelections,
  cssFontValue,
  cssString,
  detectFontFormat,
  fontDisplayNameFromFile,
  fontFileExtension,
  fontStorageErrorMessage,
  formatFontBytes,
  importedFontFamily,
  isRoleDefaultSelection,
  isValidFontId,
  isValidLocalFamily,
  localFontAvailable,
  newImportedFontId,
  normalizeFontSelection,
  parseFontSelection,
  previewFontFamily,
  rolesUsingImportedFont,
  sameFontSelection,
  sanitizeFileName,
  sanitizeLocalFamily,
  selectionForAllRoles,
  selectionLabel,
  selectionSourceLabel,
  serializeFontSelection,
  validateFontFileMeta,
  type FontSelections,
} from "@/lib/fonts";

/**
 * Typography roles, selections and file validation.
 *
 * Everything that reaches a CSS custom property or the browser font engine
 * passes through these helpers. The tests pin the unsafe inputs (control
 * characters, quotes, backslashes, oversized or spoofed files) as well as the
 * happy path, because a font name is a tiny string with a long reach.
 */

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function bytesOf(...values: number[]): Uint8Array {
  return new Uint8Array(values);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("font roles", () => {
  it("defines four independent roles with their own tokens and keys", () => {
    expect(FONT_ROLE_IDS).toEqual(["display", "body", "ledger", "mono"]);
    const cssVars = new Set(FONT_ROLE_IDS.map((role) => FONT_ROLE_INFO[role].cssVar));
    const storageKeys = new Set(FONT_ROLE_IDS.map((role) => FONT_ROLE_INFO[role].storageKey));
    expect(cssVars.size).toBe(4);
    expect(storageKeys.size).toBe(4);
    expect(FONT_ROLE_INFO.mono.cssVar).toBe("--ff-mono");
    expect(FONT_ROLE_INFO.mono.storageKey).toBe("np_font_mono");
    expect(FONT_ROLE_INFO.display.defaultName).toBe("Fraunces");
    expect(FONT_ROLE_INFO.body.defaultName).toBe("Instrument Sans");
    expect(FONT_ROLE_INFO.ledger.defaultName).toBe("Space Mono");
  });

  it("starts every role on its bundled default", () => {
    const selections = createDefaultFontSelections();
    for (const role of FONT_ROLE_IDS) {
      expect(selections[role]).toEqual({ kind: "bundled" });
    }
  });
});

describe("selection storage format", () => {
  it("round-trips bundled, bundled-role, installed and imported selections", () => {
    expect(serializeFontSelection({ kind: "bundled" })).toBeNull();
    expect(parseFontSelection(null)).toEqual({ kind: "bundled" });

    const bundledRole = { kind: "bundled" as const, role: "display" as const };
    expect(serializeFontSelection(bundledRole)).toBe("bundled:display");
    expect(parseFontSelection("bundled:display")).toEqual(bundledRole);

    const local = { kind: "local" as const, family: "Iowan Old Style" };
    expect(serializeFontSelection(local)).toBe("local:Iowan Old Style");
    expect(parseFontSelection("local:Iowan Old Style")).toEqual(local);

    const imported = { kind: "imported" as const, id: "f-abc123" };
    expect(serializeFontSelection(imported)).toBe("imported:f-abc123");
    expect(parseFontSelection("imported:f-abc123")).toEqual(imported);
  });

  it("ignores unknown or malformed stored values", () => {
    for (const raw of [
      "",
      "bundled",
      "bundled:",
      "bundled:unknown",
      "bundled:__proto__",
      "local:",
      "local:   ",
      "local:bad\u0000name",
      "imported:",
      "imported:has spaces",
      "imported:../path",
      "local:" + "a".repeat(121),
    ]) {
      expect(parseFontSelection(raw), raw).toEqual({ kind: "bundled" });
    }
  });

  it("normalizes selections before saving", () => {
    expect(normalizeFontSelection({ kind: "local", family: "  Georgia  " })).toEqual({
      kind: "local",
      family: "Georgia",
    });
    expect(normalizeFontSelection({ kind: "local", family: "   " })).toEqual({
      kind: "bundled",
    });
    expect(normalizeFontSelection({ kind: "imported", id: "bad id" })).toEqual({
      kind: "bundled",
    });
    expect(normalizeFontSelection({ kind: "bundled", role: "body" })).toEqual({
      kind: "bundled",
      role: "body",
    });
    expect(
      normalizeFontSelection({ kind: "bundled", role: "bogus" as never }),
    ).toEqual({ kind: "bundled" });
  });

  it("compares selections structurally", () => {
    expect(sameFontSelection({ kind: "bundled" }, { kind: "bundled" })).toBe(true);
    expect(
      sameFontSelection({ kind: "bundled" }, { kind: "bundled", role: "display" }),
    ).toBe(false);
    expect(
      sameFontSelection(
        { kind: "bundled", role: "display" },
        { kind: "bundled", role: "display" },
      ),
    ).toBe(true);
    expect(
      sameFontSelection({ kind: "local", family: "Georgia" }, { kind: "local", family: "Georgia" }),
    ).toBe(true);
    expect(
      sameFontSelection({ kind: "local", family: "Georgia" }, { kind: "local", family: "Menlo" }),
    ).toBe(false);
    expect(
      sameFontSelection({ kind: "imported", id: "f-1" }, { kind: "imported", id: "f-2" }),
    ).toBe(false);
  });

  it("reports roles that depend on an imported font", () => {
    const selections: FontSelections = {
      display: { kind: "imported", id: "f-1" },
      body: { kind: "local", family: "Georgia" },
      ledger: { kind: "imported", id: "f-1" },
      mono: { kind: "imported", id: "f-2" },
    };
    expect(rolesUsingImportedFont(selections, "f-1")).toEqual(["display", "ledger"]);
    expect(rolesUsingImportedFont(selections, "f-2")).toEqual(["mono"]);
    expect(rolesUsingImportedFont(selections, "f-3")).toEqual([]);
  });

  it("labels selections for settings and the picker", () => {
    const library = [{ id: "f-1", name: "My Display" }];
    expect(selectionLabel("display", { kind: "bundled" }, library)).toBe("Fraunces");
    expect(selectionLabel("body", { kind: "bundled", role: "display" }, library)).toBe("Fraunces");
    expect(selectionLabel("body", { kind: "bundled", role: "body" }, library)).toBe(
      "Instrument Sans",
    );
    expect(selectionLabel("body", { kind: "local", family: "Georgia" }, library)).toBe("Georgia");
    expect(selectionLabel("ledger", { kind: "imported", id: "f-1" }, library)).toBe(
      "My Display",
    );
    expect(selectionLabel("ledger", { kind: "imported", id: "f-missing" }, library)).toBe(
      "Imported font",
    );
    expect(selectionSourceLabel({ kind: "bundled" })).toBe("Bundled");
    expect(selectionSourceLabel({ kind: "bundled", role: "display" })).toBe("Bundled");
    expect(selectionSourceLabel({ kind: "local", family: "Georgia" })).toBe("Installed");
    expect(selectionSourceLabel({ kind: "imported", id: "f-1" })).toBe("Imported");
  });

  it("borrows bundled role defaults without treating them as resets", () => {
    expect(isRoleDefaultSelection("body", { kind: "bundled" })).toBe(true);
    expect(isRoleDefaultSelection("body", { kind: "bundled", role: "body" })).toBe(true);
    expect(isRoleDefaultSelection("body", { kind: "bundled", role: "display" })).toBe(false);
    expect(isRoleDefaultSelection("body", { kind: "local", family: "Georgia" })).toBe(false);

    expect(selectionForAllRoles("body", { kind: "bundled" })).toEqual({
      kind: "bundled",
      role: "body",
    });
    expect(selectionForAllRoles("body", { kind: "bundled", role: "display" })).toEqual({
      kind: "bundled",
      role: "display",
    });
    expect(selectionForAllRoles("body", { kind: "local", family: "Georgia" })).toEqual({
      kind: "local",
      family: "Georgia",
    });
  });

  it("validates local family names and font ids", () => {
    expect(sanitizeLocalFamily("  Noto Sans  ")).toBe("Noto Sans");
    expect(sanitizeLocalFamily("A".repeat(120))).toBe("A".repeat(120));
    expect(sanitizeLocalFamily("A".repeat(121))).toBeNull();
    expect(sanitizeLocalFamily("line\nbreak")).toBeNull();
    expect(isValidLocalFamily("Georgia")).toBe(true);
    expect(isValidLocalFamily(" ")).toBe(false);

    expect(isValidFontId("f-abc_123")).toBe(true);
    expect(isValidFontId("")).toBe(false);
    expect(isValidFontId("f/abc")).toBe(false);
    expect(isValidFontId("a".repeat(81))).toBe(false);
    expect(importedFontFamily("f-1")).toBe("npfont-f-1");
  });
});

describe("CSS values", () => {
  it("quotes and escapes family names for CSS", () => {
    expect(cssString("Georgia")).toBe('"Georgia"');
    expect(cssString('Bad "Quote"')).toBe('"Bad \\"Quote\\""');
    expect(cssString("Back\\slash")).toBe('"Back\\\\slash"');
  });

  it("leaves bundled roles on the stylesheet default", () => {
    expect(cssFontValue("display", { kind: "bundled" })).toBeNull();
    expect(cssFontValue("display", { kind: "bundled", role: "display" })).toBeNull();
  });

  it("borrows another role's bundled default stack", () => {
    expect(cssFontValue("body", { kind: "bundled", role: "display" })).toBe(
      "var(--ff-default-display)",
    );
    expect(cssFontValue("mono", { kind: "bundled", role: "ledger" })).toBe(
      "var(--ff-default-ledger)",
    );
  });

  it("appends the bundled default stack after a custom face", () => {
    expect(cssFontValue("display", { kind: "local", family: "Georgia" })).toBe(
      '"Georgia", var(--ff-default-display)',
    );
    expect(cssFontValue("mono", { kind: "imported", id: "f-1" })).toBe(
      '"npfont-f-1", var(--ff-default-mono)',
    );
  });

  it("builds an inline preview fallback list", () => {
    expect(previewFontFamily("body", '"Georgia"')).toBe(
      '"Georgia", var(--ff-default-sans)',
    );
  });
});

describe("installed font validation", () => {
  it("checks a local family through the FontFace API", async () => {
    const load = vi.fn().mockResolvedValue(undefined);
    const constructed: Array<{ family: string; source: string }> = [];
    class FakeFontFace {
      constructor(family: string, source: string) {
        constructed.push({ family, source });
      }
      async load() {
        return load();
      }
    }
    vi.stubGlobal("FontFace", FakeFontFace);

    await expect(localFontAvailable("  Georgia  ")).resolves.toBe(true);
    expect(constructed).toEqual([
      { family: "NutriPlan Local Font Check", source: 'local("Georgia")' },
    ]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("rejects a family the browser cannot find", async () => {
    class FakeFontFace {
      async load(): Promise<FontFace> {
        throw new Error("not found");
      }
    }
    vi.stubGlobal("FontFace", FakeFontFace);

    await expect(localFontAvailable("No Such Font")).resolves.toBe(false);
    await expect(localFontAvailable("   ")).resolves.toBe(false);
  });

  it("accepts a sanitized name when FontFace is unavailable", async () => {
    vi.stubGlobal("FontFace", undefined);
    await expect(localFontAvailable("Georgia")).resolves.toBe(true);
  });
});

describe("imported font validation", () => {
  it("accepts only the four supported extensions", () => {
    expect(FONT_FILE_EXTENSIONS).toEqual([".woff2", ".woff", ".ttf", ".otf"]);
    expect(fontFileExtension("Family.WOFF2")).toBe(".woff2");
    expect(fontFileExtension("Family")).toBe("");
    expect(validateFontFileMeta("Family.woff2", 100)).toBeNull();
    expect(validateFontFileMeta("Family.TTF", 100)).toBeNull();
    for (const name of ["Family.eot", "Family.svg", "Family.ttc", "Family.zip", "Family.css"]) {
      expect(validateFontFileMeta(name, 100), name).toMatch(/Unsupported file type/);
    }
  });

  it("rejects empty and oversized files", () => {
    expect(validateFontFileMeta("Family.woff2", 0)).toMatch(/empty/);
    expect(validateFontFileMeta("Family.woff2", -1)).toMatch(/empty/);
    expect(validateFontFileMeta("Family.woff2", MAX_FONT_FILE_BYTES)).toBeNull();
    expect(validateFontFileMeta("Family.woff2", MAX_FONT_FILE_BYTES + 1)).toMatch(/25 MB/);
    expect(MAX_FONT_LIBRARY_BYTES).toBe(100 * 1024 * 1024);
  });

  it("detects format signatures", () => {
    expect(detectFontFormat(ascii("wOF2"))).toBe("woff2");
    expect(detectFontFormat(ascii("wOFF"))).toBe("woff");
    expect(detectFontFormat(ascii("OTTO"))).toBe("otf");
    expect(detectFontFormat(bytesOf(0x00, 0x01, 0x00, 0x00))).toBe("ttf");
    expect(detectFontFormat(ascii("true"))).toBe("ttf");
    expect(detectFontFormat(ascii("ttcf"))).toBeNull();
    expect(detectFontFormat(bytesOf(0x77, 0x4f))).toBeNull();
    expect(detectFontFormat(new Uint8Array())).toBeNull();
  });

  it("checks extension before bytes and rejects spoofed files", () => {
    expect(checkFontFile("Family.woff2", ascii("wOF2rest"))).toEqual({
      ok: true,
      format: "woff2",
    });
    expect(checkFontFile("Family.otf", ascii("OTTOrest"))).toEqual({
      ok: true,
      format: "otf",
    });
    expect(checkFontFile("Family.txt", ascii("wOF2rest"))).toEqual({
      ok: false,
      error: expect.stringMatching(/Unsupported file type/),
    });
    expect(checkFontFile("Family.woff2", ascii("not a font"))).toEqual({
      ok: false,
      error: expect.stringMatching(/does not look like a valid/),
    });
    expect(checkFontFile("Family.ttf", new Uint8Array())).toEqual({
      ok: false,
      error: "That file is empty.",
    });
  });

  it("derives a safe display name from the uploaded filename", () => {
    expect(fontDisplayNameFromFile("My Font-Bold.woff2")).toBe("My Font-Bold");
    expect(fontDisplayNameFromFile("  weird\tname .ttf")).toBe("weird name");
    expect(fontDisplayNameFromFile(".woff2")).toBe("Imported font");
    expect(fontDisplayNameFromFile("   .woff2")).toBe("Imported font");
    expect(fontDisplayNameFromFile(`${"a".repeat(120)}.woff2`)).toHaveLength(80);
  });

  it("sanitizes stored filenames", () => {
    expect(sanitizeFileName(" font\u0000.woff2 ")).toBe("font.woff2");
    expect(sanitizeFileName("")).toBe("font");
    expect(sanitizeFileName(`${"a".repeat(200)}.woff2`)).toHaveLength(160);
  });

  it("generates valid, distinct imported font ids", () => {
    const first = newImportedFontId();
    const second = newImportedFontId();
    expect(isValidFontId(first)).toBe(true);
    expect(isValidFontId(second)).toBe(true);
    expect(first).not.toBe(second);

    vi.stubGlobal("crypto", { randomUUID: () => "12345678-1234-1234-1234-123456789012" });
    expect(newImportedFontId()).toBe("f-12345678123412341234");

    vi.stubGlobal("crypto", undefined);
    expect(isValidFontId(newImportedFontId())).toBe(true);
  });
});

describe("formatting and storage errors", () => {
  it("formats byte counts for the library rows", () => {
    expect(formatFontBytes(0)).toBe("0 B");
    expect(formatFontBytes(1023)).toBe("1023 B");
    expect(formatFontBytes(1024)).toBe("1.0 KB");
    expect(formatFontBytes(1536)).toBe("1.5 KB");
    expect(formatFontBytes(150 * 1024)).toBe("150 KB");
    expect(formatFontBytes(1024 * 1024)).toBe("1.0 MB");
    expect(formatFontBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });

  it("turns storage failures into useful guidance", () => {
    expect(fontStorageErrorMessage({ name: "QuotaExceededError" })).toMatch(/out of storage/);
    expect(fontStorageErrorMessage(new Error("quota reached"))).toMatch(/out of storage/);
    expect(fontStorageErrorMessage(new Error("IndexedDB blocked"))).toMatch(/blocked its local font/);
    expect(fontStorageErrorMessage(new Error("database closed"))).toMatch(/blocked its local font/);
    expect(fontStorageErrorMessage(new Error("something else"))).toMatch(/could not be saved/);
    expect(fontStorageErrorMessage(null)).toMatch(/could not be saved/);
  });
});
