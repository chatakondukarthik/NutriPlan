"use client";

import { useId, useState } from "react";
import { getUsdaKey, setUsdaKey } from "@/lib/food-sources/usda-key";

const SIGNUP_URL = "https://fdc.nal.usda.gov/api-key-signup.html";
const MAX_KEY_LENGTH = 4_096;

/**
 * The USDA key is the one credential a live lookup needs.
 *
 * There is no shared or demo key: FoodData Central quota belongs to the person
 * doing the search, and a key pasted here is theirs. Like the AI keys it stays
 * in this browser's `localStorage`, never in the SQLite file that may be shared
 * or archived.
 *
 * The field is deliberately blank even when a key is stored. Re-reading a
 * secret into the DOM serves no purpose; the status line says whether a key is
 * present, and replacing it is one paste away.
 */
export function DataSourcesPanel() {
  const [saved, setSaved] = useState(() => getUsdaKey() !== null);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const hintId = useId();

  function save() {
    const value = key.trim();
    if (!value) {
      setMessage("Paste a key first.");
      return;
    }
    if (value.length > MAX_KEY_LENGTH) {
      setMessage("That key is too long.");
      return;
    }

    setUsdaKey(value);
    const stored = getUsdaKey();
    if (stored !== value) {
      setSaved(stored !== null);
      setMessage(
        stored
          ? "Could not replace the key. The previous key is still saved."
          : "Could not save the key. Allow site data for this browser and try again.",
      );
      return;
    }

    setSaved(true);
    setKey("");
    setMessage("Saved. Live USDA search will use this key.");
  }

  function remove() {
    setUsdaKey(null);
    if (getUsdaKey() !== null) {
      setSaved(true);
      setMessage("Could not remove the key. Clear this site's data in the browser and try again.");
      return;
    }
    setSaved(false);
    setKey("");
    setMessage("Removed. Live USDA search will ask for a key again.");
  }

  return (
    <section
      id="data-sources"
      aria-labelledby="data-sources-title"
      className="rounded-lg border border-line bg-surface p-4"
    >
      <h2
        id="data-sources-title"
        className="font-display text-sm font-semibold tracking-tight text-ink"
      >
        Data sources
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        Live FoodData Central search uses a free USDA key. NutriPlan does not ship a shared or
        demo key, so each lookup spends the quota of the person using this browser.
      </p>

      <label
        htmlFor="usda-key"
        className="mt-4 block text-[10px] font-semibold uppercase tracking-wider text-faint"
      >
        USDA FoodData Central key
      </label>
      <div className="mt-2 flex flex-wrap items-start gap-2">
        <input
          id="usda-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            save();
          }}
          placeholder={saved ? "configured — paste a new key to replace" : "paste key"}
          aria-describedby={hintId}
          className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1.5 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
        />
        <button
          type="button"
          onClick={save}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
        >
          Save key
        </button>
        {saved && (
          <button
            type="button"
            onClick={remove}
            className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-warn"
          >
            Remove key
          </button>
        )}
      </div>

      <p id={hintId} className="mt-2 text-[10px] leading-relaxed text-muted">
        Stored only in this browser&apos;s local storage — never in the SQLite file, and never sent
        to NutriPlan. Requests go directly from this browser to api.nal.usda.gov. On a shared
        browser profile, anyone using it can read the key.
      </p>
      <p className="mt-1 text-[10px] leading-relaxed text-muted">
        {saved ? "Key saved in this browser." : "No USDA key saved."}{" "}
        <a
          href={SIGNUP_URL}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-accent underline underline-offset-2"
        >
          Get a free key from USDA
        </a>
        .
      </p>
      {message && (
        <p role="status" className="mt-2 text-[10px] text-muted">
          {message}
        </p>
      )}
    </section>
  );
}
