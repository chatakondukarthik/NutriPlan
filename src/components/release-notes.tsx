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
import { ReleaseLinks } from "@/components/release-history";
import { LATEST_RELEASE, releaseDateLabel } from "@/lib/release";
import { hasUnseenRelease, markReleaseSeen } from "@/lib/release-storage";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/modal";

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
  const release = LATEST_RELEASE;

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="release-notes-title"
      describedBy="release-notes-summary"
      size="lg"
      overlayClassName="z-[60] bg-ink/55 sm:backdrop-blur-[2px]"
    >
      <ModalHeader>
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
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink/40 transition hover:bg-ink/5 hover:text-ink"
          >
            ✕
          </button>
        </div>
      </ModalHeader>

      <ModalBody>
        <p id="release-notes-summary" className="text-xs leading-relaxed text-muted">
          {release.summary}
        </p>
        <div className="mt-2 space-y-2">
          {release.details.map((paragraph) => (
            <p key={paragraph} className="text-xs leading-relaxed text-muted">
              {paragraph}
            </p>
          ))}
        </div>
        <ul className="mt-3 space-y-2">
          {release.changes.map((change) => (
            <li key={change} className="flex gap-2 text-[11px] leading-relaxed text-muted">
              <span aria-hidden="true" className="mt-[0.42rem] h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
              <span>{change}</span>
            </li>
          ))}
        </ul>
        <ReleaseLinks links={release.links} onNavigate={onClose} />
      </ModalBody>

      <ModalFooter className="flex flex-wrap items-center justify-between gap-2">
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
          className="min-h-10 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:scale-[0.98] sm:min-h-0"
        >
          Got it
        </button>
      </ModalFooter>
    </Modal>
  );
}
