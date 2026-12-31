import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FontProvider } from "@/components/font-provider";
import { ThemeSettingsPanel } from "@/components/theme-settings";
import { ThemeProvider } from "@/components/theme-provider";
import { TypefaceSettings } from "@/components/typeface-settings";
import { DEFAULT_THEME } from "@/lib/theme";

interface StoredFont {
  meta: {
    id: string;
    name: string;
    fileName: string;
    format: "woff2" | "woff" | "ttf" | "otf";
    size: number;
    importedAt: string;
  };
  bytes: ArrayBuffer;
}

const fontStore = vi.hoisted(() => ({
  entries: new Map<string, StoredFont>(),
  listError: null as Error | null,
  saveError: null as Error | null,
  deleteError: null as Error | null,
  saves: [] as StoredFont["meta"][],
  deletes: [] as string[],
  byteReads: [] as string[],
}));

vi.mock("@/lib/font-store", () => ({
  listImportedFonts: vi.fn(async () => {
    if (fontStore.listError) throw fontStore.listError;
    return [...fontStore.entries.values()]
      .map((entry) => entry.meta)
      .sort(
        (a, b) =>
          b.importedAt.localeCompare(a.importedAt) || a.name.localeCompare(b.name),
      );
  }),
  getImportedFontBytes: vi.fn(async (id: string) => {
    fontStore.byteReads.push(id);
    return fontStore.entries.get(id)?.bytes ?? null;
  }),
  saveImportedFont: vi.fn(async (meta: StoredFont["meta"], bytes: ArrayBuffer) => {
    if (fontStore.saveError) throw fontStore.saveError;
    fontStore.saves.push(meta);
    fontStore.entries.set(meta.id, { meta, bytes });
  }),
  deleteImportedFont: vi.fn(async (id: string) => {
    if (fontStore.deleteError) throw fontStore.deleteError;
    fontStore.deletes.push(id);
    fontStore.entries.delete(id);
  }),
}));

const fontState = vi.hoisted(() => ({
  rejectLocal: new Set<string>(),
  rejectImported: false,
  rejectAll: false,
  constructed: [] as Array<{ family: string; source: unknown }>,
}));

class FakeFontFace {
  family: string;
  source: unknown;

  constructor(family: string, source: unknown) {
    this.family = family;
    this.source = source;
    fontState.constructed.push({ family, source });
  }

  async load(): Promise<FakeFontFace> {
    if (fontState.rejectAll) throw new Error("font failed to load");
    if (typeof this.source === "string") {
      const match = /^local\("(.*)"\)$/.exec(this.source);
      const family = match?.[1] ?? "";
      if (fontState.rejectLocal.has(family)) throw new Error("local font not found");
      return this;
    }
    if (fontState.rejectImported) throw new Error("bad font file");
    return this;
  }
}

const fontsMock = {
  add: vi.fn(),
  delete: vi.fn(),
};

const originalDocumentFonts = Object.getOwnPropertyDescriptor(document, "fonts");

function setDocumentFonts(): void {
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: fontsMock,
  });
}

function restoreDocumentFonts(): void {
  if (originalDocumentFonts) Object.defineProperty(document, "fonts", originalDocumentFonts);
  else Reflect.deleteProperty(document, "fonts");
}

function clearedStyle(): void {
  const root = document.documentElement;
  for (const name of [
    "--ff-display",
    "--ff-sans",
    "--ff-ledger",
    "--ff-mono",
  ]) {
    root.style.removeProperty(name);
  }
}

function validFontBytes(): ArrayBuffer {
  const bytes = new Uint8Array(16);
  bytes.set([0x77, 0x4f, 0x46, 0x32]);
  return bytes.buffer;
}

function fontFile(name = "My Display.woff2"): File {
  return new File([validFontBytes()], name, { type: "font/woff2" });
}

