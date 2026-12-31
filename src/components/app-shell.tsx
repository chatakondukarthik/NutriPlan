"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ReleaseNotesProvider } from "@/components/release-notes";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import EmberField from "@/components/ember-field";
import RouteMotif from "@/components/route-motif";
import { SpiceGlow } from "@/components/spice-glow";
import {
  closeOpenDatabase,
  createDatabaseFile,
  dismissNotice,
  initializeFileState,
  openDatabaseFile,
  openRememberedFile,
  reconnectFile,
  recoverBrowserCopy,
  reloadFromDisk,
  saveCopy,
  saveDatabase,
  takeOverEditing,
  type FileState,
} from "@/lib/browser-file";
import { useFileState } from "@/lib/use-file-state";
import { useDbData } from "@/lib/client-store";
import { getActivePersonId } from "@/lib/person-server";
import { listPeople } from "@/lib/db/people";
import { cn } from "@/lib/cn";

/**
 * The file gate.
 *
 * A static page has no server to read a database, so this is the first thing
 * every route renders: a centred invitation to open or create the one SQLite
 * file that holds the household. The page inside `children` is not rendered
 * until a database is open, which also keeps every DB-backed page out of the
 * build-time prerender.
 *
 * The gate is also the welcome. Its rim draws itself and the words rise once
 * on first paint; there is no separate splash to sit through. When a browser
 * can restore the last file, the gate becomes the app with a short arrival
 * fade instead of asking the person to reconnect.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const file = useFileState();
  const openingName = useDelayedValue(file.transitioning, 180);

  useEffect(() => {
    void initializeFileState();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      if (file.status !== "open") return;
      event.preventDefault();
      if (!file.dirty || file.busy || file.readOnly) return;
      if (file.mode === "handle") void saveDatabase();
      else void saveCopy();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [file.status, file.mode, file.dirty, file.busy, file.readOnly]);

  return (
    <div className="relative flex min-h-[100dvh] flex-col">
      <EmberField />
      <SpiceGlow />
      <RouteMotif />
      {file.status === "open" ? (
        <ReleaseNotesProvider>
          <AppChrome file={file}>{children}</AppChrome>
        </ReleaseNotesProvider>
      ) : (
        <StartScreen file={file} />
      )}
      <AnimatePresence>
        {openingName ? <OpeningVeil key="opening" name={openingName} /> : null}
      </AnimatePresence>
    </div>
  );
}

/** Show a fast operation only if it is slow enough to notice. */
function useDelayedValue(value: string | null, delay: number): string | null {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!value) {
      setShown(null);
      return;
    }
    setShown(null);
    const timer = setTimeout(() => setShown(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return shown;
}

function AppChrome({ file, children }: { file: FileState; children: ReactNode }) {
  const people = useDbData(() => listPeople(), []);
  const activePersonId = useDbData(() => getActivePersonId(), []);

  return (
    <div
      id="app-scroll"
      className="app-enter relative flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <SiteHeader
        activePersonId={activePersonId}
        people={people.map((person) => ({
          id: person.id,
          displayName: person.displayName,
        }))}
      />
      <FileBar file={file} />
      <div id="main-content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
        {children}
      </div>
      <SiteFooter />
    </div>
  );
}

/* ------------------------------------------------------------------ start */

function StartScreen({ file }: { file: FileState }) {
  const checking = file.initializing;
  const changed = !checking && file.rememberedChanged;
  const recovery = !checking && Boolean(file.recovery?.dirty) && !changed;

  return (
    <main className="relative mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-5 py-12">
      <GateRim />

      <div className="relative">
        <div className="gate-rise flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-11 w-11 place-items-center rounded-2xl bg-accent font-display text-xl font-bold text-accent-ink shadow-card"
          >
            N
          </span>
          <div>
            <p className="font-display text-lg font-semibold leading-none tracking-tight">
              NutriPlan
            </p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.16em] text-ink/40">
              Local kitchen ledger
            </p>
          </div>
        </div>

        <h1 className="gate-rise gate-delay-1 mt-10 max-w-2xl font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink sm:text-[42px]">
          Your food diary is a file you own.
        </h1>
        <p className="gate-rise gate-delay-2 mt-4 max-w-xl text-sm leading-relaxed text-ink/60">
          NutriPlan has no account and no server copy. Every entry, recipe and plan is stored in one
          SQLite file on this device. Open the file you keep, or start a new one.
        </p>

        {file.error && (
          <p
            role="alert"
            className="gate-rise gate-delay-2 mt-6 rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-xs leading-relaxed text-warn-ink"
          >
            {file.error}
          </p>
        )}

        {checking ? (
          <CheckingRow />
        ) : (
          <>
            {changed && <ChangedFileCard file={file} />}
            {recovery && <RecoveryCard file={file} />}

            <div className="gate-rise gate-delay-3 mt-8 grid gap-3 sm:grid-cols-2">
              {file.rememberedFile && !changed && (
                <Choice
                  title={`Continue with ${file.rememberedName}`}
                  body="This browser remembers the file. It is checked before the app reads it; your browser may ask for one click."
                  action="Reconnect"
                  busy={file.busy}
                  onClick={() => void reconnectFile()}
                  primary
                />
              )}
              <Choice
                title={file.rememberedFile ? "Open another file" : "Open your file"}
                body="Choose an existing NutriPlan .sqlite file. The browser reads it into memory and never uploads it."
                action="Open file"
                busy={file.busy}
                onClick={() => void openDatabaseFile()}
                primary={!file.rememberedFile || changed || recovery}
              />
              <Choice
                title="Start a new file"
                body={
                  file.supportsInPlaceSave
                    ? "Create a fresh database and choose where to keep it. Saving replaces that same file."
                    : "Create a fresh database. This browser downloads it; later saves download a new copy you replace yourself."
                }
                action={file.supportsInPlaceSave ? "Create file" : "Create and download"}
                busy={file.busy}
                onClick={() => void createDatabaseFile()}
              />
            </div>
          </>
        )}

        <p className="gate-rise gate-delay-4 mt-6 max-w-2xl text-[11px] leading-relaxed text-ink/40">
          {file.supportsInPlaceSave
            ? "This browser supports live save-back, so Save replaces the file in place."
            : "This browser cannot replace a local file directly. Use Save a copy after changes and put the new file where you keep it. Do not keep two copies and switch between them."}
        </p>

        <details className="gate-rise gate-delay-5 mt-8 rounded-xl border border-line bg-surface/70 px-4 py-3 text-[11px] leading-relaxed text-ink/55">
          <summary className="cursor-pointer font-medium text-ink/70">
            What leaves this device?
          </summary>
          <p className="mt-2">
            Nothing, unless you explicitly use an AI feature, USDA search or a barcode lookup. Those
            calls go straight from this browser to the provider using keys you paste in Settings.
            The keys are kept in this browser, not in the database file. Back up the .sqlite file
            yourself; losing it loses the diary.
          </p>
          <p className="mt-2">
            The browser also keeps a working copy so a reload or reopened tab can continue from the
            open file and restore unsaved edits. That copy is a convenience inside this browser,
            not the backup. Clearing site data removes it.
          </p>
        </details>
      </div>
    </main>
  );
}

