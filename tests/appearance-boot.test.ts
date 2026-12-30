import { describe, expect, it } from "vitest";
import { APPEARANCE_BOOT } from "@/lib/appearance-boot";

/**
 * The boot script runs before React and before the stylesheet settles.
 * It must apply valid stored preferences without throwing, and it must refuse
 * anything that could break the inline custom-property syntax.
 */

function makeStorage(values: Record<string, string>) {
  return {
    getItem(key: string) {
      if (key === "throws") throw new Error("blocked");
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key]! : null;
    },
  };
}

function makeRoot() {
  const properties = new Map<string, string>();
  return {
    dataset: {} as Record<string, string>,
    style: {
      setProperty(name: string, value: string) {
        properties.set(name, value);
      },
      getPropertyValue(name: string) {
        return properties.get(name) ?? "";
      },
      properties,
    },
  };
}

function runBoot(
  storageValues: Record<string, string>,
  options: { storageThrows?: boolean; documentThrows?: boolean } = {},
) {
  const storage = options.storageThrows
    ? {
        getItem() {
          throw new Error("blocked");
        },
      }
    : makeStorage(storageValues);
  const root = makeRoot();
  const document = options.documentThrows
    ? undefined
    : { documentElement: root };
  const execute = new Function("localStorage", "document", APPEARANCE_BOOT) as (
    storage: unknown,
    document: unknown,
  ) => void;
  expect(() => execute(storage, document)).not.toThrow();
  return root;
}

describe("APPEARANCE_BOOT", () => {
  it("defaults the data attributes when storage is empty", () => {
    const root = runBoot({});
    expect(root.dataset).toEqual({
      theme: "system",
      accent: "forest",
      motion: "on",
      sound: "on",
    });
    expect(root.style.properties.size).toBe(0);
  });

  it("applies stored theme values and ignores invalid ones", () => {
    const root = runBoot({
      np_theme: "dark",
      np_accent: "plum",
      np_motion: "off",
      np_sound: "off",
    });
    expect(root.dataset).toEqual({
      theme: "dark",
      accent: "plum",
      motion: "off",
      sound: "off",
    });

    const invalid = runBoot({
      np_theme: "sepia",
      np_accent: "neon",
      np_motion: "maybe",
      np_sound: "loud",
    });
    expect(invalid.dataset).toEqual({
      theme: "system",
      accent: "forest",
      motion: "on",
      sound: "on",
    });
  });

  it("sets only the roles that have a custom font", () => {
    const root = runBoot({
      np_font_display: "local:Georgia",
      np_font_mono: "imported:f-abc123",
    });
    expect(root.style.getPropertyValue("--ff-display")).toBe(
      '"Georgia", var(--ff-default-display)',
    );
    expect(root.style.getPropertyValue("--ff-mono")).toBe(
      '"npfont-f-abc123", var(--ff-default-mono)',
    );
    expect(root.style.getPropertyValue("--ff-sans")).toBe("");
    expect(root.style.getPropertyValue("--ff-ledger")).toBe("");
  });

  it("quotes and escapes local family names", () => {
    const root = runBoot({
      np_font_body: 'local:My "Quoted" \\ Family',
    });
    expect(root.style.getPropertyValue("--ff-sans")).toBe(
      '"My \\"Quoted\\" \\\\ Family", var(--ff-default-sans)',
    );
  });

  it("borrows another role's bundled default before first paint", () => {
    const root = runBoot({
      np_font_display: "bundled:display",
      np_font_body: "bundled:display",
      np_font_ledger: "bundled:ledger",
      np_font_mono: "bundled:ledger",
    });
    expect(root.style.getPropertyValue("--ff-display")).toBe("");
    expect(root.style.getPropertyValue("--ff-sans")).toBe("var(--ff-default-display)");
    expect(root.style.getPropertyValue("--ff-ledger")).toBe("");
    expect(root.style.getPropertyValue("--ff-mono")).toBe("var(--ff-default-ledger)");
  });

  it("refuses malformed font values instead of writing them", () => {
    const root = runBoot({
      np_font_display: "local:",
      np_font_body: "local:   ",
      np_font_ledger: "local:bad\u0000name",
      np_font_mono: "imported:bad id",
    });
    expect(root.style.properties.size).toBe(0);

    const badBundled = runBoot({
      np_font_display: "bundled:",
      np_font_body: "bundled:unknown",
      np_font_ledger: "bundled:__proto__",
      np_font_mono: "bundled:constructor",
    });
    expect(badBundled.style.properties.size).toBe(0);
  });

  it("does not throw when storage or the document is blocked", () => {
    const storageFallback = runBoot({}, { storageThrows: true });
    expect(storageFallback.dataset).toEqual({});
    expect(storageFallback.style.properties.size).toBe(0);

    const documentBlocked = runBoot({ np_theme: "dark" }, { documentThrows: true });
    expect(documentBlocked.dataset).toEqual({});

    expect(() =>
      new Function("localStorage", "document", APPEARANCE_BOOT)(
        makeStorage({ np_theme: "light" }),
        {},
      ),
    ).not.toThrow();
  });
});