function seedFont(
  overrides: Partial<StoredFont["meta"]> = {},
): StoredFont["meta"] {
  const meta = {
    id: "f-seed",
    name: "Work Sans",
    fileName: "WorkSans.woff2",
    format: "woff2" as const,
    size: 16,
    importedAt: "2026-12-30T10:00:00.000Z",
    ...overrides,
  };
  fontStore.entries.set(meta.id, { meta, bytes: validFontBytes() });
  return meta;
}

function renderTypefaces() {
  const user = userEvent.setup({ applyAccept: false });
  const view = render(
    <FontProvider>
      <TypefaceSettings />
    </FontProvider>,
  );
  return { user, view };
}

async function openPicker(
  user: ReturnType<typeof userEvent.setup>,
  roleLabel: string,
): Promise<HTMLElement> {
  await user.click(
    screen.getByRole("button", { name: new RegExp(`Change ${roleLabel} font`) }),
  );
  return screen.findByRole("dialog", {
    name: new RegExp(`Choose a typeface for ${roleLabel.toLowerCase()}`),
  });
}

beforeEach(() => {
  fontStore.entries.clear();
  fontStore.listError = null;
  fontStore.saveError = null;
  fontStore.deleteError = null;
  fontStore.saves = [];
  fontStore.deletes = [];
  fontStore.byteReads = [];
  fontState.rejectLocal.clear();
  fontState.rejectImported = false;
  fontState.rejectAll = false;
  fontState.constructed = [];
  fontsMock.add.mockClear();
  fontsMock.delete.mockClear();
  localStorage.clear();
  clearedStyle();
  setDocumentFonts();
  vi.stubGlobal("FontFace", FakeFontFace);
  // The store module is mocked; the provider still checks that IndexedDB
  // exists before asking it for the library.
  vi.stubGlobal("indexedDB", { open: vi.fn() });
  delete (window as Window & { queryLocalFonts?: unknown }).queryLocalFonts;
});

afterEach(() => {
  vi.unstubAllGlobals();
  restoreDocumentFonts();
  localStorage.clear();
  clearedStyle();
});