function GateRim() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg
        viewBox="0 0 460 460"
        fill="none"
        className="absolute -right-28 top-1/2 hidden h-[580px] w-[580px] -translate-y-1/2 text-gold/25 md:block"
      >
        <circle
          cx="230"
          cy="230"
          r="196"
          stroke="currentColor"
          strokeWidth="1"
          pathLength={1}
          className="gate-rim"
        />
        <circle
          cx="230"
          cy="230"
          r="170"
          stroke="currentColor"
          strokeWidth="0.6"
          pathLength={1}
          className="gate-rim gate-rim-late"
        />
        <circle
          cx="230"
          cy="230"
          r="214"
          stroke="currentColor"
          strokeWidth="0.5"
          strokeDasharray="2 11"
          opacity="0.55"
        />
      </svg>
    </div>
  );
}

function CheckingRow() {
  return (
    <div className="gate-rise gate-delay-3 mt-8 flex items-center gap-3 rounded-2xl border border-line bg-surface/70 px-4 py-3 text-xs text-ink/55">
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-50" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
      </span>
      Looking for your last ledger…
    </div>
  );
}

function ChangedFileCard({ file }: { file: FileState }) {
  return (
    <section className="gate-rise gate-delay-3 mt-6 rounded-2xl border border-warn-line bg-warn-soft p-4 shadow-card">
      <h2 className="text-sm font-semibold tracking-tight text-warn-ink">
        Your file changed on disk
      </h2>
      <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-warn-ink/80">
        This browser last saw a different version of {file.rememberedName}. Open the latest file
        {file.recovery?.dirty ? ", or recover the unsaved changes this browser still has" : ""}.
        Nothing has been written to either copy.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={file.busy}
          onClick={() => void openRememberedFile()}
          className="rounded-lg bg-warn-ink px-3 py-1.5 text-[11px] font-semibold text-canvas transition hover:opacity-90 disabled:cursor-wait disabled:opacity-50"
        >
          Open latest file
        </button>
        {file.recovery?.dirty && (
          <button
            type="button"
            disabled={file.busy}
            onClick={() => void recoverBrowserCopy()}
            className="rounded-lg border border-warn-line px-3 py-1.5 text-[11px] font-medium text-warn-ink transition hover:bg-warn-ink/5 disabled:cursor-wait disabled:opacity-50"
          >
            Recover unsaved changes
          </button>
        )}
      </div>
    </section>
  );
}

