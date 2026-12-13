"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { LATEST_RELEASE, releaseDateLabel } from "@/lib/release";
import { hasUnseenRelease, markReleaseSeen } from "@/lib/release-storage";
import { useDialogFocus } from "@/components/use-dialog-focus";

interface ReleaseNotesContextValue {
  openReleaseNotes: () => void;
}

const ReleaseNotesContext = createContext<ReleaseNotesContextValue | null>(null);

export function useReleaseNotes(): ReleaseNotesContextValue {
  const value = useContext(ReleaseNotesContext);
  if (!value) {
    throw new Error("useReleaseNotes must be used inside ReleaseNotesProvider");
  }
  return value;
}

/**
 * One dialog, opened automatically once per release and on demand afterwards.
 *
 * It lives inside the app chrome, so it never covers the file gate and never
 * asks someone to read release notes before they have opened their ledger.
 * The seen marker is a browser preference; opening the same file on another
 * device shows the note there, once.
 */
export function ReleaseNotesProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!hasUnseenRelease()) return;
    const frame = window.requestAnimationFrame(() => setOpen(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const openReleaseNotes = useCallback(() => setOpen(true), []);
  const close = useCallback(() => {
    markReleaseSeen();
    setOpen(false);
  }, []);
  const value = useMemo(() => ({ openReleaseNotes }), [openReleaseNotes]);

  return (
    <ReleaseNotesContext.Provider value={value}>
      {children}
      <ReleaseNotesDialog open={open} onClose={close} />
    </ReleaseNotesContext.Provider>
  );
}

export function ReleaseNotesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const panelRef = useDialogFocus(open, onClose);
  if (!open) return null;
  const release = LATEST_RELEASE;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/55 p-4 backdrop-blur-[2px] sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-notes-title"
        aria-describedby="release-notes-summary"
        tabIndex={-1}
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-card outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-ledger text-[9px] uppercase tracking-[0.22em] text-accent">
              Release notes
            </p>
            <h2
              id="release-notes-title"
              className="mt-1 font-display text-lg font-semibold tracking-tight text-ink"
            >
              What&apos;s new in v{release.version}
            </h2>
            <p className="mt-0.5 text-[10px] text-faint">
              {releaseDateLabel(release.date)} · {release.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close release notes"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink/40 transition hover:bg-ink/5 hover:text-ink"
          >
            ✕
          </button>
        </div>

        <p id="release-notes-summary" className="mt-3 text-xs leading-relaxed text-muted">
          {release.summary}
        </p>
        <ul className="mt-3 space-y-2">
          {release.changes.map((change) => (
            <li key={change} className="flex gap-2 text-[11px] leading-relaxed text-muted">
              <span aria-hidden="true" className="mt-[0.42rem] h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
              <span>{change}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/about#release-notes"
            onClick={onClose}
            className="text-[11px] font-medium text-muted underline underline-offset-2 hover:text-ink"
          >
            Release history
          </Link>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:scale-[0.98]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