describe("Typefaces settings", () => {
  it("lists the four roles with their bundled defaults", async () => {
    const { user } = renderTypefaces();

    for (const [label, font] of [
      ["Headings", "Fraunces"],
      ["Body", "Instrument Sans"],
      ["Numbers & stats", "Space Mono"],
      ["Code & technical", "System mono"],
    ] as const) {
      expect(
        screen.getByRole("button", {
          name: new RegExp(`Change ${label} font — currently ${font} \\(Bundled\\)`),
        }),
      ).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Reset typefaces" })).not.toBeInTheDocument();

    const dialog = await openPicker(user, "Headings");
    expect(
      within(dialog).getByRole("button", { name: /^Bundled$/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText("Fraunces")).toBeInTheDocument();
    expect(within(dialog).getByText(/Bundled default/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("applies an installed font by name after checking it exists", async () => {
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");

    await user.click(within(dialog).getByRole("button", { name: /^Installed$/ }));
    await user.type(
      within(dialog).getByLabelText("Use an installed font by name"),
      "  Georgia  ",
    );
    await user.click(within(dialog).getByRole("button", { name: "Apply name" }));

    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "Georgia applied to Headings.",
    );
    expect(localStorage.getItem("np_font_display")).toBe("local:Georgia");
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe(
      '"Georgia", var(--ff-default-display)',
    );
    expect(fontState.constructed.at(-1)).toEqual({
      family: "NutriPlan Local Font Check",
      source: 'local("Georgia")',
    });

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(
      screen.getByRole("button", {
        name: /Change Headings font — currently Georgia \(Installed\)/,
      }),
    ).toBeInTheDocument();
  });

  it("rejects a manual installed family the browser cannot find", async () => {
    fontState.rejectLocal.add("No Such Font");
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Body");

    await user.click(within(dialog).getByRole("button", { name: /^Installed$/ }));
    await user.type(
      within(dialog).getByLabelText("Use an installed font by name"),
      "No Such Font",
    );
    await user.click(within(dialog).getByRole("button", { name: "Apply name" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Could not find “No Such Font” on this device.",
    );
    expect(localStorage.getItem("np_font_body")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe("");
  });

  it("scans installed families once permission is granted and filters them", async () => {
    const queryLocalFonts = vi.fn().mockResolvedValue([
      { family: "Inter" },
      { family: "Inter" },
      { family: "Menlo" },
      { family: "bad\u0000family" },
      {},
    ]);
    (window as Window & { queryLocalFonts?: unknown }).queryLocalFonts = queryLocalFonts;
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");

    await user.click(within(dialog).getByRole("button", { name: /^Installed$/ }));
    await user.click(within(dialog).getByRole("button", { name: "Scan installed fonts" }));

    expect(await within(dialog).findByPlaceholderText("Search 2 installed families")).toBeVisible();
    expect(queryLocalFonts).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: /Inter/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Menlo/ })).toBeInTheDocument();

    await user.type(
      within(dialog).getByPlaceholderText("Search 2 installed families"),
      "men",
    );
    expect(within(dialog).queryByRole("button", { name: /Inter/ })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /Menlo/ }));
    expect(within(dialog).getByRole("status")).toHaveTextContent("Menlo applied to Headings.");
    expect(localStorage.getItem("np_font_display")).toBe("local:Menlo");
  });

  it("explains blocked font access and still offers manual entry", async () => {
    (window as Window & { queryLocalFonts?: unknown }).queryLocalFonts = vi
      .fn()
      .mockRejectedValue({ name: "NotAllowedError" });
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");

    await user.click(within(dialog).getByRole("button", { name: /^Installed$/ }));
    await user.click(within(dialog).getByRole("button", { name: "Scan installed fonts" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Font access was blocked.",
    );
    expect(
      within(dialog).getByLabelText("Use an installed font by name"),
    ).toBeInTheDocument();
  });

  it("imports a font file, saves it in the library and applies it", async () => {
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Body");

    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));
    expect(await within(dialog).findByText("No imported fonts yet.")).toBeInTheDocument();

    await user.upload(within(dialog).getByLabelText("Font file"), fontFile());

    expect(await within(dialog).findByText("My Display")).toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Imported “My Display” and applied it to Body.",
    );
    expect(fontStore.saves).toHaveLength(1);
    const meta = fontStore.saves[0]!;
    expect(meta.name).toBe("My Display");
    expect(meta.format).toBe("woff2");
    expect(meta.size).toBe(16);
    expect(localStorage.getItem("np_font_body")).toBe(`imported:${meta.id}`);
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe(
      `"npfont-${meta.id}", var(--ff-default-sans)`,
    );
    expect(fontsMock.add).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText(/Used for Body/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(
      screen.getByRole("button", {
        name: /Change Body font — currently My Display \(Imported\)/,
      }),
    ).toBeInTheDocument();
  });

  it("rejects unsupported, spoofed, broken and oversized imports visibly", async () => {
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));

    const input = within(dialog).getByLabelText("Font file");

    await user.upload(input, new File(["hello"], "notes.txt", { type: "text/plain" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Unsupported file type.",
    );
    expect(fontStore.saves).toHaveLength(0);

    await user.upload(input, new File(["not a font at all"], "Fake.woff2"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "does not look like a valid WOFF2, WOFF, TTF or OTF font.",
    );

    fontState.rejectImported = true;
    await user.upload(input, fontFile("Broken.woff2"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "could not be loaded as a font",
    );
    fontState.rejectImported = false;

    fontStore.saveError = Object.assign(new Error("quota"), { name: "QuotaExceededError" });
    await user.upload(input, fontFile("Too Big.woff2"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "out of storage space for fonts",
    );

    expect(fontStore.entries.size).toBe(0);
    expect(within(dialog).queryByText("Too Big")).not.toBeInTheDocument();
    expect(localStorage.getItem("np_font_display")).toBeNull();
  });

  it("requires confirmation before deleting an imported font and resets its roles", async () => {
    const meta = seedFont();
    localStorage.setItem("np_font_display", `imported:${meta.id}`);
    const { user } = renderTypefaces();

    await waitFor(() => expect(fontsMock.add).toHaveBeenCalledTimes(1));
    const dialog = await openPicker(user, "Headings");
    expect(
      within(dialog).getByRole("button", { name: /^Imported/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(await within(dialog).findByText("Work Sans")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete Work Sans" }));
    expect(within(dialog).getByText(/Delete “Work Sans” from this browser\?/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Headings will return to the bundled default/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Keep font" }));
    expect(fontStore.deletes).toEqual([]);
    expect(fontStore.entries.has(meta.id)).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "Delete Work Sans" }));
    await user.click(within(dialog).getByRole("button", { name: "Delete font" }));

    expect(await within(dialog).findByText("No imported fonts yet.")).toBeInTheDocument();
    expect(fontStore.deletes).toEqual([meta.id]);
    expect(localStorage.getItem("np_font_display")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe("");
    expect(fontsMock.delete).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("status")).toHaveTextContent("Deleted the imported font.");

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Headings returned to the bundled default because the imported font was deleted.",
    );
  });

  it("confirms Reset typefaces inline and keeps imported files in the library", async () => {
    const meta = seedFont();
    localStorage.setItem("np_font_display", `imported:${meta.id}`);
    const { user } = renderTypefaces();
    await waitFor(() => expect(fontsMock.add).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Reset typefaces" }));
    expect(
      screen.getByText("Are you sure? Reset all four roles to defaults."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "No, cancel" }));
    expect(localStorage.getItem("np_font_display")).toBe(`imported:${meta.id}`);
    expect(screen.getByRole("button", { name: "Reset typefaces" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Reset typefaces" }));
    await user.click(screen.getByRole("button", { name: "Yes, reset" }));

    expect(localStorage.getItem("np_font_display")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe("");
    expect(
      screen.getByRole("button", {
        name: /Change Headings font — currently Fraunces \(Bundled\)/,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset typefaces" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Font guide" })).toHaveFocus();
    expect(fontStore.entries.has(meta.id)).toBe(true);

    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));
    expect(await within(dialog).findByText("Work Sans")).toBeInTheDocument();
    expect(fontStore.deletes).toEqual([]);
  });

  it("applies a chosen face to all four roles after inline confirmation and lets each role reset together", async () => {
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: /^Installed$/ }));
    await user.type(within(dialog).getByLabelText("Use an installed font by name"), "Georgia");
    await user.click(within(dialog).getByRole("button", { name: "Apply name" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "Georgia applied to Headings.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Use for all roles" }));
    expect(
      within(dialog).getByText("Are you sure? Use Georgia for all four roles."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "No, cancel" }));
    expect(localStorage.getItem("np_font_display")).toBe("local:Georgia");
    expect(localStorage.getItem("np_font_body")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Use for all roles" })).toHaveFocus();

    await user.click(within(dialog).getByRole("button", { name: "Use for all roles" }));
    await user.click(within(dialog).getByRole("button", { name: "Yes, use all" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Applied Georgia to all four roles.",
    );
    expect(within(dialog).getByRole("button", { name: "Use for all roles" })).toHaveFocus();
    for (const key of [
      "np_font_display",
      "np_font_body",
      "np_font_ledger",
      "np_font_mono",
    ]) {
      expect(localStorage.getItem(key), key).toBe("local:Georgia");
    }
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe(
      '"Georgia", var(--ff-default-sans)',
    );
    expect(document.documentElement.style.getPropertyValue("--ff-ledger")).toBe(
      '"Georgia", var(--ff-default-ledger)',
    );
    expect(document.documentElement.style.getPropertyValue("--ff-mono")).toBe(
      '"Georgia", var(--ff-default-mono)',
    );

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Reset typefaces" }));
    await user.click(screen.getByRole("button", { name: "Yes, reset" }));
    for (const key of [
      "np_font_display",
      "np_font_body",
      "np_font_ledger",
      "np_font_mono",
    ]) {
      expect(localStorage.getItem(key), key).toBeNull();
    }
    expect(document.documentElement.style.getPropertyValue("--ff-mono")).toBe("");
  });

  it("keeps Use for all roles enabled for every role and borrows a bundled default", async () => {
    const { user } = renderTypefaces();
    for (const label of ["Headings", "Body", "Numbers & stats", "Code & technical"]) {
      const dialog = await openPicker(user, label);
      expect(
        within(dialog).getByRole("button", { name: "Use for all roles" }),
      ).toBeEnabled();
      await user.click(within(dialog).getByRole("button", { name: "Done" }));
    }

    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: "Use for all roles" }));
    expect(
      within(dialog).getByText("Are you sure? Use Fraunces for all four roles."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Yes, use all" }));

    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Applied Fraunces to all four roles.",
    );
    expect(localStorage.getItem("np_font_display")).toBeNull();
    expect(localStorage.getItem("np_font_body")).toBe("bundled:display");
    expect(localStorage.getItem("np_font_ledger")).toBe("bundled:display");
    expect(localStorage.getItem("np_font_mono")).toBe("bundled:display");
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe(
      "var(--ff-default-display)",
    );
    expect(document.documentElement.style.getPropertyValue("--ff-ledger")).toBe(
      "var(--ff-default-display)",
    );
    expect(document.documentElement.style.getPropertyValue("--ff-mono")).toBe(
      "var(--ff-default-display)",
    );

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(
      screen.getByRole("button", {
        name: /Change Body font — currently Fraunces \(Bundled\)/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset typefaces" })).toBeInTheDocument();

    const bodyDialog = await openPicker(user, "Body");
    expect(within(bodyDialog).getByText(/Bundled default from Headings/)).toBeInTheDocument();
    expect(
      within(bodyDialog).getByRole("button", { name: /^Bundled$/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("offers Reset to defaults in the picker with inline confirmation and keeps imported files", async () => {
    const meta = seedFont();
    localStorage.setItem("np_font_display", `imported:${meta.id}`);
    localStorage.setItem("np_font_body", "local:Georgia");
    const { user } = renderTypefaces();
    await waitFor(() => expect(fontsMock.add).toHaveBeenCalledTimes(1));

    const dialog = await openPicker(user, "Body");
    const resetButton = within(dialog).getByRole("button", { name: "Reset to defaults" });
    expect(resetButton).toBeEnabled();
    await user.click(resetButton);
    expect(
      within(dialog).getByText("Are you sure? Reset all four roles to defaults."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "No, cancel" }));
    expect(localStorage.getItem("np_font_body")).toBe("local:Georgia");
    expect(localStorage.getItem("np_font_display")).toBe(`imported:${meta.id}`);
    expect(
      within(dialog).getByRole("button", { name: "Reset to defaults" }),
    ).toHaveFocus();

    await user.click(within(dialog).getByRole("button", { name: "Reset to defaults" }));
    await user.click(within(dialog).getByRole("button", { name: "Yes, reset" }));
    expect(
      within(dialog).getByRole("button", { name: "Reset to defaults" }),
    ).toHaveFocus();
    for (const key of [
      "np_font_display",
      "np_font_body",
      "np_font_ledger",
      "np_font_mono",
    ]) {
      expect(localStorage.getItem(key), key).toBeNull();
    }
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe("");
    expect(fontStore.deletes).toEqual([]);
    expect(fontStore.entries.has(meta.id)).toBe(true);
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "All four roles reset to their bundled defaults. Imported fonts were kept.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Reset to defaults" }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));
    expect(await within(dialog).findByText("Work Sans")).toBeInTheDocument();
  });

  it("falls back to bundled when a stored imported font is missing", async () => {
    localStorage.setItem("np_font_display", "imported:f-missing");
    const { user } = renderTypefaces();

    expect(
      await screen.findByText(
        /Headings returned to the bundled default because the selected imported font could not be loaded/,
      ),
    ).toBeInTheDocument();
    expect(localStorage.getItem("np_font_display")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--ff-display")).toBe("");
    expect(
      screen.getByRole("button", {
        name: /Change Headings font — currently Fraunces \(Bundled\)/,
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("falls back to bundled when a stored imported font file cannot be loaded", async () => {
    const meta = seedFont();
    localStorage.setItem("np_font_body", `imported:${meta.id}`);
    fontState.rejectImported = true;
    const { view } = renderTypefaces();

    expect(
      await screen.findByText(
        /Body returned to the bundled default because the selected imported font could not be loaded/,
      ),
    ).toBeInTheDocument();
    expect(localStorage.getItem("np_font_body")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--ff-sans")).toBe("");
    expect(
      screen.getByRole("button", {
        name: /Change Body font — currently Instrument Sans \(Bundled\)/,
      }),
    ).toBeInTheDocument();
    // The failed record stays in the library so the picker can show it as broken.
    expect(fontStore.entries.has(meta.id)).toBe(true);
    view.unmount();
  });

  it("surfaces an unavailable local library without breaking bundled roles", async () => {
    fontStore.listError = new Error("IndexedDB blocked");
    const user = userEvent.setup();
    render(
      <FontProvider>
        <TypefaceSettings />
      </FontProvider>,
    );

    expect(
      await screen.findByText(/This browser blocked its local font library/),
    ).toBeInTheDocument();
    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "blocked its local font library",
    );
    expect(within(dialog).getByRole("button", { name: "Import font file" })).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: /^Bundled$/ }),
    ).toBeEnabled();
  });

  it("opens the clickable font guide with trusted sources, formats and DIY steps", async () => {
    const { user } = renderTypefaces();

    await user.click(screen.getByRole("button", { name: "Font guide" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Find or make your own typeface",
    });

    expect(within(dialog).getByRole("heading", { name: "Where to get fonts" })).toBeInTheDocument();
    for (const source of ["Google Fonts", "Fontshare", "Font Squirrel", "Fontsource"]) {
      const link = within(dialog).getByRole("link", { name: new RegExp(`^${source}`) });
      expect(link).toHaveAttribute("href", expect.stringMatching(/^https:\/\//));
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(
      within(dialog).getByRole("heading", { name: "Get a file NutriPlan can read" }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/Not accepted: \.eot, \.svg fonts/);
    expect(
      within(dialog).getByRole("heading", { name: "Have a font made for you" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/FontForge, Glyphs or FontLab/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/fonttools/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Check the licence\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/Where your fonts live/)).toBeInTheDocument();
    expect(within(dialog).getByText(/not uploaded/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the guide from the picker's imported tab", async () => {
    const { user } = renderTypefaces();
    const dialog = await openPicker(user, "Headings");
    await user.click(within(dialog).getByRole("button", { name: /^Imported/ }));
    await user.click(
      within(dialog).getByRole("button", {
        name: /Where to get fonts & how to make your own/,
      }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Find or make your own typeface" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: /Choose a typeface/ }),
    ).not.toBeInTheDocument();
  });

  it("resets fonts when Appearance resets all defaults", async () => {
    localStorage.setItem("np_font_body", "local:Georgia");
    const user = userEvent.setup();
    render(
      <ThemeProvider initial={DEFAULT_THEME}>
        <FontProvider>
          <ThemeSettingsPanel />
        </FontProvider>
      </ThemeProvider>,
    );

    expect(localStorage.getItem("np_font_body")).toBe("local:Georgia");
    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    expect(localStorage.getItem("np_font_body")).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("system");
    expect(document.documentElement.dataset.accent).toBe("forest");
  });
});