function RecoveryCard({ file }: { file: FileState }) {
  const when = file.recovery ? formatWhen(file.recovery.savedAt) : "the last session";
  return (
    <section className="gate-rise gate-delay-3 mt-6 rounded-2xl border border-accent/25 bg-accent/[0.06] p-4 shadow-card">
      <h2 className="text-sm font-semibold tracking-tight text-ink">Unsaved changes are waiting</h2>
      <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-ink/60">
        This browser kept the edits from {when}. They are only in the browser&apos;s working copy,
        not in your .sqlite file yet. Open them, then save or download a copy.
      </p>
      <button
        type="button"
        disabled={file.busy}
        onClick={() => void recoverBrowserCopy()}
        className="mt-3 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-strong disabled:cursor-wait disabled:opacity-50"
      >
        Open working copy
      </button>
    </section>
  );
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "the last session";
  }
}

function Choice({
  title,
  body,
  action,
  busy,
  onClick,
  primary,
}: {
  title: string;
  body: string;
  action: string;
  busy: boolean;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <section className="flex flex-col rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
      <p className="mt-1 flex-1 text-[11px] leading-relaxed text-ink/50">{body}</p>
      <button
        type="button"
        disabled={busy}
        onClick={onClick}
        className={cn(
          "mt-4 rounded-lg px-4 py-2 text-xs font-semibold transition active:scale-[0.98] disabled:cursor-wait disabled:opacity-50",
          primary
            ? "bg-accent text-accent-ink hover:bg-accent-strong"
            : "border border-line bg-surface text-ink hover:bg-ink/5",
        )}
      >
        {busy ? "Working…" : action}
      </button>
    </section>
  );
}

/* -------------------------------------------------------------------- veil */

function OpeningVeil({ name }: { name: string }) {
  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      className="opening-veil fixed inset-0 z-50 grid place-items-center bg-canvas/85 px-5"
    >
      <div className="opening-card w-full max-w-xs rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
        <PlateGlyph className="mx-auto h-14 w-14 text-accent" />
        <p className="mt-4 font-display text-lg font-semibold tracking-tight text-ink">
          Opening your ledger
        </p>
        <p className="mx-auto mt-1 max-w-[18rem] truncate text-xs text-ink/50">{name}</p>
        <span className="mx-auto mt-4 block h-0.5 w-32 overflow-hidden rounded-full bg-ink/10">
          <span className="open-progress block h-full w-1/2 rounded-full bg-accent" />
        </span>
      </div>
    </motion.div>
  );
}

