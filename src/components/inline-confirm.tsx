"use client";

import { useId } from "react";
import { motion } from "motion/react";
import { SPRING } from "@/lib/motion/tokens";

/**
 * In-place confirmation used by the typography controls.
 *
 * The trigger is replaced by the question and two actions rather than opening
 * a dialog, so the decision stays next to the control it affects. `autoFocus`
 * lands on the safe choice, and callers restore focus to the trigger when the
 * prompt closes. MotionConfig in ThemeProvider drops the entrance animation
 * when motion is off or the visitor prefers reduced motion.
 */
export function InlineConfirm({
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
