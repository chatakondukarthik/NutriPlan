/**
 * Typography roles and font selections.
 *
 * The four roles are usage slots, not font classifications: each one has its
 * own CSS variable, fallback stack and browser-local storage key. A role can
 * keep its bundled default, point at an installed family by name, or point at
 * an imported file kept in IndexedDB. The stylesheet already appends the
 * role's fallback stack after the variable, so a missing font degrades to the
 * default look instead of leaving the interface unstyled.
 */

export type FontRole = "display" | "body" | "ledger" | "mono";

export type FontFormat = "woff2" | "woff" | "ttf" | "otf";

export type FontSelection =
  | { kind: "bundled"; role?: FontRole }
  | { kind: "local"; family: string }
  | { kind: "imported"; id: string };

export type FontSelections = Record<FontRole, FontSelection>;

export interface FontRoleInfo {
  id: FontRole;
  label: string;
  /** Shown in the Settings row under the label. */
  hint: string;
  /** Short sample for the role tiles and preview card. */
  sample: string;
  /** Longer sample used in the picker's live preview. */
  longSample: string;
  cssVar: string;
  /** Points at the bundled default face, even while a custom face is active. */
  defaultCssVar: string;
  storageKey: string;
  /** The face bundled with the app for this role. */
  defaultName: string;
  /** Tailwind/utility class that applies the role. */
  className: string;
  /** The stack appended after the CSS variable in globals.css. */
  fallback: string;
}

export const FONT_ROLE_IDS: readonly FontRole[] = ["display", "body", "ledger", "mono"];

export const FONT_ROLE_INFO: Record<FontRole, FontRoleInfo> = {
  display: {
    id: "display",
    label: "Headings",
    hint: "Page titles and section headings",
    sample: "Thali",
    longSample: "Thali Ledger",
    cssVar: "--ff-display",
    defaultCssVar: "--ff-default-display",
    storageKey: "np_font_display",
    defaultName: "Fraunces",
    className: "font-display",
    fallback: "ui-serif, Georgia, serif",
  },
  body: {
    id: "body",
    label: "Body",
    hint: "Normal interface text and reading copy",
    sample: "Meal",
    longSample: "Plan your meals, know what is in them.",
    cssVar: "--ff-sans",
    defaultCssVar: "--ff-default-sans",
    storageKey: "np_font_body",
    defaultName: "Instrument Sans",
    className: "font-sans",
    fallback: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  ledger: {
    id: "ledger",
    label: "Numbers & stats",
    hint: "Calories, macros, percentages and ledger figures",
    sample: "338",
    longSample: "338 kcal · 62%",
    cssVar: "--ff-ledger",
    defaultCssVar: "--ff-default-ledger",
    storageKey: "np_font_ledger",
    defaultName: "Space Mono",
    className: "font-ledger tabular",
    fallback: "ui-monospace, monospace",
  },
  mono: {
    id: "mono",
    label: "Code & technical",
    hint: "Logs, IDs, keys, timestamps and code",
    sample: "01/04",
    longSample: "01/04 · GET /api/foods",
    cssVar: "--ff-mono",
    defaultCssVar: "--ff-default-mono",
    storageKey: "np_font_mono",
    defaultName: "System mono",
    className: "font-mono",
    fallback:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  },
};

function isFontRole(value: unknown): value is FontRole {
  return value === "display" || value === "body" || value === "ledger" || value === "mono";
}

export function createDefaultFontSelections(): FontSelections {
  return {
    display: { kind: "bundled" },
    body: { kind: "bundled" },
    ledger: { kind: "bundled" },
    mono: { kind: "bundled" },
  };
}

/* --------------------------------------------------------------- selections */

const MAX_LOCAL_FAMILY_LENGTH = 120;

/** Trim and validate an installed-font family name, or return null. */
export function sanitizeLocalFamily(value: string): string | null {
  const family = value.trim();
  if (!family || family.length > MAX_LOCAL_FAMILY_LENGTH) return null;
  if (/[\u0000-\u001f\u007f]/.test(family)) return null;
  return family;
}

export function isValidLocalFamily(value: string): boolean {
  return sanitizeLocalFamily(value) !== null;
}

export function isValidFontId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

/**
 * The internal family name used to register an imported file with the Font
 * Face API. It is generated from the record id, not from the uploaded file
 * name, so no user-controlled string reaches a stylesheet as a family name.
 */
export function importedFontFamily(id: string): string {
  return `npfont-${id}`;
}

/** Quote and escape a value for a CSS font-family custom property. */
export function cssString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The value written to a role's CSS custom property, or null for bundled.
 *
 * The custom face is followed by the bundled default stack. A browser can
 * only know an installed family is missing, or an imported FontFace fail to
 * register, at paint time; this keeps the role on its default face instead
 * of dropping to the browser's last-resort font. The default stack includes
 * generic fallbacks, so it is also the last resort.
 */
export function cssFontValue(role: FontRole, selection: FontSelection): string | null {
  if (selection.kind === "bundled") {
    if (!selection.role || selection.role === role) return null;
    return `var(${FONT_ROLE_INFO[selection.role].defaultCssVar})`;
  }
  const family =
    selection.kind === "local"
      ? cssString(selection.family)
      : cssString(importedFontFamily(selection.id));
  return `${family}, var(${FONT_ROLE_INFO[role].defaultCssVar})`;
}

/** The family list for an inline preview of a candidate font. */
export function previewFontFamily(role: FontRole, familyCss: string): string {
  return `${familyCss}, var(${FONT_ROLE_INFO[role].defaultCssVar})`;
}

export function normalizeFontSelection(selection: FontSelection): FontSelection {
  if (selection.kind === "bundled") {
    return selection.role && isFontRole(selection.role)
      ? { kind: "bundled", role: selection.role }
      : { kind: "bundled" };
  }
  if (selection.kind === "local") {
    const family = sanitizeLocalFamily(selection.family);
    return family ? { kind: "local", family } : { kind: "bundled" };
  }
  return isValidFontId(selection.id)
    ? { kind: "imported", id: selection.id }
    : { kind: "bundled" };
}

export function sameFontSelection(a: FontSelection, b: FontSelection): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "bundled" && b.kind === "bundled") return a.role === b.role;
  if (a.kind === "local" && b.kind === "local") return a.family === b.family;
  if (a.kind === "imported" && b.kind === "imported") return a.id === b.id;
  return true;
}

