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
export interface ReleaseNote {
  /** Must match `package.json` for the newest entry. */
  version: string;
  /** ISO calendar date, shown without time-zone ambiguity. */
  date: string;
  title: string;
  summary: string;
  changes: readonly string[];
}

/** Newest first. The first entry is what the release dialog shows. */
export const RELEASES: readonly ReleaseNote[] = [
  {
    version: "0.4.0",
    date: "2026-12-28",
    title: "Find your keys",
    summary:
      "Settings now walks you through getting free AI and USDA keys with short pop-ups, official links, and a no-signup USDA demo option.",
    changes: [
      "Open step-by-step help for Google Gemini (AI Studio), OpenRouter, and GroqCloud — including the exact provider, base URL, and model to enter.",
      "In Data sources, try USDA's shared DEMO_KEY without signing up, or follow the signup steps for a free personal key with higher limits.",
      "Key help and every other pop-up now open above the page as a sheet on phones or a centred dialog on desktop; only the pop-up body scrolls and the page stays where you were.",
      "Keys stay in this browser and never enter the SQLite file; every AI and USDA call remains listed in External call activity.",
    ],
  },
  {
    version: "0.3.0",
    date: "2026-12-13",
    title: "Name it your way",
    summary:
      "Recipe ingredients can carry the name your kitchen uses, and new quantities start from household measures.",
    changes: [
      "Click an ingredient in a recipe to rename it, see the food it is linked to, and change that food without rebuilding the line.",
      "Paneer, tomato and onion start in grams; eggs count as pieces — \"1 egg\", \"2 eggs\".",
      "Your pinned default and the amount you used last still come first, and portion weights stay editable in Foods.",
    ],
  },
  {
    version: "0.2.0",
    date: "2026-12-12",
    title: "Your keys, your ledger",
    summary:
      "Live food search is now yours to configure, and the activity ledger shows AI calls as soon as they finish.",
    changes: [
      "Add your own free USDA FoodData Central key in Settings → Data sources. It stays in this browser and never enters the SQLite file.",
      "AI connection tests and model listings appear in Settings → Activity immediately, including failed attempts.",
      "The app version is now shown in the footer and in Settings, with release notes kept in About.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-11",
    title: "The local-first ledger",
    summary:
      "The first public build: one SQLite file you own, no account and no server copy of your diary.",
    changes: [
      "Open or create the database file you keep; every entry, plan and recipe stays in that file.",
      "Plan meals, keep a diary, save recipe versions and browse a built-in USDA starter pack.",
      "Use optional AI features with your own provider key, stored only in this browser.",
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
