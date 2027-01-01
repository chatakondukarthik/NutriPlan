import packageJson from "../../package.json";

/**
 * The public release identity.
 *
 * `package.json` is the single source of the version number: the app badge,
 * the About history and the "seen" marker all read it from here. The notes
 * below are the user-facing explanation of that number. A test keeps the
 * newest note and `package.json` in step, so a version bump without a note
 * fails CI instead of shipping a silent release.
 *
 * Write notes for the person using the app, not for the person reviewing the
 * commit. "Your keys now stay in the browser" is a release note; "refactor
 * secrets module" is not.
 */
export interface ReleaseLink {
  label: string;
  /** In-app route, optionally with a hash, such as `/settings#data-sources`. */
  href: string;
}

export interface ReleaseNote {
  /** Must match `package.json` for the newest entry. */
  version: string;
  /** ISO calendar date, shown without time-zone ambiguity. */
  date: string;
  title: string;
  /** One-sentence summary shown in the collapsed release row. */
  summary: string;
  /** Longer explanation shown when the release is expanded. */
  details: readonly string[];
  changes: readonly string[];
  /** Button-like links to the screens described by this release. */
  links?: readonly ReleaseLink[];
}

/** Newest first. The first entry is what the release dialog shows. */
export const RELEASES: readonly ReleaseNote[] = [
  {
    version: "0.5.2",
    date: "2027-01-01",
    title: "A clean first paint",
    summary:
      "Devices set to reduce motion now start cleanly, without a first-render mismatch or hydration warning.",
    details: [
      "Motion's reduced-motion hook read the system setting during the first client render, while the prebuilt HTML had animation enabled. On devices set to reduce motion, React hydrated a different tree and logged a hydration mismatch. NutriPlan now hydrates from the same markup as everyone else and switches to your device's motion preference immediately afterwards, so reduced-motion visitors still get calm pages without the warning or mismatched first render.",
      "The in-app Motion toggle and the system preference work as before, and both stay in this browser rather than in your SQLite file. No SQLite schema or file-format changes.",
    ],
    changes: [
      "Devices set to reduce motion now turn animations off without a first-render mismatch or hydration warning.",
    ],
  },
  {
    version: "0.5.1",
    date: "2026-12-31",
    title: "A steady file gate",
    summary:
      "The opening screen now always finishes checking, and a reload or reopened tab continues from your open ledger in browsers that save by downloading a copy.",
    details: [
      "If another NutriPlan tab held an older browser database open, or browser storage stalled, the opening screen could stay on “Looking for your last ledger…” forever. Boot checks now time out with a clear message and keep Open file and Create file available. The font library and SQLite engine use the same bounded checks, so they report a problem instead of hanging.",
      "In browsers without direct file writing — Safari, Firefox and mobile — a reload or reopened tab now continues from the browser's working copy, including unsaved edits, just as Chromium desktop remembers the file. Close still discards the working copy and returns to the file gate; saving still downloads a replacement .sqlite file you replace yourself, and the .sqlite file remains the copy you own.",
    ],
    changes: [
      "The opening screen always finishes checking when another tab blocks browser storage or a saved file does not respond.",
      "Reloading or reopening a tab continues from the open file in download-mode browsers, including unsaved edits.",
      "Save a copy downloads a replacement .sqlite file in download-mode browsers; Close discards the working copy and returns to the gate.",
    ],
  },
  {
    version: "0.5.0",
    date: "2026-12-30",
    title: "Set your own type",
    summary:
      "Appearance now lets headings, body text, numbers and code each use their own typeface — bundled, installed, or imported from a font file.",
    details: [
      "Settings → Appearance → Typefaces now has four independent roles: Headings, Body, Numbers & stats and Code & technical. Each role can keep its bundled face, use a font already installed on this device (scan where the browser allows it, or type the family name), or import a .woff2, .woff, .ttf or .otf file. Imported files stay in this browser's local font library, survive a hard refresh, and never enter your SQLite file. Use for all roles works from any role — even a bundled one — and asks with an inline Yes/No prompt before applying. Reset to defaults beside Done or Reset typefaces returns the roles to their bundled defaults after an inline confirmation and keeps your imported files until you delete them.",
      "The new Font guide — one click from Appearance or the font picker — points to trusted places to download fonts, explains which files NutriPlan can read and how to unzip a family, covers licensing, and walks through commissioning a typeface or making and compressing one yourself with tools such as FontForge, Glyphs, FontLab or fonttools. If a chosen font is missing or broken, that role falls back to its bundled default instead of breaking the page. NutriPlan still never downloads fonts from the internet.",
    ],
    changes: [
      "Choose a separate typeface for Headings, Body, Numbers & stats and Code & technical in Settings → Appearance.",
      "Use a font already installed on this device or import a .woff2, .woff, .ttf or .otf file; imported files live only in this browser and never enter the SQLite file.",
      "Use for all roles works from every role with an inline Yes/No confirmation; Reset typefaces in Appearance and Reset to defaults beside Done in the picker confirm the same way.",
      "Missing or broken choices fall back to the bundled default, and reset keeps imported files until you delete them.",
      "Open the Font guide for trusted sources, format steps, licensing and how to commission or make your own typeface.",
    ],
    links: [
      { label: "Choose typefaces", href: "/settings#typefaces" },
      { label: "See what is stored", href: "/about#what-is-stored" },
    ],
  },
  {
    version: "0.4.0",
    date: "2026-12-28",
    title: "Find your keys",
    summary:
      "Settings now walks you through getting free AI and USDA keys with short pop-ups, official links, and a no-signup USDA demo option.",
    details: [
      "Getting a key is now part of Settings instead of a scavenger hunt across provider websites. AI access includes short walkthroughs for Google Gemini (AI Studio), OpenRouter, and GroqCloud, with the provider, base URL, and model values NutriPlan expects. Data sources explains both USDA's shared DEMO_KEY and the free personal key signup path.",
      "The help opens in the same sheet-on-phones, dialog-on-desktop pattern as the rest of the app. Only the pop-up body scrolls, so your place in Settings stays put, and the keys you enter remain in this browser rather than the SQLite file. Every AI and USDA request still appears in External call activity.",
    ],
    changes: [
      "Open step-by-step help for Google Gemini (AI Studio), OpenRouter, and GroqCloud — including the exact provider, base URL, and model to enter.",
      "In Data sources, try USDA's shared DEMO_KEY without signing up, or follow the signup steps for a free personal key with higher limits.",
      "Key help and every other pop-up now open above the page as a sheet on phones or a centred dialog on desktop; only the pop-up body scrolls and the page stays where you were.",
      "Keys stay in this browser and never enter the SQLite file; every AI and USDA call remains listed in External call activity.",
    ],
    links: [
      { label: "Set up AI access", href: "/settings#ai-access" },
      { label: "Open Data sources", href: "/settings#data-sources" },
    ],
  },
  {
    version: "0.3.0",
    date: "2026-12-13",
    title: "Name it your way",
    summary:
      "Recipe ingredients can carry the name your kitchen uses, and new quantities start from household measures.",
    details: [
      "Recipe ingredients now keep the name your kitchen uses while still pointing at the food NutriPlan uses for nutrition. Click a line in a recipe to rename it, see what it is linked to, or swap the linked food without rebuilding the ingredient list.",
      "New quantities start from the unit you actually reach for: paneer, tomato, and onion begin in grams, while eggs count as pieces. Your pinned default and last-used amount still come first, and portion weights stay editable in Foods.",
    ],
    changes: [
      "Click an ingredient in a recipe to rename it, see the food it is linked to, and change that food without rebuilding the line.",
      "Paneer, tomato and onion start in grams; eggs count as pieces — \"1 egg\", \"2 eggs\".",
      "Your pinned default and the amount you used last still come first, and portion weights stay editable in Foods.",
    ],
    links: [
      { label: "Open recipes", href: "/recipes" },
      { label: "Browse foods", href: "/foods" },
    ],
  },
  {
    version: "0.2.0",
    date: "2026-12-12",
    title: "Your keys, your ledger",
    summary:
      "Live food search is now yours to configure, and the activity ledger shows AI calls as soon as they finish.",
    details: [
      "Live food search changed from a fixed shared setup to a key you control. Add a free USDA FoodData Central key in Settings → Data sources; it stays in this browser and never enters the SQLite file. AI connection tests and model listings now write to the activity ledger as soon as they finish, failed attempts included.",
      "This version also made the running build visible: the footer shows a quiet version mark, Settings explains the build, and About holds the release history you are reading now.",
    ],
    changes: [
      "Add your own free USDA FoodData Central key in Settings → Data sources. It stays in this browser and never enters the SQLite file.",
      "AI connection tests and model listings appear in Settings → Activity immediately, including failed attempts.",
      "The app version is now shown in the footer and in Settings, with release notes kept in About.",
    ],
    links: [
      { label: "Open Data sources", href: "/settings#data-sources" },
      { label: "View call activity", href: "/settings#activity" },
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-11",
    title: "The local-first ledger",
    summary:
      "The first public build: one SQLite file you own, no account and no server copy of your diary.",
    details: [
      "The first public build established the local-first loop: choose one SQLite file, open or create it in the browser, and keep every diary entry, plan, and recipe version in that file. There is no account, no NutriPlan server, and no copy of your diary in the cloud.",
      "The starter pack ships with the app rather than in your file, covering USDA reference foods and twenty hand-entered Indian staples. Optional AI features use a provider key you enter yourself, stored only in this browser.",
    ],
    changes: [
      "Open or create the database file you keep; every entry, plan and recipe stays in that file.",
      "Plan meals, keep a diary, save recipe versions and browse a built-in USDA starter pack.",
      "Use optional AI features with your own provider key, stored only in this browser.",
    ],
    links: [
      { label: "See what is stored", href: "/about#what-is-stored" },
      { label: "Browse starter foods", href: "/foods" },
    ],
  },
];

export const APP_VERSION: string = packageJson.version;

export const LATEST_RELEASE: ReleaseNote = RELEASES[0];

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Deterministic display date, independent of the browser's locale. */
export function releaseDateLabel(date: string): string {
  const [year, month, day] = date.split("-");
  const monthName = MONTHS[Number(month) - 1];
  if (!year || !monthName || !day) return date;
  return `${Number(day)} ${monthName} ${year}`;
}
