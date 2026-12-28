"use client";

import { useId, type ReactNode } from "react";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/modal";

/**
 * Focused pop-up used by Settings to explain how to get a key.
 *
 * Each provider or USDA path gets the same shape: what the option is, short
 * steps, and a reference column with the exact fields and official links.
 * Phones get a bottom sheet; wider screens use the extra width as a two-column
 * layout. The shared `Modal` owns the portal, scroll lock, focus contract and
 * internal scrolling, so the panel stays put while only its body scrolls.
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
  const titleId = useId();
  const introId = useId();

  return (
    <Modal
      open={guide !== null}
      onClose={onClose}
      labelledBy={titleId}
      describedBy={introId}
      size="2xl"
    >
      {guide && (
        <>
          <ModalHeader>
            <p className="font-ledger text-[9px] uppercase tracking-[0.22em] text-accent">
              {guide.kicker}
            </p>
            <h2
              id={titleId}
              className="mt-1.5 font-display text-lg font-semibold leading-snug tracking-tight text-ink sm:text-xl"
            >
              {guide.title}
            </h2>
          </ModalHeader>

          <ModalBody className="sm:grid sm:grid-cols-[minmax(0,1.45fr)_minmax(15rem,0.9fr)] sm:items-start sm:gap-6">
            <div className="min-w-0">
              <p
                id={introId}
                className="text-xs leading-relaxed text-muted sm:text-[13px]"
              >
                {guide.intro}
              </p>

              <ol className="mt-4 space-y-3">
                {guide.steps.map((step, index) => (
                  <li
                    key={index}
                    className="flex items-start gap-2.5 text-xs leading-relaxed text-ink/85"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent/15 font-ledger text-[10px] font-bold text-accent"
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-4 grid min-w-0 gap-3 sm:mt-0">
              {guide.fields && guide.fields.length > 0 && (
                <div className="rounded-xl border border-line bg-bg p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                    Fields to enter
                  </p>
                  <dl className="mt-2 grid gap-2">
                    {guide.fields.map((field) => (
                      <div key={field.label} className="grid gap-0.5">
                        <dt className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                          {field.label}
                        </dt>
                        <dd className="min-w-0 break-words font-mono text-[11px] text-ink">
                          {field.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {guide.links.length > 0 && (
                <div className="rounded-xl border border-line bg-bg p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                    Official pages
                  </p>
                  <ul className="mt-2 grid gap-2 text-xs">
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
                <p className="text-[10px] leading-relaxed text-muted sm:text-[11px]">
                  {guide.note}
                </p>
              )}
            </div>
          </ModalBody>

          <ModalFooter className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
            {guide.action && (
              <button
                type="button"
                onClick={guide.action.onClick}
                autoFocus
                className="min-h-10 w-full rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:opacity-90 sm:min-h-0 sm:w-auto sm:py-2"
              >
                {guide.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              autoFocus={!guide.action}
              className="min-h-10 w-full rounded-lg border border-line bg-bg px-4 py-2.5 text-xs font-medium text-ink transition hover:bg-ink/5 sm:min-h-0 sm:w-auto sm:py-2"
            >
              Close
            </button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
