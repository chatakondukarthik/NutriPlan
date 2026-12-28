"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { ModalPortal } from "@/components/modal-portal";
import { useDialogFocus, type DialogFocusOptions } from "@/components/use-dialog-focus";

const SIZE_CLASS = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
  "4xl": "sm:max-w-4xl",
  "6xl": "sm:max-w-6xl",
} as const;

export type ModalSize = keyof typeof SIZE_CLASS;

/**
 * The shared modal frame.
 *
 * Mobile is a bottom sheet: pinned to the bottom edge, full width, rounded
 * top corners, a small grab handle and safe-area padding. From `sm` up it is
 * a centred dialog. The panel itself never scrolls as one page — its
 * `ModalHeader` and `ModalFooter` stay put while `ModalBody` scrolls inside
 * its own bounds.
 *
 * Portal, scroll lock, focus trap, Escape and backdrop close all live here so
 * no dialog has to remember them separately. `useDialogFocus` captures the
 * opener before the first focus lands inside the panel.
 */
export function Modal({
  open,
  onClose,
  children,
  labelledBy,
  ariaLabel,
  describedBy,
  size = "lg",
  focusOptions,
  panelClassName,
  overlayClassName,
  showHandle = true,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  labelledBy?: string;
  ariaLabel?: string;
  describedBy?: string;
  size?: ModalSize;
  focusOptions?: DialogFocusOptions;
  panelClassName?: string;
  overlayClassName?: string;
  /** The little drag affordance shown above the mobile bottom sheet. */
  showHandle?: boolean;
}) {
  const panelRef = useDialogFocus(open, onClose, focusOptions);

  if (!open) return null;

  return (
    <ModalPortal>
      <div
        role="presentation"
        className={cn(
          "modal-overlay fixed inset-0 z-50 flex touch-pan-y overscroll-none items-end justify-center bg-ink/50 sm:items-center sm:p-4 sm:backdrop-blur-[2px]",
          overlayClassName,
        )}
        onClick={onClose}
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          tabIndex={-1}
          data-modal-panel=""
          className={cn(
            "modal-panel relative flex w-full max-w-full flex-col overflow-hidden border border-line bg-surface shadow-card outline-none",
            "max-sm:max-h-[min(90dvh,48rem)] max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)]",
            "sm:max-h-[min(85dvh,48rem)] sm:rounded-2xl",
            SIZE_CLASS[size],
            panelClassName,
          )}
          onClick={(event) => event.stopPropagation()}
        >
          {showHandle && (
            <span
              aria-hidden="true"
              data-modal-handle=""
              className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong/70 sm:hidden"
            />
          )}
          {children}
        </div>
      </div>
    </ModalPortal>
  );
}

export function ModalHeader({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-modal-header=""
      className={cn(
        "shrink-0 border-b border-line/70 px-4 pb-3 pt-3 sm:px-5 sm:pb-4 sm:pt-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function ModalBody({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-modal-body=""
      className={cn(
        "min-h-0 flex-auto touch-pan-y overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-gutter:stable] sm:px-5 sm:py-5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function ModalFooter({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-modal-footer=""
      className={cn(
        "shrink-0 border-t border-line/70 bg-surface px-4 py-3 sm:px-5 sm:py-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
