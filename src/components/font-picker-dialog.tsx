"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { motion } from "motion/react";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/modal";
import { CheckIcon, InfoIcon, TrashIcon, UploadIcon } from "@/components/icons";
import { useFonts } from "@/components/font-provider";
import {
  FONT_ROLE_INFO,
  cssString,
  formatFontBytes,
  importedFontFamily,
  isRoleDefaultSelection,
  localFontAvailable,
  previewFontFamily,
  rolesUsingImportedFont,
  sanitizeLocalFamily,
  selectionForAllRoles,
  selectionLabel,
  selectionSourceLabel,
  type FontRole,
  type FontSelection,
} from "@/lib/fonts";
import type { ImportedFontMeta } from "@/lib/font-store";
import { SPRING } from "@/lib/motion/tokens";
import { cn } from "@/lib/cn";

type SourceTab = "bundled" | "installed" | "imported";

interface LocalFontsWindow extends Window {
  queryLocalFonts?: () => Promise<unknown[]>;
}

const PREVIEW_TEXT_CLASS: Record<FontRole, string> = {
  display: "text-2xl",
  body: "text-base",
  ledger: "text-2xl",
  mono: "text-sm",
};

const ACCEPTED_FILE_TYPES = ".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf";

const OPTION_BASE =
  "flex w-full items-center gap-3 rounded-control border px-3 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";

function supportsLocalFontScan(): boolean {
  if (typeof window === "undefined") return false;
  return typeof (window as LocalFontsWindow).queryLocalFonts === "function";
}

function scanErrorMessage(error: unknown): string {
  const record =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const name = typeof record.name === "string" ? record.name : "";
  const message = typeof record.message === "string" ? record.message : "";
  if (name === "NotAllowedError" || name === "SecurityError" || /permission|denied|blocked/i.test(message)) {
    return "Font access was blocked. You can still type an installed family name below or import a font file.";
  }
  return "This browser could not list installed fonts. Type a family name below or import a font file instead.";
}

function ImportedFontOption({
  role,
  meta,
  selected,
  usedRoleLabels,
  confirming,
  busy,
  onSelect,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  role: FontRole;
  meta: ImportedFontMeta;
  selected: boolean;
  usedRoleLabels: string[];
  confirming: boolean;
  busy: boolean;
  onSelect: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const { ensureFontLoaded } = useFonts();
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const info = FONT_ROLE_INFO[role];

  useEffect(() => {
    let active = true;
    void ensureFontLoaded(meta.id).then((ok) => {
      if (active) setLoadState(ok ? "ready" : "failed");
    });
    return () => {
      active = false;
    };
  }, [ensureFontLoaded, meta.id]);

  if (confirming) {
    return (
      <li className="rounded-control border border-danger-line bg-danger-soft px-3 py-2.5">
        <p className="text-[11px] leading-relaxed text-danger-ink">
          Delete “{meta.name}” from this browser?{" "}
          {usedRoleLabels.length > 0
            ? `${usedRoleLabels.join(" and ")} will return to the bundled default.`
            : "It is not assigned to a role."}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onConfirmDelete}
            disabled={busy}
            className="rounded-lg bg-danger px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-danger-strong disabled:opacity-60"
          >
            {busy ? "Deleting…" : "Delete font"}
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            disabled={busy}
            className="rounded-lg border border-line bg-bg px-3 py-1.5 text-[11px] font-medium text-ink transition hover:bg-ink/5 disabled:opacity-60"
          >
            Keep font
          </button>
        </div>
      </li>
    );
  }

  const failed = loadState === "failed";
  return (
    <li className="flex items-stretch gap-1.5 rounded-control border border-line bg-bg p-1.5">
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        disabled={failed || busy}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed",
          selected ? "bg-accent/10" : "hover:bg-ink/[0.04]",
        )}
      >
        <span
          className={cn("w-14 shrink-0 truncate text-ink", info.className)}
          style={{ fontFamily: previewFontFamily(role, cssString(importedFontFamily(meta.id))) }}
        >
          {info.sample}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-medium text-ink">{meta.name}</span>
            <span className="rounded border border-line px-1 py-px font-mono text-[9px] uppercase text-muted">
              {meta.format}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-muted">
            {formatFontBytes(meta.size)}
            {usedRoleLabels.length > 0
              ? ` · Used for ${usedRoleLabels.join(", ")}`
              : " · Not assigned"}
            {failed ? " · Could not load" : ""}
          </span>
        </span>
        {selected && (
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
            <CheckIcon className="h-3 w-3" />
          </span>
        )}
      </button>
      <button
        type="button"
        aria-label={`Delete ${meta.name}`}
        onClick={onAskDelete}
        disabled={busy}
        className="grid h-9 w-9 shrink-0 place-items-center self-center rounded-lg border border-line text-muted transition hover:border-danger-line hover:bg-danger-soft hover:text-danger-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
      >
        <TrashIcon className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

