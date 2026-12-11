import { describe, expect, it } from "vitest";
import {
  ACCENTS,
  DEFAULT_THEME,
  parseThemeSettings,
  THEME_MODES,
  type ThemeSettings,
} from "@/lib/theme";

/** The cookie parser is the server-render seam: every field needs a pin. */
describe("parseThemeSettings", () => {
  it("defaults every field when no cookies are present", () => {
    expect(parseThemeSettings({})).toEqual(DEFAULT_THEME);
  });

  it.each(THEME_MODES)("round-trips the %s mode", (mode) => {
    expect(parseThemeSettings({ mode }).mode).toBe(mode);
  });

  it.each(ACCENTS)("round-trips the %s accent", (accent) => {
    expect(parseThemeSettings({ accent }).accent).toBe(accent);
  });

  it("falls back on unknown modes and accents instead of trusting the cookie", () => {
    expect(parseThemeSettings({ mode: "banana" }).mode).toBe(DEFAULT_THEME.mode);
    expect(parseThemeSettings({ accent: "banana" }).accent).toBe(DEFAULT_THEME.accent);
    expect(parseThemeSettings({ mode: null, accent: null })).toMatchObject({
      mode: DEFAULT_THEME.mode,
      accent: DEFAULT_THEME.accent,
    });
  });

  it.each(["motion", "sound", "transition"] as const)(
    "treats %s as off only when the cookie is exactly 'off'",
    (field) => {
      const on: ThemeSettings = parseThemeSettings({ [field]: "on" });
      const off: ThemeSettings = parseThemeSettings({ [field]: "off" });
      const arbitrary: ThemeSettings = parseThemeSettings({ [field]: "banana" });
      const missing: ThemeSettings = parseThemeSettings({ [field]: null });

      expect(on[field]).toBe(true);
      expect(off[field]).toBe(false);
      expect(arbitrary[field]).toBe(true);
      expect(missing[field]).toBe(DEFAULT_THEME[field]);
    },
  );

  it("keeps the Chef's transition cases explicit", () => {
    expect(parseThemeSettings({ transition: "off" }).transition).toBe(false);
    expect(parseThemeSettings({ transition: "on" }).transition).toBe(true);
    expect(parseThemeSettings({ transition: "banana" }).transition).toBe(true);
  });
});
