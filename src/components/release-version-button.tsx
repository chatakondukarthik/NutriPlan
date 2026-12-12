"use client";

import { APP_VERSION } from "@/lib/release";
import { cn } from "@/lib/cn";
import { useReleaseNotes } from "@/components/release-notes";

/** The quiet version mark used in the footer. */
export function ReleaseVersionButton({ className }: { className?: string }) {
  const { openReleaseNotes } = useReleaseNotes();

  return (
    <button
      type="button"
      onClick={openReleaseNotes}
      aria-label={`NutriPlan version ${APP_VERSION}. Open release notes.`}
      title={`What's new in v${APP_VERSION}`}
      className={cn("font-ledger uppercase tracking-[0.18em] transition-colors hover:text-ink", className)}
    >
      v{APP_VERSION}
    </button>
  );
}
