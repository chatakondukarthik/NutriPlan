# Typography and custom fonts

**Type:** Reference (updated with the code it describes)
**Last verified:** 2026-12-30

NutriPlan ships four typography roles. Each role can keep its bundled face,
use a font already installed on the device, or use a font file the person
imported into a browser-local library. Nothing is fetched from a font CDN at
runtime and imported font bytes never enter the SQLite file.

---

## Roles

| Role | CSS variable | Bundled default | Default variable | `localStorage` key | Utility |
|---|---|---|---|---|---|
| Headings | `--ff-display` | Fraunces | `--ff-default-display` | `np_font_display` | `font-display` |
| Body | `--ff-sans` | Instrument Sans | `--ff-default-sans` | `np_font_body` | `font-sans` |
| Numbers & stats | `--ff-ledger` | Space Mono | `--ff-default-ledger` | `np_font_ledger` | `font-ledger` |
| Code & technical | `--ff-mono` | System mono stack | `--ff-default-mono` | `np_font_mono` | `font-mono` |

`next/font` writes the bundled family names into `--ff-default-*` variables.
`globals.css` aliases `--ff-*` to those defaults, and `--font-sans`,
`--font-display`, `--font-ledger` and `--font-mono` point at the role
variables for Tailwind. A custom choice overrides only the role's `--ff-*`
variable inline on `<html>`.

Role metadata, storage keys, fallbacks and validation live in
`src/lib/fonts.ts`. The Tailwind utility classes and fallback stacks are in
`src/app/globals.css`.

---

## Selections

Each role has one `localStorage` key. The smaller, safer format is:

| Value | Meaning |
|---|---|
| missing | The role's own bundled default |
| `bundled:<role>` | Another role's bundled face (created by **Use for all roles** on a bundled face) |
| `local:<family>` | An installed family name (up to 120 characters, no control characters) |
| `imported:<id>` | An imported font record id (`[A-Za-z0-9_-]{1,80}`) |

Anything else parses as the role's own bundled default. Values are trimmed and
validated before they are written. The pre-paint boot script in
`src/lib/appearance-boot.ts` reads these keys from `localStorage` only and sets
the role variable before the first paint, so a selected font does not flash the
bundled face on reload. It never throws when storage is blocked.

A custom value always keeps the bundled default stack behind it:

```
"<family>", var(--ff-default-<role>)
```

A borrowed bundled face writes `var(--ff-default-<sourceRole>)` to the role; if
the source role is the role itself the key is cleared instead. That keeps
**Use for all roles** honest when the current role is on a bundled default: it
applies that face to every role rather than silently resetting them.

