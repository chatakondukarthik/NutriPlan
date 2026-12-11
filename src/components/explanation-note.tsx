"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAX_FACTOR_EXPLANATION_LENGTH,
  type ExplanationRecord,
} from "@/lib/nutrition/explanation";

/**
 * Shared display + edit affordance for a stored nutrient-change explanation.
 *
 * Read-only in a saved recipe (`onSave` omitted); editable in the flow editor.
 * The source badge is deliberately factual: text the cook changed is labelled
 * "cook", so AI wording is never attributed to the cook and vice versa.
 * Records coming from an archive or a hand-edited snapshot are normalised
 * here as well — a non-string `text` must never reach the render tree.
 */
export function ExplanationNote({
  explanation,
  onSave,
  onReset,
  label,
  max = MAX_FACTOR_EXPLANATION_LENGTH,
  className = "",
}: {
  explanation: ExplanationRecord;
  /** Omit in read-only surfaces such as the saved-recipe page. */
  onSave?: (text: string) => void;
  onReset?: () => void;
  /** Human context for screen readers, e.g. "for Fat". */
  label: string;
  max?: number;
  className?: string;
}) {
  const ai = typeof explanation.ai === "string" ? explanation.ai.trim().slice(0, max) : "";
  const text =
    typeof explanation.text === "string"
      ? explanation.text.trim().slice(0, max)
      : ai;
  const source = explanation.source === "cook" && text ? "cook" : "ai";
  const confidence =
    source === "ai" && text === ai &&
    (explanation.confidence === "low" ||
      explanation.confidence === "medium" ||
      explanation.confidence === "high")
      ? explanation.confidence
      : null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wasEditing = useRef(false);

  // A re-estimate can replace the record while the note is mounted. Close any
  // open editor and drop the stale draft instead of saving old wording as a
  // cook edit on the new estimate.
  useEffect(() => {
    setEditing(false);
    setDraft(text);
  }, [ai, text, source]);

  // Move focus into the edit box, and return it to the Edit button afterwards
  // so keyboard users do not land on <body> where canvas shortcuts re-engage.
  useEffect(() => {
    if (editing) textareaRef.current?.focus();
    else if (wasEditing.current) editButtonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!text) return null;

  function save() {
    const next = draft.trim().slice(0, max);
    if (!next) return;
    onSave?.(next);
    setEditing(false);
  }

  return (
    <div role="note" aria-label={`Explanation ${label}`} className={className}>
      {source === "ai" && (
        <span className="sr-only">AI explanation — a hypothesis, not a measured value.</span>
      )}
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 break-words text-[11px] leading-snug text-muted">{text}</p>
        {onSave && (
          <button
            ref={editButtonRef}
            type="button"
            aria-label={`Edit explanation ${label}`}
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
            className="shrink-0 text-[10px] font-medium text-accent hover:underline"
          >
            Edit
          </button>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span
          className={`rounded px-1 text-[9px] font-semibold uppercase tracking-wide ${
            source === "cook"
              ? "bg-accent/10 text-accent-ink"
              : "bg-ink/[0.07] text-ink/70"
          }`}
          title={source === "cook" ? "Written by the cook" : "AI explanation — a hypothesis, not a measured value"}
        >
          {source === "cook" ? "cook" : "AI"}
        </span>
        {confidence && (
          <span className="text-[9px] text-muted" title="The model's own confidence, not a measurement">
            model confidence: {confidence}
          </span>
        )}
        {onReset && ai && source === "cook" && (
          <button
            type="button"
            aria-label={`Reset to AI wording ${label}`}
            onClick={onReset}
            className="text-[9px] text-ink/70 underline"
          >
            Reset to AI wording
          </button>
        )}
      </div>

      {editing && (
        <div className="mt-1.5">
          <textarea
            ref={textareaRef}
            aria-label={`Explanation text ${label}`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={max}
            rows={3}
            className="w-full rounded-md border border-line bg-bg px-2 py-1.5 text-[11px]"
          />
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              aria-label={`Save note ${label}`}
              onClick={save}
              disabled={!draft.trim()}
              className="text-[10px] font-medium text-accent hover:underline disabled:opacity-40"
            >
              Save note
            </button>
            <button
              type="button"
              aria-label={`Cancel editing explanation ${label}`}
              onClick={() => setEditing(false)}
              className="text-[10px] text-ink/70 underline"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
