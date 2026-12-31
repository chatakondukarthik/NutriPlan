"use client";

import { useState } from "react";
import {
  closeOpenDatabase,
  createDatabaseFile,
  forgetRememberedHandle,
  openDatabaseFile,
  reconnectFile,
  saveCopy,
} from "@/lib/browser-file";
import { useFileState } from "@/lib/use-file-state";

const MODE_LABEL = {
  handle: "Saves replace this file in place",
  download: "Saves download a new copy you replace yourself",
} as const;

/**
 * The database file is the backup.
 *
 * There is no archive format and no server copy to fall back on: this panel
 * is the honest answer to "where is my data?" and the only place that can
 * explain the browser-specific save behaviour. It also explains the browser
 * working copy, which lets a reload or reopened tab continue from the open
 * file but is not a second backup.
 */
export function DatabaseFilePanel() {
  const file = useFileState();
  const [confirming, setConfirming] = useState<"open" | "new" | null>(null);

  if (file.status !== "open") return null;

  const inPlace = file.mode === "handle";
  const savedAt = file.savedAt
    ? new Date(file.savedAt).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "not yet saved in this tab";

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 className="font-display text-sm font-semibold tracking-tight text-ink">Database file</h2>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        Everything NutriPlan knows lives in one SQLite file. It is the backup: copy it to another
        disk, keep it with your other documents, and open it again on any device that runs this
        app. There is no server copy and no account to recover it from. The browser also keeps a
        working copy so a reload or reopened tab can continue from the open file; clearing site
        data removes it.
      </p>

      <dl className="mt-4 grid gap-2 rounded-xl border border-line bg-bg p-4 text-[11px] sm:grid-cols-2">
        <div>
          <dt className="text-[10px] font-medium uppercase tracking-wide text-ink/40">Current file</dt>
          <dd className="mt-0.5 break-all font-medium text-ink/75">
            {file.name}
            {file.restored && (
              <span className="ml-2 rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-ink/45">
                browser copy
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-medium uppercase tracking-wide text-ink/40">Save behaviour</dt>
          <dd className="mt-0.5 text-ink/60">{MODE_LABEL[file.mode ?? "download"]}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-medium uppercase tracking-wide text-ink/40">Size</dt>
          <dd className="mt-0.5 tabular text-ink/60">
            {file.size > 0 ? `${file.size.toLocaleString()} bytes` : "unknown"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-medium uppercase tracking-wide text-ink/40">Last save</dt>
          <dd className="mt-0.5 text-ink/60">{savedAt}</dd>
        </div>
      </dl>

      {file.dirty && (
        <p className="mt-3 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-[11px] leading-relaxed text-warn-ink">
          There are changes in this tab that are not in the file yet.
          {file.restored && " They were restored from this browser's working copy."}
        </p>
      )}
      {!file.dirty && file.restored && (
        <p className="mt-3 rounded-lg border border-line bg-bg px-3 py-2 text-[11px] leading-relaxed text-ink/55">
          {file.rememberedFile
            ? "This tab is running from the browser's working copy. Reconnect the file to keep saving into it."
            : "This tab is running from the browser's working copy. Saves download a replacement copy; open the file to start from disk again."}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void saveCopy()}
          className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:scale-[0.98]"
          title="Back up the current database at any time"
        >
          Back up a copy
        </button>
        {file.restored && file.rememberedFile && (
          <button
            type="button"
            onClick={() => void reconnectFile()}
            className="rounded-lg border border-line px-4 py-2 text-xs font-medium text-ink transition hover:bg-ink/5"
          >
            Reconnect the file
          </button>
        )}
        <button
          type="button"
          onClick={() => setConfirming("open")}
          className="rounded-lg border border-line px-4 py-2 text-xs font-medium text-ink transition hover:bg-ink/5"
        >
          Open a different file
        </button>
        <button
          type="button"
          onClick={() => setConfirming("new")}
          className="rounded-lg border border-line px-4 py-2 text-xs font-medium text-ink transition hover:bg-ink/5"
        >
          Create a new file
        </button>
        {inPlace && file.rememberedFile && (
          <button
            type="button"
            onClick={() => void forgetRememberedHandle()}
            className="rounded-lg px-3 py-2 text-xs text-ink/45 transition hover:text-ink"
          >
            Forget this file
          </button>
        )}
      </div>

      {!inPlace && (
        <p className="mt-3 text-[10px] leading-relaxed text-ink/40">
          This browser cannot write back to a chosen file. After changes, use{" "}
          <strong className="font-semibold text-ink/55">Save a copy</strong> and replace the old
          file with the downloaded one. The app cannot delete or rename the old file.
        </p>
      )}

      {confirming && (
        <div className="mt-4 rounded-xl border border-warn-line bg-warn-soft p-3 text-[11px] leading-relaxed text-warn-ink">
          <p>
            {confirming === "open"
              ? "The app will not switch while there are unsaved changes. Save a copy first if this tab has any."
              : "A new file starts empty. The current file on disk is left untouched. If this tab has unsaved changes, save a copy first; the app will not switch until you do."}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                const next = confirming;
                setConfirming(null);
                if (next === "open") void openDatabaseFile();
                else void createDatabaseFile();
              }}
              className="rounded-lg bg-warn-ink px-3 py-1.5 text-[11px] font-semibold text-canvas"
            >
              {confirming === "open" ? "Open another file" : "Create a new file"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="rounded-lg border border-warn-line px-3 py-1.5 text-[11px] font-medium"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <p className="mt-3 text-[10px] leading-relaxed text-ink/40">
        Closing the tab is safe; the file stays where it is. The browser keeps a working copy so a
        reload or reopened tab can continue from the open file and restore unsaved edits.{" "}
        <strong className="font-semibold text-ink/55">Close</strong> discards those edits
        deliberately and removes the working copy.{" "}
        <button
          type="button"
          onClick={() => closeOpenDatabase()}
          className="underline underline-offset-2 hover:text-ink/70"
        >
          Close the database
        </button>
        .
      </p>
    </section>
  );
}
