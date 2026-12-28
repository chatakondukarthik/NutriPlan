"use client";

import { useId, type ReactNode } from "react";
import { useDialogFocus } from "@/components/use-dialog-focus";

/**
 * Small, focused pop-up used by Settings to explain how to get a key.
 *
 * Each provider or USDA path gets the same shape: what the option is, the
 * exact fields to use, short steps, and official links. The dialog reuses the
 * shared modal focus contract (Tab stays inside, Escape/backdrop closes and
 * focus returns to the button that opened it).
 */
export interface KeyGuideField {
  label: string;
  value: string;
}

export interface KeyGuideLink {
  href: string;
  label: string;
}

export interface KeyGuide {
  kicker: string;
  title: string;
  intro: ReactNode;
  fields?: readonly KeyGuideField[];
  steps: readonly ReactNode[];
  links: readonly KeyGuideLink[];
  note?: ReactNode;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export function KeyGuideCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px] text-ink">
      {children}
    </code>
  );
}

export function KeyGuideDialog({
  guide,
  onClose,
}: {
  guide: KeyGuide | null;
  onClose: () => void;
}) {
  const open = guide !== null;
  const panelRef = useDialogFocus(open, onClose);
  const titleId = useId();
  const introId = useId();

  if (!guide) return null;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/55 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={introId}
        tabIndex={-1}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-card outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="font-ledger text-[9px] uppercase tracking-[0.22em] text-accent">
          {guide.kicker}
        </p>
        <h2 id={titleId} className="mt-1.5 text-base font-semibold">
          {guide.title}
        </h2>
        <p id={introId} className="mt-1 text-[11px] leading-relaxed text-muted">
          {guide.intro}
        </p>

        {guide.fields && guide.fields.length > 0 && (
          <dl className="mt-3 grid gap-1.5 rounded-lg border border-line bg-bg p-3">
            {guide.fields.map((field) => (
              <div
                key={field.label}
                className="grid gap-0.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline sm:gap-2"
              >
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                  {field.label}
                </dt>
                <dd className="min-w-0 break-words font-mono text-[11px] text-ink">
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-ink/85">
          {guide.steps.map((step, index) => (
            <li key={index} className="pl-1">
              {step}
            </li>
          ))}
        </ol>

        {guide.links.length > 0 && (
          <div className="mt-3 rounded-lg border border-line bg-bg p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
              Official pages
            </p>
            <ul className="mt-1.5 space-y-1.5 text-xs">
              {guide.links.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="break-words font-medium text-accent underline underline-offset-2"
                  >
                    {link.label}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {guide.note && (
          <p className="mt-3 text-[10px] leading-relaxed text-muted">{guide.note}</p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {guide.action && (
            <button
              type="button"
              onClick={guide.action.onClick}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
            >
              {guide.action.label}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-line px-3 py-1.5 text-xs font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
