"use client";

import { useEffect, useRef, useState } from "react";
import { FontGuideDialog } from "@/components/font-guide-dialog";
import { FontPickerDialog } from "@/components/font-picker-dialog";
import { InlineConfirm } from "@/components/inline-confirm";
import { useFonts } from "@/components/font-provider";
import { ChevronRightIcon, InfoIcon } from "@/components/icons";
import {
  FONT_ROLE_IDS,
  FONT_ROLE_INFO,
  isRoleDefaultSelection,
  selectionLabel,
  selectionSourceLabel,
  type FontRole,
} from "@/lib/fonts";
import { cn } from "@/lib/cn";

const ZONE_LABEL = "text-[10px] font-semibold uppercase tracking-wider text-faint";

/**
 * The Typefaces block inside Appearance.
 *
 * Four role rows open one shared picker. The rows show the live applied face
 * through the same utility classes as the rest of the app, so a selection is
 * visible here the moment it is made. The Font guide is a clickable pop-up,
 * not a bare link out: guidance, trusted sources and custom-font steps stay
 * inside the app until the person chooses to open an external site.
 */
export function TypefaceSettings() {
  const {
    selections,
    library,
    libraryState,
    libraryError,
    notice,
    resetFontRoles,
    clearNotice,
  } = useFonts();
  const [pickerRole, setPickerRole] = useState<FontRole | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const guideTriggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  const customised = FONT_ROLE_IDS.some(
    (role) => !isRoleDefaultSelection(role, selections[role]),
  );

  // Closing the inline prompt replaces the buttons, so return focus to the
  // reset button on cancel, or to Font guide after a confirmed reset removes
  // the reset button because the roles are back on their defaults.
  useEffect(() => {
    if (!customised && confirmingReset) setConfirmingReset(false);
  }, [customised, confirmingReset]);

  useEffect(() => {
    if (confirmingReset || !returnFocus.current) return;
    returnFocus.current = false;
    (customised ? resetTriggerRef.current : guideTriggerRef.current)?.focus();
  }, [confirmingReset, customised]);

  function confirmReset(): void {
    resetFontRoles();
    returnFocus.current = true;
    setConfirmingReset(false);
  }

  function cancelReset(): void {
    returnFocus.current = true;
    setConfirmingReset(false);
  }

  return (
    <div id="typefaces" className="mt-5 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={ZONE_LABEL}>Typefaces</span>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 text-[11px] font-medium">
          {customised && (
            confirmingReset ? (
              <InlineConfirm
                question="Are you sure? Reset all four roles to defaults."
                confirmLabel="Yes, reset"
                cancelLabel="No, cancel"
                onConfirm={confirmReset}
                onCancel={cancelReset}
              />
            ) : (
              <button
                type="button"
                ref={resetTriggerRef}
                onClick={() => setConfirmingReset(true)}
                className="min-h-9 rounded-lg border border-line bg-bg px-3 py-1.5 text-[11px] font-medium text-ink transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                Reset typefaces
              </button>
            )
          )}
          <button
            type="button"
            ref={guideTriggerRef}
            onClick={() => {
              setConfirmingReset(false);
              setGuideOpen(true);
            }}
            className="inline-flex items-center gap-1 text-accent underline underline-offset-2 transition hover:text-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <InfoIcon className="h-3 w-3" />
            Font guide
          </button>
        </div>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        Give each role its own face — bundled, installed on this device, or imported from
        a font file.
      </p>

      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {FONT_ROLE_IDS.map((role) => {
          const info = FONT_ROLE_INFO[role];
          const selection = selections[role];
          const name = selectionLabel(role, selection, library);
          const source = selectionSourceLabel(selection);
          return (
            <button
              key={role}
              type="button"
              data-font-role={role}
              aria-haspopup="dialog"
              aria-label={`Change ${info.label} font — currently ${name} (${source})`}
              onClick={() => {
                setConfirmingReset(false);
                setPickerRole(role);
              }}
              className="flex min-w-0 items-center gap-2.5 rounded-control border border-line bg-surface-2 px-2.5 py-2 text-left transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span
                className={cn("w-12 shrink-0 truncate text-base text-ink", info.className)}
                aria-hidden="true"
              >
                {info.sample}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-faint">
                  {info.label}
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-ink">{name}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded border px-1 py-px text-[9px] font-medium",
                      selection.kind === "imported"
                        ? "border-accent/40 bg-accent/10 text-accent"
                        : "border-line bg-surface text-muted",
                    )}
                  >
                    {source}
                  </span>
                </span>
              </span>
              <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-faint" />
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          role="status"
          className="mt-2 flex items-start justify-between gap-3 rounded-control border border-warn-line bg-warn-soft px-3 py-2 text-[11px] leading-relaxed text-warn-ink"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={clearNotice}
            className="shrink-0 font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Dismiss
          </button>
        </div>
      )}

      {libraryState === "unavailable" && libraryError && (
        <p className="mt-2 text-[10px] leading-relaxed text-warn-ink">{libraryError}</p>
      )}

      <p className="mt-2 text-[10px] leading-relaxed text-faint">
        Imported font files live only in this browser — not in your database file and not
        synced. Clearing site data removes them.
      </p>

      <FontPickerDialog
        role={pickerRole}
        onClose={() => setPickerRole(null)}
        onOpenGuide={() => {
          setPickerRole(null);
          setGuideOpen(true);
        }}
      />
      <FontGuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