Installed family names are quoted and escaped (`\` and `"`) before they reach
a CSS custom property. Imported families use a generated internal name,
`npfont-<id>`; the uploaded file name is only display metadata and is never
used as a CSS family name.

If a chosen face is missing, corrupt or unsupported by the browser, the role
falls back to its bundled default stack. An imported font that cannot be loaded
(or whose record is missing) resets the roles that used it to bundled and shows
a notice in Appearance. The same is true for a stored local family the browser
cannot resolve at paint time: the variable still lists the bundled stack after
the family, so the page remains legible.

---

## Installed fonts

Two routes are offered; neither stores font bytes.

- **Scan.** On browsers that expose `window.queryLocalFonts()` (Chromium and
  Edge), the picker has a Scan button. The call happens only on an explicit
  click and triggers the browser's permission prompt. Families are
  deduplicated, sanitised and shown with a search box; only the chosen family
  name is saved. Browsers without the API disable the scan and explain why.
- **Type a family name.** Any browser can accept a family name such as
  `Georgia` or `Iowan Old Style`. Before saving, `localFontAvailable()` creates
  a temporary `FontFace` with `local("Family")` and calls `load()`. A family the
  browser cannot resolve is refused with a visible message. If the browser has
  no `FontFace` constructor, the name is accepted as-is.

A local font must be installed on each device/browser where the selection is
used. The name is a preference, not a portable font file.

---

## Imported fonts

Imported files live in IndexedDB database **`nutriplan-fonts`** (version 1),
separate from the SQLite database and from the browser working copy used for
reload and reopened-tab recovery.

| Store | Key | Contents |
|---|---|---|
| `library` | `id` | `id`, display `name`, original `fileName`, `format`, `size`, `importedAt` |
| `files` | `id` | `id` and the font `ArrayBuffer` |

`src/lib/font-store.ts` owns the database. Listing reads only `library`; bytes
are read from `files` only when a role needs the face or the picker shows its
row. Writes and deletes happen in one transaction across both stores. The store
never logs or serialises bytes into SQLite.

### Accepted files and checks

| Extension | Magic bytes | Format |
|---|---|---|
| `.woff2` | `wOF2` | WOFF2 |
| `.woff` | `wOFF` | WOFF |
| `.ttf` | `0x00010000` or `true` | TrueType |
| `.otf` | `OTTO` | OpenType |

Rejected before saving: `.eot`, `.svg` fonts, `.ttc`/font collections, `.zip`
archives, stylesheets, unknown extensions, empty files, and files whose bytes
do not match a supported signature. A file with a valid extension can still be
rejected if `new FontFace(..., bytes).load()` fails in the browser.

Limits: **25 MB per file** and **100 MB for the whole imported library**.
Errors for unsupported types, spoofed bytes, broken fonts, quota exhaustion,
blocked IndexedDB and an unavailable browser font engine are shown in the
picker with `role="alert"`. Opening the library is bounded too, so a blocked
upgrade or stalled storage request reports a timeout instead of hanging the
picker.

After validation the file is saved and a `FontFace` is registered under
`npfont-<id>` and added to `document.fonts`. The picker applies it to the role
that opened the picker. Font files are requested from the browser's persistent
storage (`navigator.storage.persist()`) after the first successful import; this
is a best-effort request and never a requirement.

### Persistence, reset and delete

- A hard refresh keeps selections in `localStorage` and imported bytes in
  IndexedDB. The boot script sets the role variable immediately; `FontProvider`
  then reads the referenced bytes and registers the `FontFace`.
- **Use for all roles** in the picker footer is enabled for every role,
  including a role still on its bundled face. It turns into an inline
  **Are you sure?** prompt with Yes/No actions (no pop-up) before copying the
  face to all four roles.
- **Reset to defaults** beside **Done** in the picker footer and **Reset
  typefaces** in the Typefaces header both turn into an inline fade-in Yes/No
  confirmation before clearing the four selection keys and returning roles
  to their own bundled defaults. Appearance's page-level **Reset to defaults**
  resets the theme and typeface roles directly. All of them **keep** imported
  files in the library.
- Deleting an imported font removes both its metadata and bytes, unregisters
  its `FontFace`, and returns every role that used it to its bundled default
  with a notice. Deletion asks for confirmation first.
- Clearing this site's data, a browser eviction under storage pressure, or a
  private/incognito session ending removes the whole font library. It is not
  included in the SQLite file, portable backups, or any sync because there is
  no sync.

---

## Privacy, security and CSP

- **No runtime font downloads.** NutriPlan does not call Google Fonts or fetch
  external font URLs. Bundled faces are self-hosted build assets; imports are
  read from the person's disk into the browser.
- **CSP unchanged.** `font-src 'self' data:` already permits bundled faces and
  `FontFace` constructed from a `local()` source or an in-memory `ArrayBuffer`.
  No `font-src` relaxation is needed; the local guide's links to font sites are
  ordinary anchor tags that open only when clicked.
- **Input treated as untrusted.** Extension, size, magic bytes and real
  browser font parsing are all checked. SVG fonts are refused because SVG can
  carry scripts; EOT and TTC are refused because they are legacy or bundled
  collections this single-face flow does not need. File names are sanitised for
  display only; CSS family names are generated internally.
- **Browser-local and origin-readable.** Like AI/USDA keys and the reload
  working copy, imported fonts are readable by any script running on the app's
  origin. That is the modelled trust boundary (see `RISK R1` in
  [`../security/RESIDUAL-RISKS.md`](../security/RESIDUAL-RISKS.md)). Font files
  are never uploaded to NutriPlan or any provider.

---

## In-app font guide

`src/components/font-guide-dialog.tsx` opens as a pop-up from Appearance's
**Font guide** button or the picker's Imported tab. It covers:

1. **Where to get fonts** — trusted sources (Google Fonts, Fontshare, Font
   Squirrel, Fontsource) with short notes and starter recommendations, plus a
   reminder to check each licence.
2. **Get a file NutriPlan can read** — supported formats, how to unzip a family
   and choose one face, what is not accepted, the one-file-is-one-face rule,
   limits and tabular numerals for stats.
3. **Have a font made for you** — commissioning a designer (licence and
   deliverables), adapting an open-licensed font (Reserved Font Name rule),
   editors such as FontForge, Glyphs or FontLab, and compressing WOFF2 with
   `fonttools ttLib.woff2 compress`.
4. **Where your fonts live** — browser-local storage, survival across a hard
   refresh, reset versus delete, and that files are not uploaded, not in the
   SQLite file and not synced.

External links use `target="_blank"` and `rel="noopener noreferrer"` and open
only on click.

---

## Tests and code map

| Concern | Code | Tests |
|---|---|---|
| Roles, selection format, validation, magic bytes, error text | `src/lib/fonts.ts` | `tests/fonts.test.ts` |
| Pre-paint variable application | `src/lib/appearance-boot.ts` | `tests/appearance-boot.test.ts` |
| IndexedDB library metadata/bytes | `src/lib/font-store.ts` | `tests/font-store.test.ts` |
| Role state, loading, import/delete, fallback notices | `src/components/font-provider.tsx` | `tests/components/typeface-settings.test.tsx` |
| Settings rows, picker, guide, storage note | `src/components/typeface-settings.tsx`, `font-picker-dialog.tsx`, `font-guide-dialog.tsx` | `tests/components/typeface-settings.test.tsx` |
| Real production export: guide, WOFF2 import, rejection, hard refresh, reset/delete, installed scan/manual check | — | `tests/e2e/local-first.spec.ts` |

Related: [`../design/THALI-LEDGER.md`](../design/THALI-LEDGER.md) for the
design tokens, [`STACK.md`](STACK.md) for the static-export constraints and
[`../security/THREAT-MODEL.md`](../security/THREAT-MODEL.md) for the storage
trust boundary.
