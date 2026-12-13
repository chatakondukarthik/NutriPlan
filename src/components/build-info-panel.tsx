"use client";

import Link from "next/link";
import { APP_VERSION, LATEST_RELEASE, releaseDateLabel } from "@/lib/release";
import { useReleaseNotes } from "@/components/release-notes";

/**
 * Where the version lives in Settings.
 *
 * The footer has the quiet mark; this panel explains it and offers the same
 * release dialog on demand. It is deliberately not part of the database file:
 * the build identity belongs to the app, not to the household's ledger.
 */
export function BuildInfoPanel() {
  const { openReleaseNotes } = useReleaseNotes();

  return (
    <section
      aria-labelledby="build-info-title"
      className="rounded-2xl border border-line bg-surface p-5 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="build-info-title"
            className="font-display text-sm font-semibold tracking-tight text-ink"
          >
            About this build
          </h2>
          <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-muted">
            NutriPlan is a static, local-first build. Your diary, plans and recipes stay in the
            SQLite file you choose; this version and its release notes stay in the app.
          </p>
        </div>
        <p className="rounded-lg border border-line bg-bg px-2.5 py-1.5 text-right">
          <span className="block font-ledger text-[11px] font-bold tracking-tight text-ink">
            v{APP_VERSION}
          </span>
          <span className="mt-0.5 block text-[9px] uppercase tracking-wider text-faint">
            {releaseDateLabel(LATEST_RELEASE.date)}
          </span>
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={openReleaseNotes}
          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink transition hover:bg-accent-strong active:scale-[0.98]"
        >
          What&apos;s new in v{APP_VERSION}
        </button>
        <Link
          href="/about#release-notes"
          className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-ink/5"
        >
          Release history
        </Link>
      </div>
    </section>
  );
}
