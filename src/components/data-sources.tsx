"use client";

import { useId, useState } from "react";
import { KeyGuideCode, KeyGuideDialog, type KeyGuide } from "@/components/key-guide-dialog";
import { getUsdaKey, setUsdaKey } from "@/lib/food-sources/usda-key";

const SIGNUP_URL = "https://fdc.nal.usda.gov/api-key-signup.html";
const GUIDE_URL = "https://fdc.nal.usda.gov/api-guide.html";
const DEMO_KEY = "DEMO_KEY";
const MAX_KEY_LENGTH = 4_096;

type UsdaGuideId = "demo" | "personal";

/**
 * The USDA key is the one credential a live lookup needs.
 *
 * NutriPlan ships no shared key and never falls back to one automatically:
 * FoodData Central quota belongs to the person doing the search. The panel
 * offers two clear paths — USDA's public `DEMO_KEY` for a quick try without
 * signup, or a free personal key with higher limits. Whichever is saved stays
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
  const [guide, setGuide] = useState<UsdaGuideId | null>(null);
  const hintId = useId();

  function fillDemoKey() {
    setKey(DEMO_KEY);
    setMessage(`${DEMO_KEY} is in the key field. Press Save key to use it.`);
    setGuide(null);
  }

  const guides: Record<UsdaGuideId, KeyGuide> = {
    demo: {
      kicker: "USDA FoodData Central · Demo key",
      title: "Try live USDA search without signing up",
      intro: (
        <>
          USDA&apos;s API accepts the literal key <KeyGuideCode>{DEMO_KEY}</KeyGuideCode> for
          trying FoodData Central before creating a personal key. It is shared by everyone, so
          the limits are low.
        </>
      ),
      fields: [{ label: "Key to enter", value: DEMO_KEY }],
      steps: [
        <>
          Click <strong>Use DEMO_KEY in key field</strong> below, or type{" "}
          <KeyGuideCode>{DEMO_KEY}</KeyGuideCode> exactly into{" "}
          <strong>USDA FoodData Central key</strong>.
        </>,
        <>
          Press <strong>Save key</strong>.
        </>,
        <>
          Live USDA search now works within USDA&apos;s demo limits: 30 requests per IP address
          per hour and 50 requests per IP address per day.
        </>,
        <>
          If a search reports a rate limit, wait a minute or switch to a free personal key
          (1,000 requests per IP address per hour).
        </>,
      ],
      links: [
        { href: GUIDE_URL, label: "USDA API guide — demo key limits" },
        { href: SIGNUP_URL, label: "USDA — get a free personal key" },
      ],
      note: (
        <>
          No registration and no personal data. Like every key entered here,{" "}
          <KeyGuideCode>DEMO_KEY</KeyGuideCode> stays in this browser and never enters the
          SQLite file. Every live USDA request is listed in{" "}
          <strong>External call activity</strong> on this page.
        </>
      ),
      action: { label: "Use DEMO_KEY in key field", onClick: fillDemoKey },
    },
    personal: {
      kicker: "USDA FoodData Central · Personal key",
      title: "Get a free personal USDA key",
      intro: (
        <>
          A FoodData Central key is free and gives the default limit of 1,000 requests per IP
          address per hour — higher than the shared demo key.
        </>
      ),
      steps: [
        <>
          Open USDA&apos;s API key signup page (link below), enter your email address, and
          complete the signup form.
        </>,
        <>
          Check your inbox for the key from USDA (look in spam if it does not arrive).
        </>,
        <>
          Return to Settings → Data sources, paste the key into{" "}
          <strong>USDA FoodData Central key</strong>, and press <strong>Save key</strong>.
        </>,
      ],
      links: [
        { href: SIGNUP_URL, label: "USDA FoodData Central — API key signup" },
        { href: GUIDE_URL, label: "USDA API guide — rate limits" },
      ],
      note: (
        <>
          USDA deactivates keys found in public code, so keep yours private. On a shared browser
          profile, anyone using it can read the stored key. Every live USDA request is listed in{" "}
          <strong>External call activity</strong> on this page.
        </>
      ),
    },
  };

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
      className="scroll-mt-24 rounded-lg border border-line bg-surface p-4"
    >
      <h2
        id="data-sources-title"
        className="font-display text-sm font-semibold tracking-tight text-ink"
      >
        Data sources
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        Live FoodData Central search uses a USDA key. Try the no-signup demo key for a quick
        start, or get a free personal key with higher limits. NutriPlan does not ship a shared
        key or use one automatically, so each lookup spends the quota saved in this browser.
      </p>

      <div className="mt-3 rounded-md border border-line bg-bg p-3">
        <p className="text-xs font-medium">Choose how to get a key</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setGuide("demo")}
            className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-medium hover:border-line-strong hover:bg-ink/5"
          >
            Try DEMO_KEY (no signup)
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setGuide("personal")}
            className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-medium hover:border-line-strong hover:bg-ink/5"
          >
            Get a personal key
          </button>
        </div>
      </div>
      <KeyGuideDialog guide={guide ? guides[guide] : null} onClose={() => setGuide(null)} />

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
        {saved ? "Key saved in this browser." : "No USDA key saved."} Use the key options above
        for step-by-step help and official USDA links.
      </p>
      {message && (
        <p role="status" className="mt-2 text-[10px] text-muted">
          {message}
        </p>
      )}
    </section>
  );
}
