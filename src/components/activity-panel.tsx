"use client";

import { useMemo, useState } from "react";
import { ActivityRetentionControl } from "@/components/activity-retention";
import type { ActivityGroup, ActivityResult } from "@/lib/ai/activity";

type Filter = "all" | "ai" | "usda" | "failed" | "network";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Everything" },
  { id: "ai", label: "AI calls" },
  { id: "usda", label: "USDA" },
  { id: "failed", label: "Failed" },
  { id: "network", label: "Network only" },
];

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function time(value: string): string {
  // Ledger stamps are ISO UTC. Formatting via Intl differs between the server
  // and the browser locale, which caused a hydration mismatch on recipe pages.
  // Keep the calendar date too: the log now spans days, not just today.
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return iso ? `${iso[1]} · ${iso[2]} UTC` : value;
}

function duration(ms: number | null): string {
  return ms == null ? "—" : `${ms < 1000 ? ms : Math.round(ms / 100) / 10}s`;
}

function tokens(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function statusClass(status: string): string {
  if (status === "ok" || status === "probe") return "border-leaf/40 bg-leaf/10 text-leaf";
  if (status === "failed") return "border-danger/40 bg-danger/10 text-danger-ink";
  return "border-line bg-bg text-muted";
}

function sourceClass(source: "ai" | "usda"): string {
  return source === "ai"
    ? "border-activity-ai/40 bg-activity-ai/10 text-activity-ai"
    : "border-activity-usda/40 bg-activity-usda/10 text-activity-usda";
}

function GroupCard({ group }: { group: ActivityGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="overflow-hidden rounded-xl border border-line bg-bg">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-surface"
      >
        <span className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${sourceClass(group.source)}`}>
          {group.source}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-ink">{group.title}</span>
          <span className="mt-0.5 block text-[10px] leading-snug text-muted">{group.why}</span>
          <span className="mt-1 block font-mono text-[9px] text-ink/35">
            {time(group.startedAt)} · group {shortId(group.groupId)} · {group.attempts} row{group.attempts === 1 ? "" : "s"}
            {group.tokens > 0 ? ` · ${tokens(group.tokens)} tokens` : ""}
            {group.networkCalls > 0 ? ` · ${group.networkCalls} network` : " · no network"}
          </span>
        </span>
        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${statusClass(group.status)}`}>
          {group.status}
        </span>
        <span className="mt-1 shrink-0 text-ink/35" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <div className="border-t border-line px-3 py-2">
          <ul className="divide-y divide-line">
            {group.events.map((event) => (
              <li key={event.id} className="grid gap-1 py-2 sm:grid-cols-[7rem_1fr_auto] sm:gap-3">
                <span className="font-mono text-[9px] text-ink/40">{time(event.createdAt)}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-medium text-ink">{event.detail}</span>
                  <span className="mt-0.5 block text-[10px] text-muted">{event.why}</span>
                  <span className="mt-0.5 block text-[9px] leading-snug text-ink/50">{event.contextSummary}</span>
                  {event.prompt && (
                    <details className="mt-1 rounded border border-line bg-surface-2/60 px-2 py-1">
                      <summary className="cursor-pointer text-[10px] font-medium text-ink/70">
                        Exact prompt sent
                        {event.promptTruncated ? " (truncated)" : ""}
                      </summary>
                      <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-ink/75">
                        {event.prompt}
                      </pre>
                    </details>
                  )}
                  {event.usdaQuery && (
                    <span className="mt-0.5 block break-words font-mono text-[9px] text-ink/55">
                      Exact query: “{event.usdaQuery}”
                    </span>
                  )}
                  {event.error && (
                    <span className="mt-0.5 block truncate font-mono text-[9px] text-danger-ink" title={event.error}>
                      {event.error}
                    </span>
                  )}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                  {event.attempt != null && (
                    <span className="rounded border border-line px-1 py-0.5 font-mono text-[9px] text-muted">
                      try {event.attempt + 1}
                    </span>
                  )}
                  {event.tokens > 0 && (
                    <span className="rounded border border-line px-1 py-0.5 font-mono text-[9px] text-muted">
                      {tokens(event.tokens)} tok
                    </span>
                  )}
                  {event.cache && (
                    <span className="rounded border border-line px-1 py-0.5 font-mono text-[9px] text-muted">
                      {event.cache}
                    </span>
                  )}
                  <span className="rounded border border-line px-1 py-0.5 font-mono text-[9px] text-muted">
                    {duration(event.latencyMs)}
                  </span>
                  <span className={`rounded border px-1 py-0.5 text-[9px] font-semibold uppercase ${statusClass(event.status)}`}>
                    {event.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/**
 * The one activity UI used in Settings, the recipe dialog and recipe pages.
 * It is deliberately dense and expandable: the summary answers "did this
 * cost me anything?", and expanding a row answers "why did it happen?"
 * Settings opts into a bounded, keyboard-scrollable log so a long ledger
 * does not stretch the whole page.
 */
export function ActivityPanel({
  id,
  activity,
  title = "External call activity",
  lead,
  scrollable = false,
  retentionEnabled,
}: {
  id?: string;
  activity: ActivityResult;
  title?: string;
  lead?: string;
  scrollable?: boolean;
  /** Settings only: show the local log cap beside the rows it governs. */
  retentionEnabled?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const groups = useMemo(() => {
    return activity.groups.filter((group) => {
      if (filter === "all") return true;
      if (filter === "ai" || filter === "usda") return group.source === filter;
      if (filter === "failed") return group.failedAttempts > 0;
      return group.networkCalls > 0;
    });
  }, [activity.groups, filter]);

  if ("unavailable" in activity) {
    return (
      <section id={id} aria-labelledby="activity-panel-title" className="mt-5 scroll-mt-24 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 id="activity-panel-title" className="font-display text-sm font-semibold tracking-tight text-ink">
          {title}
        </h2>
        <p role="status" className="mt-3 rounded-lg border border-warn-line bg-warn-soft px-3 py-3 text-[11px] text-warn-ink">
          Activity unavailable — {activity.message}
        </p>
        <p className="mt-2 text-[10px] leading-relaxed text-muted">
          No call counts are shown because the ledger could not be read. Settings and the saved
          recipe page still show the durable rows when they are reachable.
        </p>
        {retentionEnabled !== undefined && (
          <ActivityRetentionControl initial={retentionEnabled} />
        )}
      </section>
    );
  }

  return (
    <section id={id} aria-labelledby="activity-panel-title" className="mt-5 scroll-mt-24 rounded-2xl border border-line bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="activity-panel-title" className="font-display text-sm font-semibold tracking-tight text-ink">
            {title}
          </h2>
          <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-muted">
            {lead ??
              "The newest retained model attempts and FoodData Central lookups on this device — including retries, failures and cache hits. Expand a group to see why it happened."}
          </p>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter activity">
          {FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setFilter(option.id)}
              aria-pressed={filter === option.id}
              className={`rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                filter === option.id
                  ? "border-accent bg-accent/15 font-semibold text-ink"
                  : "border-line text-muted hover:border-line-strong hover:bg-ink/5 hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "AI attempts", value: tokens(activity.aiAttempts) },
          { label: "AI tokens", value: tokens(activity.promptTokens + activity.completionTokens) },
          { label: "USDA network", value: tokens(activity.usdaNetworkCalls) },
          { label: "USDA cached", value: tokens(activity.usdaCacheHits) },
        ].map((cell) => (
          <div key={cell.label} className="rounded-lg border border-line bg-bg px-2.5 py-2">
            <dt className="text-[9px] uppercase tracking-wider text-ink/40">{cell.label}</dt>
            <dd className="mt-0.5 font-ledger text-sm font-semibold text-ink">{cell.value}</dd>
          </div>
        ))}
      </dl>

      {retentionEnabled !== undefined && (
        <ActivityRetentionControl initial={retentionEnabled} />
      )}

      <details className="mt-3 rounded-lg border border-line bg-bg px-3 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide text-muted">
          How calls are counted
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-[10px] leading-relaxed text-muted">
          <li>The panel shows the newest retained rows, including calls from earlier days. Settings controls the local cap.</li>
          <li>Planning is <strong>one logical AI call</strong>; attached photos ride in that same call, not a separate one.</li>
          <li>Saving a reviewed recipe makes <strong>zero</strong> AI calls. One plan call can propose every new food; each ✨ estimate or AI revision is its own call, and only when you click it.</li>
          <li>After-save nutrition fill is <strong>0–N background calls</strong> — one per newly saved food with unknown nutrients, capped at 50. It never blocks the save.</li>
          <li>Retries, fallbacks and Settings connection checks each take a slot even if they fail, so attempts — not just successes — appear here.</li>
          <li>USDA search and detail reads only happen after you ask. Cache hits are shown, but are not counted as network spend.</li>
        </ul>
      </details>

      {groups.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-muted">
          {activity.groups.length === 0
            ? "No external calls are in the retained log. New calls appear here; older rows may be pruned by the local retention setting."
            : filter === "ai"
              ? "No AI calls are in the retained log. A row is written only when an attempt is made, so add or check a key in Settings → AI access. Older rows may have been pruned by the local retention setting."
              : filter === "usda"
                ? "No USDA lookups are in the retained log. Live search needs your own free USDA key in Settings → Data sources."
                : filter === "failed"
                  ? "No failed calls are in the retained log."
                  : "No call in the retained log reached a provider network. Cache hits appear under Everything or USDA."}
        </p>
      ) : scrollable ? (
        <div
          role="region"
          aria-label="External call activity log"
          tabIndex={0}
          className="mt-4 max-h-[24rem] overflow-y-auto overscroll-contain rounded-lg border border-line bg-bg p-1.5 pr-2.5 [scrollbar-gutter:stable] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:max-h-[28rem]"
        >
          <ul className="space-y-2">
            {groups.map((group) => (
              <GroupCard key={group.key} group={group} />
            ))}
          </ul>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {groups.map((group) => (
            <GroupCard key={group.key} group={group} />
          ))}
        </ul>
      )}
    </section>
  );
}