function PlateGlyph({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="32" cy="32" r="16" stroke="currentColor" strokeWidth="0.9" opacity="0.55" />
      <path
        d="M22 31.5c0 6.4 4.4 10.5 10 10.5s10-4.1 10-10.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path d="M17 45.5h30" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

/* -------------------------------------------------------------------- bar */

function FileBar({ file }: { file: FileState }) {
  const inPlace = file.mode === "handle";
  const canCopy = file.dirty && !file.busy;
  const canSaveToFile = canCopy && !file.readOnly && !file.conflict;

  return (
    <div className="border-b border-line/60 bg-surface/55">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <DatabaseIcon />
          <span className="max-w-[15rem] truncate font-medium text-ink/70">{file.name}</span>
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
              file.readOnly
                ? "bg-warn-soft text-warn-ink"
                : file.dirty
                  ? "bg-accent/10 text-accent"
                  : "bg-ink/[0.06] text-ink/40",
            )}
          >
            {file.readOnly ? "read-only" : file.dirty ? "unsaved" : "saved"}
          </span>
          {file.restored && (
            <span className="shrink-0 rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-ink/45">
              browser copy
            </span>
          )}
          <span className="hidden text-ink/30 sm:inline">
            {file.size > 0 ? `${Math.round(file.size / 1024).toLocaleString()} KB` : ""}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {inPlace && (
            <BarButton
              onClick={() => void saveDatabase()}
              primary
              disabled={!canSaveToFile}
              title={
                !file.dirty
                  ? "No unsaved changes"
                  : file.conflict
                    ? "Resolve the file conflict first; Save a copy keeps your edits"
                    : "Write the whole database back to the file"
              }
            >
              Save
            </BarButton>
          )}
          <BarButton
            onClick={() => void saveCopy()}
            primary={!inPlace}
            disabled={!canCopy}
            title={file.dirty ? "Download a copy you can keep" : "No unsaved changes to copy"}
          >
            {inPlace ? "Save as copy" : "Save a copy"}
          </BarButton>
          {file.restored && file.rememberedFile && (
            <BarButton onClick={() => void reconnectFile()} disabled={file.busy}>
              Reconnect
            </BarButton>
          )}
          <BarButton onClick={() => void openDatabaseFile()} disabled={file.busy}>
            Open…
          </BarButton>
          <BarButton
            onClick={() => {
              closeOpenDatabase();
            }}
            disabled={file.busy}
            title="Close the file in this tab"
          >
            Close
          </BarButton>
        </div>
      </div>

      {(file.error || file.conflict || file.readOnly || file.notice || file.restored) && (
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-5 pb-1.5 text-[11px] leading-relaxed">
          {file.error ? (
            <span role="alert" className="text-warn-ink">
              {file.error}
            </span>
          ) : null}
          {file.conflict ? (
            <span className="text-warn-ink">
              {file.conflict === "peer"
                ? "Another tab saved this file. Reload to see its changes before you save."
                : file.restored && file.dirty
                  ? "This working copy is based on an older version of the file. Save a copy to keep these edits; Save will not overwrite the file."
                  : "The file changed on disk since this tab read it."}
            </span>
          ) : null}
          {file.readOnly && !file.conflict ? (
            <span className="text-warn-ink">
              Another tab is editing this file. This tab will not write.
            </span>
          ) : null}
          {file.notice && !file.conflict && !file.readOnly ? (
            <span className="text-ink/50">{file.notice}</span>
          ) : null}
          <span className="ml-auto flex items-center gap-2">
            {file.conflict && inPlace && (
              <BarButton onClick={() => void reloadFromDisk()}>Reload from disk</BarButton>
            )}
            {file.conflict && !inPlace && !file.dirty && (
              <BarButton onClick={() => void openDatabaseFile()}>Open again</BarButton>
            )}
            {file.readOnly && !file.conflict && (
              <BarButton onClick={takeOverEditing}>Take over editing</BarButton>
            )}
            {(file.notice || file.error) && (
              <button
                type="button"
                onClick={dismissNotice}
                className="text-ink/35 hover:text-ink/70"
                aria-label="Dismiss message"
              >
                ×
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

function BarButton({
  children,
  onClick,
  primary,
  disabled,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-md px-2.5 py-1 text-[11px] font-medium transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40",
        primary
          ? "bg-accent text-accent-ink hover:bg-accent-strong"
          : "border border-line bg-surface text-ink/65 hover:bg-ink/5",
      )}
    >
      {children}
    </button>
  );
}

function DatabaseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-ink/40" fill="none">
      <ellipse cx="8" cy="4" rx="4.5" ry="2" stroke="currentColor" strokeWidth="1.2" />
      <path
        d="M3.5 4v4c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V4M3.5 8v4c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V8"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}
