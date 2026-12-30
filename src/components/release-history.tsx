"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { cn } from "@/lib/cn";
import {
  APP_VERSION,
  RELEASES,
  releaseDateLabel,
  type ReleaseLink,
} from "@/lib/release";

const DEFAULT_LIMIT = 3;
const LIMIT_CHOICES = [2, 3, 4, 5] as const;
type ReleaseLimit = (typeof LIMIT_CHOICES)[number] | "all";

/**
 * About's release ledger.
 *
 * Every public build stays in the list; the newest opens by default and older
 * builds keep their short summary visible until someone asks for the full
 * explanation. The newest few are shown first, with the rest one click away,
 * and the list has its own scroll area so a growing history never pushes the
 * rest of the About page down.
 */
export function ReleaseHistory() {
  const [limit, setLimit] = useState<ReleaseLimit>(() =>
    RELEASES.length > DEFAULT_LIMIT ? DEFAULT_LIMIT : "all",
  );
  const [openVersions, setOpenVersions] = useState<Set<string>>(
    () => new Set(RELEASES[0] ? [RELEASES[0].version] : []),
  );
  const baseId = useId();
  const visibleReleases = limit === "all" ? RELEASES : RELEASES.slice(0, limit);
  const limitOptions: readonly ReleaseLimit[] = [
    ...LIMIT_CHOICES.filter((choice) => choice < RELEASES.length),
    "all",
  ];
  const showLimitPicker = limitOptions.length > 1;
  const allOpen = RELEASES.every((release) => openVersions.has(release.version));

  function toggle(version: string) {
    setOpenVersions((current) => {
      const next = new Set(current);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });
  }

  function toggleAll() {
    setOpenVersions(allOpen ? new Set() : new Set(RELEASES.map((release) => release.version)));
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] uppercase tracking-[0.16em] text-faint">
          Showing {visibleReleases.length} of {RELEASES.length} public{" "}
          {RELEASES.length === 1 ? "release" : "releases"} · newest first
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {showLimitPicker ? (
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-[0.14em] text-faint">Show</span>
              <div
                role="group"
                aria-label="Releases to show"
                className="inline-flex items-center rounded-lg border border-line bg-bg/40 p-0.5"
              >
                {limitOptions.map((option) => {
                  const selected = limit === option;
                  return (
                    <button
                      key={String(option)}
                      type="button"
                      onClick={() => setLimit(option)}
                      aria-pressed={selected}
                      className={cn(
                        "rounded-md px-2 py-1 text-[10px] font-medium transition",
                        selected
                          ? "bg-surface text-ink shadow-card"
                          : "text-faint hover:text-ink",
                      )}
                    >
                      {option === "all" ? "All" : option}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <button
            type="button"
            onClick={toggleAll}
            className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-muted transition hover:border-line-strong hover:bg-ink/5 hover:text-ink"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
      </div>

      <ol
        aria-label="Releases"
        className="scroll-stable max-h-[32rem] divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line bg-bg/35"
      >
        {visibleReleases.map((release) => {
          const open = openVersions.has(release.version);
          const panelId = `${baseId}-${release.version.replace(/\./g, "-")}`;
          const current = release.version === APP_VERSION;

          return (
            <li
              key={release.version}
              className={open ? "bg-surface/45" : "transition-colors hover:bg-surface/30"}
            >
              <button
                type="button"
                onClick={() => toggle(release.version)}
                aria-expanded={open}
                aria-controls={panelId}
                className="flex w-full items-start gap-3 px-3.5 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-ledger text-xs font-bold tracking-tight text-ink">
                      v{release.version}
                    </span>
                    <span className="text-[9px] uppercase tracking-[0.16em] text-faint">
                      {releaseDateLabel(release.date)}
                    </span>
                    {current ? (
                      <span className="rounded-full border border-accent/40 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-accent">
                        Current
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-1.5 block font-display text-xs font-semibold text-ink">
                    {release.title}
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted">
                    {release.summary}
                  </span>
                </span>
                <span className="mt-0.5 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[10px] font-medium text-faint">
                  {open ? "Hide" : "Details"}
                  <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                </span>
              </button>

              {open ? (
                <div
                  id={panelId}
                  className="border-t border-line/80 bg-canvas/25 px-3.5 py-3.5"
                >
                  <div className="max-w-2xl space-y-2">
                    {release.details.map((paragraph) => (
                      <p key={paragraph} className="text-xs leading-relaxed text-muted">
                        {paragraph}
                      </p>
                    ))}
                  </div>
                  <p className="mt-3.5 text-[10px] font-semibold uppercase tracking-wide text-faint">
                    What changed
                  </p>
                  <ul className="mt-1.5 space-y-1.5">
                    {release.changes.map((change) => (
                      <li
                        key={change}
                        className="flex gap-2 text-[11px] leading-relaxed text-muted"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-[0.42rem] h-1 w-1 shrink-0 rounded-full bg-accent/70"
                        />
                        <span>{change}</span>
                      </li>
                    ))}
                  </ul>
                  <ReleaseLinks links={release.links} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ReleaseLinks({
  links,
  onNavigate,
}: {
  links?: readonly ReleaseLink[];
  onNavigate?: () => void;
}) {
  if (!links?.length) return null;

  return (
    <div className="mt-3.5 flex flex-wrap gap-2">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          onClick={onNavigate}
          className="inline-flex items-center rounded-lg border border-accent/35 bg-accent/5 px-2.5 py-1.5 text-[11px] font-medium text-accent transition hover:border-accent/60 hover:bg-accent/10"
        >
          {link.label}
        </Link>
      ))}
    </div>
  );
}