/** `null` means the key should be removed (bundled default). */
export function serializeFontSelection(selection: FontSelection): string | null {
  const normalized = normalizeFontSelection(selection);
  if (normalized.kind === "bundled") {
    return normalized.role ? `bundled:${normalized.role}` : null;
  }
  if (normalized.kind === "local") return `local:${normalized.family}`;
  return `imported:${normalized.id}`;
}

export function parseFontSelection(raw: string | null | undefined): FontSelection {
  if (!raw) return { kind: "bundled" };
  if (raw.startsWith("bundled:")) {
    const role = raw.slice("bundled:".length);
    return isFontRole(role) ? { kind: "bundled", role } : { kind: "bundled" };
  }
  if (raw.startsWith("local:")) {
    const family = sanitizeLocalFamily(raw.slice("local:".length));
    return family ? { kind: "local", family } : { kind: "bundled" };
  }
  if (raw.startsWith("imported:")) {
    const id = raw.slice("imported:".length);
    return isValidFontId(id) ? { kind: "imported", id } : { kind: "bundled" };
  }
  return { kind: "bundled" };
}

export function rolesUsingImportedFont(selections: FontSelections, id: string): FontRole[] {
  return FONT_ROLE_IDS.filter((role) => {
    const selection = selections[role];
    return selection.kind === "imported" && selection.id === id;
  });
}

export function selectionLabel(
  role: FontRole,
  selection: FontSelection,
  library: readonly { id: string; name: string }[],
): string {
  if (selection.kind === "bundled") {
    return FONT_ROLE_INFO[selection.role ?? role].defaultName;
  }
  if (selection.kind === "local") return selection.family;
  return library.find((font) => font.id === selection.id)?.name ?? "Imported font";
}

export function selectionSourceLabel(selection: FontSelection): string {
  if (selection.kind === "local") return "Installed";
  if (selection.kind === "imported") return "Imported";
  return "Bundled";
}