function InlineConfirm({
  question,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  question: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const questionId = useId();
  return (
    <motion.div
      initial={{ opacity: 0, y: 4, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...SPRING.settle }}
      className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-control border border-accent/40 bg-accent/5 px-2.5 py-1.5"
    >
      <span
        id={questionId}
        className="min-w-0 flex-1 basis-40 text-[11px] leading-snug text-ink"
      >
        {question}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onConfirm}
          aria-describedby={questionId}
          className="rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          aria-describedby={questionId}
          autoFocus
          className="rounded-lg border border-line bg-bg px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:bg-ink/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {cancelLabel}
        </button>
      </span>
    </motion.div>
  );
}

function FontPickerModal({
  role,
  onClose,
  onOpenGuide,
}: {
  role: FontRole;
  onClose: () => void;
  onOpenGuide: () => void;
}) {
  const {
    selections,
    library,
    libraryState,
    libraryError,
    setRoleFont,
    setAllRoles,
    resetFontRoles,
    importFont,
    removeImportedFont,
  } = useFonts();
  const info = FONT_ROLE_INFO[role];
  const selection = selections[role];
  const currentLabel = selectionLabel(role, selection, library);
  const borrowedBundledRole =
    selection.kind === "bundled" && selection.role && selection.role !== role
      ? selection.role
      : null;

  const titleId = useId();
  const descriptionId = useId();
  const searchId = useId();
  const manualId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const allTriggerRef = useRef<HTMLButtonElement>(null);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"all" | "reset" | null>(null);

  const [tab, setTab] = useState<SourceTab>(
    selection.kind === "bundled" ? "bundled" : selection.kind === "local" ? "installed" : "imported",
  );
  const [status, setStatus] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"all" | "reset" | null>(null);

  // Returning from an inline confirmation replaces the buttons, so put focus
  // back on the action that opened it instead of leaving it on the dialog.
  useEffect(() => {
    if (confirming !== null) return;
    const target = returnFocus.current;
    if (!target) return;
    returnFocus.current = null;
    (target === "all" ? allTriggerRef : resetTriggerRef).current?.focus();
  }, [confirming]);

  // Installed fonts
  const [canScan] = useState(supportsLocalFontScan);
  const [installedFonts, setInstalledFonts] = useState<string[]>([]);
  const [scanState, setScanState] = useState<"idle" | "scanning" | "done" | "error">("idle");
  const [scanError, setScanError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [manualFamily, setManualFamily] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Imported fonts
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filteredInstalled = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return installedFonts;
    return installedFonts.filter((family) => family.toLowerCase().includes(term));
  }, [installedFonts, search]);
  const visibleInstalled = filteredInstalled.slice(0, 60);
  const totalImportedBytes = useMemo(
    () => library.reduce((sum, font) => sum + font.size, 0),
    [library],
  );

  function choose(next: FontSelection, label?: string): void {
    setConfirming(null);
    setRoleFont(role, next);
    setStatus(`${label ?? selectionLabel(role, next, library)} applied to ${info.label}.`);
  }

  async function scanInstalledFonts(): Promise<void> {
    if (!canScan) {
      setScanState("error");
      setScanError(
        "This browser cannot list installed fonts. Type a family name below or import a font file.",
      );
      return;
    }
    setScanState("scanning");
    setScanError(null);
    try {
      const api = (window as LocalFontsWindow).queryLocalFonts;
      if (!api) throw new Error("Local font access is unavailable.");
      const fonts = await api.call(window);
      const families = new Set<string>();
      for (const item of Array.isArray(fonts) ? fonts : []) {
        const raw =
          item && typeof item === "object" && "family" in item
            ? (item as { family?: unknown }).family
            : null;
        const family = typeof raw === "string" ? sanitizeLocalFamily(raw) : null;
        if (family) families.add(family);
      }
      const list = Array.from(families).sort((a, b) => a.localeCompare(b));
      setInstalledFonts(list);
      setScanState("done");
      if (list.length === 0) {
        setScanError("No installed fonts were returned. Type a family name below or import a font file.");
      }
    } catch (error) {
      setScanState("error");
      setScanError(scanErrorMessage(error));
    }
  }

  async function applyManualFamily(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setManualError(null);
    const family = sanitizeLocalFamily(manualFamily);
    if (!family) {
      setManualError("Enter a font family name (up to 120 characters).");
      return;
    }
    setManualBusy(true);
    try {
      const available = await localFontAvailable(family);
      if (!available) {
        setManualError(
          `Could not find “${family}” on this device. Check the exact family name in your font book, or import a font file instead.`,
        );
        return;
      }
      choose({ kind: "local", family }, family);
    } finally {
      setManualBusy(false);
    }
  }

  async function importFile(file: File): Promise<void> {
    setConfirming(null);
    setImportError(null);
    setStatus(null);
    setImporting(true);
    try {
      const meta = await importFont(file);
      setRoleFont(role, { kind: "imported", id: meta.id });
      setStatus(`Imported “${meta.name}” and applied it to ${info.label}.`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Could not import that font.");
    } finally {
      setImporting(false);
    }
  }

  async function confirmDelete(id: string): Promise<void> {
    setDeleteError(null);
    setDeleteBusyId(id);
    try {
      await removeImportedFont(id);
      setPendingDeleteId(null);
      setStatus("Deleted the imported font.");
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete that font.");
    } finally {
      setDeleteBusyId(null);
    }
  }

  function applyToAllRoles(): void {
    setAllRoles(selectionForAllRoles(role, selection));
    returnFocus.current = "all";
    setConfirming(null);
    setStatus(`Applied ${currentLabel} to all four roles.`);
  }

  function resetAllRoles(): void {
    resetFontRoles();
    returnFocus.current = "reset";
    setConfirming(null);
    setStatus("All four roles reset to their bundled defaults. Imported fonts were kept.");
  }

  function cancelConfirmation(): void {
    returnFocus.current = confirming;
    setConfirming(null);
  }

  const tabs: Array<{ id: SourceTab; label: string }> = [
    { id: "bundled", label: "Bundled" },
    { id: "installed", label: "Installed" },
    { id: "imported", label: "Imported" },
  ];

  const installedSelectedFamily = selection.kind === "local" ? selection.family : null;

  return (
    <Modal open onClose={onClose} labelledBy={titleId} describedBy={descriptionId} size="2xl">
      <ModalHeader>
        <p className="font-ledger text-[9px] uppercase tracking-[0.22em] text-accent">
          Typography · {info.label}
        </p>
        <h2
          id={titleId}
          className="mt-1.5 font-display text-lg font-semibold leading-snug tracking-tight text-ink sm:text-xl"
        >
          Choose a typeface for {info.label.toLowerCase()}
        </h2>
        <p id={descriptionId} className="mt-1.5 text-[11px] leading-relaxed text-muted">
          Currently {currentLabel} · {selectionSourceLabel(selection)}. Changes apply
          immediately to {info.label.toLowerCase()} across the app.
        </p>
        <div className="mt-3 rounded-xl border border-line bg-bg px-3 py-2.5">
          <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">
            Live preview
          </p>
          <p
            data-font-live-preview={role}
            className={cn(
              "mt-1 break-words text-ink",
              info.className,
              PREVIEW_TEXT_CLASS[role],
            )}
          >
            {info.longSample}
          </p>
        </div>
      </ModalHeader>

      <ModalBody className="space-y-4">
        <div
          role="group"
          aria-label="Font source"
          className="flex rounded-control bg-ink/5 p-1"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className={cn(
                  "relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition",
                  active ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                {item.label}
                {item.id === "imported" && libraryState === "ready" && library.length > 0 && (
                  <span className="rounded-full bg-ink/10 px-1.5 py-px font-ledger text-[9px] text-muted">
                    {library.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {tab === "bundled" && (
          <div data-font-panel="bundled" className="space-y-2">
            {borrowedBundledRole && (() => {
              const source = FONT_ROLE_INFO[borrowedBundledRole];
              return (
                <div
                  data-font-bundled-borrowed={borrowedBundledRole}
                  className={cn(OPTION_BASE, "border-accent/60 bg-accent/10")}
                >
                  <span
                    className={cn("w-16 shrink-0 truncate text-ink", info.className)}
                    style={{ fontFamily: `var(${source.defaultCssVar})` }}
                  >
                    {info.sample}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-ink">
                      {source.defaultName}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-muted">
                      Bundled default from {source.label} · {source.hint}
                    </span>
                  </span>
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                    <CheckIcon className="h-3 w-3" />
                  </span>
                </div>
              );
            })()}
            <button
              type="button"
              aria-pressed={isRoleDefaultSelection(role, selection)}
              onClick={() => choose({ kind: "bundled" })}
              className={cn(
                OPTION_BASE,
                isRoleDefaultSelection(role, selection)
                  ? "border-accent/60 bg-accent/10"
                  : "border-line bg-bg hover:border-accent/40 hover:bg-ink/[0.03]",
              )}
            >
              <span
                className={cn("w-16 shrink-0 truncate text-ink", info.className)}
                style={{ fontFamily: `var(${info.defaultCssVar})` }}
              >
                {info.sample}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-ink">
                  {info.defaultName}
                </span>
                <span className="mt-0.5 block text-[10px] text-muted">
                  Bundled default · {info.hint}
                </span>
              </span>
              {isRoleDefaultSelection(role, selection) && (
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                  <CheckIcon className="h-3 w-3" />
                </span>
              )}
            </button>
            <p className="text-[11px] leading-relaxed text-muted">
              Bundled faces ship with NutriPlan, load before first paint and work offline.
              Choose this to return {info.label.toLowerCase()} to its own default look.
            </p>
          </div>
        )}

        {tab === "installed" && (
          <div data-font-panel="installed" className="space-y-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Use a font already installed on this device. Only the family name is saved;
              the font file stays in your operating system.
            </p>

            <div className="rounded-xl border border-line bg-bg p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink">Installed on this device</p>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
                    {canScan
                      ? "Scanning asks your browser for permission first."
                      : "This browser cannot list installed fonts. Type a family name below."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void scanInstalledFonts()}
                  disabled={!canScan || scanState === "scanning"}
                  className="min-h-9 rounded-lg border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {scanState === "scanning"
                    ? "Scanning…"
                    : scanState === "done"
                      ? "Scan again"
                      : "Scan installed fonts"}
                </button>
              </div>

              {scanError && (
                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-danger-ink">
                  {scanError}
                </p>
              )}

              {scanState === "done" && installedFonts.length > 0 && (
                <div className="mt-3">
                  <label htmlFor={searchId} className="sr-only">
                    Search installed fonts
                  </label>
                  <input
                    id={searchId}
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={`Search ${installedFonts.length} installed families`}
                    className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink outline-none placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
                  />
                  {filteredInstalled.length > 0 ? (
                    <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
                      {visibleInstalled.map((family) => {
                        const selected = installedSelectedFamily === family;
                        return (
                          <li key={family}>
                            <button
                              type="button"
                              aria-pressed={selected}
                              onClick={() => choose({ kind: "local", family }, family)}
                              className={cn(
                                "flex w-full items-center gap-3 rounded-lg border px-2.5 py-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
                                selected
                                  ? "border-accent/60 bg-accent/10"
                                  : "border-line bg-surface hover:border-accent/40 hover:bg-ink/[0.03]",
                              )}
                            >
                              <span
                                className={cn("w-14 shrink-0 truncate text-ink", info.className)}
                                style={{
                                  fontFamily: previewFontFamily(role, cssString(family)),
                                }}
                              >
                                {info.sample}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs text-ink">
                                {family}
                              </span>
                              {selected && (
                                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                                  <CheckIcon className="h-3 w-3" />
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[11px] text-muted">
                      No installed font matches “{search.trim()}”.
                    </p>
                  )}
                  {filteredInstalled.length > visibleInstalled.length && (
                    <p className="mt-1.5 text-[10px] text-faint">
                      Showing {visibleInstalled.length} of {filteredInstalled.length}. Keep
                      typing to narrow the list.
                    </p>
                  )}
                </div>
              )}
            </div>

            <form
              onSubmit={(event) => void applyManualFamily(event)}
              className="rounded-xl border border-line bg-bg p-3"
            >
              <label htmlFor={manualId} className="text-xs font-medium text-ink">
                Use an installed font by name
              </label>
              <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
                Type the family name, not a style — for example Georgia, Iowan Old Style
                or Menlo. NutriPlan checks that it exists on this device before saving it.
              </p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  id={manualId}
                  type="text"
                  value={manualFamily}
                  onChange={(event) => {
                    setManualFamily(event.target.value);
                    setManualError(null);
                  }}
                  placeholder="e.g. Georgia or Menlo"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={120}
                  className="min-h-10 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink outline-none placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
                />
                <button
                  type="submit"
                  disabled={manualBusy}
                  className="min-h-10 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {manualBusy ? "Checking…" : "Apply name"}
                </button>
              </div>
              {manualError && (
                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-danger-ink">
                  {manualError}
                </p>
              )}
            </form>
          </div>
        )}

        {tab === "imported" && (
          <div data-font-panel="imported" className="space-y-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Import a <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.woff2</code>,{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.woff</code>,{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.ttf</code> or{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.otf</code>{" "}
              file you have the right to use. One file is one face; files stay in this
              browser and never enter your SQLite file.
            </p>

            <div className="rounded-xl border border-line bg-bg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-ink">Add a font file</p>
                  <p className="mt-0.5 text-[10px] text-muted">
                    WOFF2 recommended · up to 25 MB per file
                  </p>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    aria-label="Font file"
                    tabIndex={-1}
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      event.target.value = "";
                      if (file) void importFile(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importing || libraryState !== "ready"}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <UploadIcon className="h-3.5 w-3.5" />
                    {importing ? "Checking & saving…" : "Import font file"}
                  </button>
                </div>
              </div>
              {importError && (
                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-danger-ink">
                  {importError}
                </p>
              )}
            </div>

            {libraryState === "loading" && (
              <p className="text-[11px] text-muted">Loading your imported library…</p>
            )}

            {libraryState === "unavailable" && (
              <p role="alert" className="rounded-xl border border-warn-line bg-warn-soft px-3 py-2.5 text-[11px] leading-relaxed text-warn-ink">
                {libraryError ??
                  "This browser blocked its local font library. Bundled and installed fonts still work."}
              </p>
            )}

            {libraryState === "ready" && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                    Imported library
                  </p>
                  {library.length > 0 && (
                    <span className="text-[10px] text-muted">
                      {library.length} font{library.length === 1 ? "" : "s"} ·{" "}
                      {formatFontBytes(totalImportedBytes)}
                    </span>
                  )}
                </div>

                {library.length === 0 ? (
                  <div className="mt-2 rounded-xl border border-dashed border-line bg-bg px-3 py-4 text-center">
                    <p className="text-xs text-muted">No imported fonts yet.</p>
                    <p className="mt-1 text-[10px] leading-relaxed text-faint">
                      Download a family, unzip it if needed, and import the .woff2, .woff,
                      .ttf or .otf file above.
                    </p>
                  </div>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {library.map((meta) => {
                      const usedRoles = rolesUsingImportedFont(selections, meta.id);
                      const usedRoleLabels = usedRoles.map((usedRole) => FONT_ROLE_INFO[usedRole].label);
                      return (
                        <ImportedFontOption
                          key={meta.id}
                          role={role}
                          meta={meta}
                          selected={selection.kind === "imported" && selection.id === meta.id}
                          usedRoleLabels={usedRoleLabels}
                          confirming={pendingDeleteId === meta.id}
                          busy={deleteBusyId === meta.id}
                          onSelect={() => choose({ kind: "imported", id: meta.id }, meta.name)}
                          onAskDelete={() => {
                            setDeleteError(null);
                            setPendingDeleteId(meta.id);
                          }}
                          onCancelDelete={() => setPendingDeleteId(null)}
                          onConfirmDelete={() => void confirmDelete(meta.id)}
                        />
                      );
                    })}
                  </ul>
                )}

                {deleteError && (
                  <p role="alert" className="mt-2 text-[11px] leading-relaxed text-danger-ink">
                    {deleteError}
                  </p>
                )}
              </div>
            )}

            <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              <p>
                Stored only in this browser. Clearing site data removes imported fonts;
                “Reset typefaces” keeps them until you delete them. They are not included
                in your SQLite file and are not synced.
              </p>
              <button
                type="button"
                onClick={onOpenGuide}
                className="mt-1.5 inline-flex items-center gap-1 text-left font-medium text-accent underline underline-offset-2 hover:text-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <InfoIcon className="h-3 w-3 shrink-0" />
                Where to get fonts &amp; how to make your own
              </button>
            </div>
          </div>
        )}
      </ModalBody>

      <ModalFooter>
        {status && (
          <p role="status" className="mb-2 text-[11px] leading-relaxed text-muted">
            {status}
          </p>
        )}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <div className="flex min-w-0 items-center sm:min-w-32 sm:flex-1">
            {confirming === "all" ? (
              <InlineConfirm
                question={`Are you sure? Use ${currentLabel} for all four roles.`}
                confirmLabel="Yes, use all"
                cancelLabel="No, cancel"
                onConfirm={applyToAllRoles}
                onCancel={cancelConfirmation}
              />
            ) : (
              <button
                type="button"
                ref={allTriggerRef}
                onClick={() => setConfirming("all")}
                title={`Use ${currentLabel} for all four roles`}
                className="min-h-10 rounded-lg border border-line bg-bg px-4 py-2.5 text-xs font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent sm:min-h-0 sm:py-2"
              >
                Use for all roles
              </button>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 sm:ml-auto sm:shrink-0">
            {confirming === "reset" ? (
              <InlineConfirm
                question="Are you sure? Reset all four roles to defaults."
                confirmLabel="Yes, reset"
                cancelLabel="No, cancel"
                onConfirm={resetAllRoles}
                onCancel={cancelConfirmation}
              />
            ) : (
              <button
                type="button"
                ref={resetTriggerRef}
                onClick={() => setConfirming("reset")}
                className="min-h-10 rounded-lg border border-line bg-bg px-4 py-2.5 text-xs font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent sm:min-h-0 sm:py-2"
              >
                Reset to defaults
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:opacity-90 sm:min-h-0 sm:py-2"
            >
              Done
            </button>
          </div>
        </div>
      </ModalFooter>
    </Modal>
  );
}

export function FontPickerDialog({
  role,
  onClose,
  onOpenGuide,
}: {
  role: FontRole | null;
  onClose: () => void;
  onOpenGuide: () => void;
}) {
  if (!role) return null;
  return <FontPickerModal key={role} role={role} onClose={onClose} onOpenGuide={onOpenGuide} />;
}
