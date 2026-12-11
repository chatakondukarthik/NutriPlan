"use client";

import { useId, useState, useTransition } from "react";
import { setActivityRetentionAction } from "@/app/actions";
import { ACTIVITY_LOG_LIMIT, ACTIVITY_LOG_TTL_DAYS } from "@/lib/activity-retention-limits";
import { cn } from "@/lib/cn";

/**
 * The log-storage control lives inside the activity panel: the cap and TTL
 * describe the rows someone is looking at, so that is where the choice belongs.
 * These rows are diagnostics on this device, not a server record or a bill.
 */
export function ActivityRetentionControl({ initial }: { initial: boolean }) {
  const [enabled, setEnabled] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const hintId = useId();

  function update(next: boolean): void {
    setEnabled(next);
    setMessage(null);
    startTransition(async () => {
      const result = await setActivityRetentionAction(next);
      if (!result.ok) {
        setEnabled(!next);
        setMessage(result.message ?? "Could not save.");
        return;
      }
      const removed = (result.aiDeleted ?? 0) + (result.usdaDeleted ?? 0);
      setMessage(
        removed > 0
          ? `Saved. Removed ${removed} old log ${removed === 1 ? "row" : "rows"}.`
          : "Saved.",
      );
    });
  }

  return (
    <div
      role="group"
      aria-label="Call log retention"
      className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-bg px-3 py-2.5"
    >
      <div className="min-w-0">
        <div className="text-[11px] font-semibold text-ink">Call log retention</div>
        <p id={hintId} className="mt-0.5 max-w-xl text-[10px] leading-relaxed text-muted">
          Keep the newest {ACTIVITY_LOG_LIMIT} AI calls and {ACTIVITY_LOG_LIMIT} USDA lookups;
          discard rows older than {ACTIVITY_LOG_TTL_DAYS} days. Everything stays in this
          browser&apos;s local database.
        </p>
        <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-faint">
          {enabled
            ? `On · ${ACTIVITY_LOG_LIMIT} per log · ${ACTIVITY_LOG_TTL_DAYS} days`
            : "Off · all rows kept until you clear them"}
        </p>
        {message && (
          <p role="status" className="mt-1 text-[10px] text-muted">
            {message}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Limit call log retention"
        aria-describedby={hintId}
        disabled={pending}
        onClick={() => update(!enabled)}
        className={cn(
          "relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition disabled:opacity-60",
          enabled ? "bg-accent" : "bg-ink/15",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-surface shadow-sm transition-transform",
            enabled ? "translate-x-4" : "translate-x-0",
          )}
        />
      </button>
    </div>
  );
}