/** Whether a role is on its own bundled default (not another role's bundled face). */
export function isRoleDefaultSelection(role: FontRole, selection: FontSelection): boolean {
  return selection.kind === "bundled" && (!selection.role || selection.role === role);
}

/**
 * The selection to apply to every role: a bundled role default borrows that
 * role's face so "Use for all roles" never silently means "reset everything".
 */
export function selectionForAllRoles(role: FontRole, selection: FontSelection): FontSelection {
  if (selection.kind === "bundled") {
    return { kind: "bundled", role: selection.role ?? role };
  }
  return selection;
}

/* ----------------------------------------------------------- local validation */

/**
 * Check whether an installed family exists on this device before saving its
 * name. The FontFace API's `local()` source asks the browser's font engine,
 * which keeps us from trusting a typo without copying any font bytes.
 */
export async function localFontAvailable(family: string): Promise<boolean> {
  const clean = sanitizeLocalFamily(family);
  if (!clean) return false;
  if (typeof FontFace === "undefined") return true;
  try {
    const face = new FontFace("NutriPlan Local Font Check", `local(${cssString(clean)})`, {
      display: "swap",
    });
    await face.load();
    return true;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- import files */

export const FONT_FILE_EXTENSIONS = [".woff2", ".woff", ".ttf", ".otf"] as const;

export const MAX_FONT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FONT_LIBRARY_BYTES = 100 * 1024 * 1024;

export type FontFileCheck =
  | { ok: true; format: FontFormat }
  | { ok: false; error: string };

export function fontFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot) : "";
}

export function detectFontFormat(bytes: Uint8Array): FontFormat | null {
  if (bytes.byteLength < 4) return null;
  const [b0, b1, b2, b3] = bytes;
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x32) return "woff2"; // wOF2
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x46) return "woff"; // wOFF
  if (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) return "otf"; // OTTO
  if (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) return "ttf";
  if (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65) return "ttf"; // true
  return null;
}

export function isFontFormat(value: unknown): value is FontFormat {
  return value === "woff2" || value === "woff" || value === "ttf" || value === "otf";
}

export function validateFontFileMeta(fileName: string, size: number): string | null {
  const extension = fontFileExtension(fileName);
  if (!(FONT_FILE_EXTENSIONS as readonly string[]).includes(extension)) {
    return "Unsupported file type. Choose a .woff2, .woff, .ttf or .otf font file.";
  }
  if (!Number.isFinite(size) || size <= 0) return "That file is empty.";
  if (size > MAX_FONT_FILE_BYTES) {
    return "That font is larger than 25 MB. Choose a smaller font file.";
  }
  return null;
}

export function checkFontFile(fileName: string, bytes: Uint8Array): FontFileCheck {
  const metaError = validateFontFileMeta(fileName, bytes.byteLength);
  if (metaError) return { ok: false, error: metaError };
  const format = detectFontFormat(bytes);
  if (!format) {
    return {
      ok: false,
      error: "That file does not look like a valid WOFF2, WOFF, TTF or OTF font.",
    };
  }
  return { ok: true, format };
}

export function fontDisplayNameFromFile(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, "");
  const cleaned = withoutExtension
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "Imported font").slice(0, 80);
}

export function sanitizeFileName(fileName: string): string {
  const cleaned = fileName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (cleaned || "font").slice(0, 160);
}

export function newImportedFontId(): string {
  let random: string;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    random = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  } else {
    random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
  const id = `f-${random}`.replace(/[^A-Za-z0-9_-]/g, "");
  return isValidFontId(id) ? id : `f-${Date.now().toString(36)}`;
}

export function formatFontBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function fontStorageErrorMessage(error: unknown): string {
  const record =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const name = typeof record.name === "string" ? record.name : "";
  const message = typeof record.message === "string" ? record.message : "";
  if (name === "QuotaExceededError" || /quota/i.test(message)) {
    return "This browser is out of storage space for fonts. Delete an imported font or free up site storage, then try again.";
  }
  if (/indexeddb|blocked|database/i.test(message)) {
    return "This browser blocked its local font library, so fonts cannot be imported here. Bundled and installed fonts still work.";
  }
  return "The font could not be saved in this browser. It may be too large for the available storage.";
}
