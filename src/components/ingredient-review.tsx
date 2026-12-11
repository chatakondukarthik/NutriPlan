"use client";

import { useEffect, useRef, useState } from "react";
import { FoodFields } from "@/components/food-fields";
import { foodDraftFromInput, foodDraftToInput, type FoodDraft } from "@/lib/food-draft";
import type {
  PlanFoodOption,
  PlanFoodReview,
  PlanFoodSelection,
} from "@/lib/ai/plan-food-options";
import type { WorkbenchApplied, WorkbenchOrigin } from "@/components/ingredient-workbench";

const AI_ESTIMATE_LABEL = "AI estimate — every value marked estimated";
const NEW_FOOD_LABEL = "New Food — all nutrients unknown";

/**
 * The single review gate for AI ingredients.
 *
 * Every ingredient that is not an exact saved-food match gets one row here.
 * A prefilled choice is only a suggestion: the user can switch between saved
 * foods, ranked USDA records, a blank "New Food", a fresh USDA search, or
 * edit the values directly. The save action consumes these explicit choices
 * and never re-resolves on its own.
 */
export function IngredientReview({
  reviews,
  onChange,
  busy = false,
  workbench = null,
  onWorkbenchOpen,
  applied = null,
}: {
  reviews: PlanFoodReview[];
  /** The parent's single confirm button gates on these explicit choices. */
  onChange: (selections: PlanFoodSelection[]) => void;
  busy?: boolean;
  /** Controlled from the parent so Escape belongs to one dialog focus scope. */
  workbench?: WorkbenchOrigin | null;
  onWorkbenchOpen?: (origin: WorkbenchOrigin) => void;
  /** Immutable result from the workbench; applied once, then left alone. */
  applied?: WorkbenchApplied | null;
}) {
  const [selections, setSelections] = useState<Record<string, PlanFoodSelection>>({});
  const [extraOptions, setExtraOptions] = useState<Record<string, PlanFoodOption[]>>({});
  const [drafts, setDrafts] = useState<Record<string, FoodDraft>>({});
  const [editing, setEditing] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const openerRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastOriginRef = useRef<WorkbenchOrigin | null>(null);

  useEffect(() => {
    setSelections(Object.fromEntries(reviews.map((review) => [review.key, review.selected])));
    setExtraOptions({});
    setDrafts({});
    setEditing(new Set());
    setError(null);
  }, [reviews]);

  useEffect(() => {
    onChange(reviews.map((review) => selections[review.key]).filter(Boolean));
  }, [reviews, selections, onChange]);

  // Escape and Close live in the parent; this pane only restores focus to the
  // exact row button that opened it. The workbench is inside the one dialog,
  // so there is no second focus trap and no nested aria-modal.
  useEffect(() => {
    if (workbench) {
      lastOriginRef.current = workbench;
      return;
    }
    const last = lastOriginRef.current;
    lastOriginRef.current = null;
    if (!last) return;
    const frame = window.requestAnimationFrame(() =>
      openerRef.current.get(`${last.key}:${last.operation}`)?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [workbench]);

  const allOptions = (review: PlanFoodReview): PlanFoodOption[] => {
    const seen = new Set<string>();
    return [...review.options, ...(extraOptions[review.key] ?? [])].filter((option) => {
      const id =
        option.kind === "local"
          ? `local:${option.foodId}`
          : option.kind === "usda"
            ? `usda:${option.candidate.fdcId}`
            : `custom:${option.label}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };

  function select(review: PlanFoodReview, option: PlanFoodOption) {
    const key = review.key;
    const selection: PlanFoodSelection =
      option.kind === "local"
        ? { kind: "local", key, foodId: option.foodId, proposal: option.proposal }
        : option.kind === "usda"
          ? {
              kind: "usda",
              key,
              fdcId: option.candidate.fdcId,
              proposal: option.proposal,
              ...(option.receipt ? { receipt: option.receipt } : {}),
            }
          : {
              kind: "custom",
              key,
              proposal: option.proposal,
              ...(option.aiOrigin ? { aiOrigin: option.aiOrigin } : {}),
            };
    setSelections((current) => ({ ...current, [key]: selection }));
    setDrafts((current) => ({ ...current, [key]: foodDraftFromInput(option.proposal) }));
    setEditing((current) => {
      const next = new Set(current);
      if (option.kind === "custom") next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function editDraft(review: PlanFoodReview, draft: FoodDraft) {
    const key = review.key;
    const previous = selections[key];
    // Prefilled rows intentionally have no stored draft until the first edit.
    // Compare against the selection they are showing, not against that cache,
    // or the first nutrient edit would keep its proposed AI/USDA provenance.
    const baseline = foodDraftFromInput(previous?.proposal);
    const nutrientsChanged =
      JSON.stringify(baseline.nutrients) !== JSON.stringify(draft.nutrients);
    const input = foodDraftToInput(draft);
    if (nutrientsChanged && input.source === "ai-generated") input.source = "manual";
    // A user-edited USDA row is a user-authored record. It keeps the original
    // code/kind/date as provenance, but its values are no longer raw USDA.
    if (previous?.kind === "usda" && nutrientsChanged) input.source = "manual";

    setDrafts((current) => ({ ...current, [key]: draft }));
    const editedLabel = `Edited copy of ${review.name}`;
    setExtraOptions((current) => {
      const options = [...(current[key] ?? [])].filter(
        (option) => !(option.kind === "custom" && option.label === editedLabel),
      );
      options.push({ kind: "custom", label: editedLabel, proposal: input });
      return { ...current, [key]: options };
    });
    setSelections((current) => ({ ...current, [key]: { kind: "custom", key, proposal: input } }));
  }

  // A workbench result is applied once. Old attempts are replaced, never
  // stacked, so the review row shows the latest answer while the ledger keeps
  // every attempt. `select` still requires an explicit radio choice on save.
  useEffect(() => {
    if (!applied) return;
    const review = reviews.find((item) => item.key === applied.key);
    if (!review) return;
    let option: PlanFoodOption | null = null;
    if (applied.operation === "foods" && applied.foodId && applied.proposal) {
      option = {
        kind: "local",
        foodId: applied.foodId,
        label: applied.label ?? `Saved food: ${applied.foodId}`,
        score: 1,
        via: "name",
        proposal: applied.proposal,
      };
    } else if (applied.operation === "usda" && applied.candidate && applied.proposal) {
      option = {
        kind: "usda",
        candidate: applied.candidate,
        score: 1,
        proposal: applied.proposal,
        ...(applied.receipt ? { receipt: applied.receipt } : {}),
      };
    } else if (applied.operation === "ai" && applied.proposal) {
      option = {
        kind: "custom",
        label: applied.label ?? AI_ESTIMATE_LABEL,
        proposal: applied.proposal,
        ...(applied.aiOrigin ? { aiOrigin: applied.aiOrigin } : {}),
      };
    }
    if (!option) {
      if (applied.message) setError(applied.message);
      return;
    }
    const optionKey =
      option.kind === "local"
        ? `local:${option.foodId}`
        : option.kind === "usda"
          ? `usda:${option.candidate.fdcId}`
          : `custom:${option.label}`;
    setExtraOptions((current) => ({
      ...current,
      [applied.key]: [
        ...(current[applied.key] ?? []).filter((existing) => {
          const existingKey =
            existing.kind === "local"
              ? `local:${existing.foodId}`
              : existing.kind === "usda"
                ? `usda:${existing.candidate.fdcId}`
                : `custom:${existing.label}`;
          return existingKey !== optionKey &&
            !(applied.operation === "ai" && existing.kind === "custom" && existing.label.startsWith("AI"));
        }),
        option!,
      ],
    }));
    setSelections((current) => ({
      ...current,
      [applied.key]:
        option!.kind === "local"
          ? {
              kind: "local",
              key: applied.key,
              foodId: option!.foodId,
              proposal: option!.proposal,
            }
          : option!.kind === "usda"
            ? {
                kind: "usda",
                key: applied.key,
                fdcId: option!.candidate.fdcId,
                proposal: option!.proposal,
                ...(option!.receipt ? { receipt: option!.receipt } : {}),
              }
            : {
                kind: "custom",
                key: applied.key,
                proposal: option!.proposal,
                ...(applied.aiOrigin ? { aiOrigin: applied.aiOrigin } : {}),
              },
    }));
    setDrafts((current) => ({ ...current, [applied.key]: foodDraftFromInput(option!.proposal) }));
    setEditing((current) => {
      const next = new Set(current);
      if (option!.kind === "custom") next.add(applied.key);
      else next.delete(applied.key);
      return next;
    });
    setError(null);
  }, [applied?.id, reviews]); // eslint-disable-line react-hooks/exhaustive-deps

  function enterManually(review: PlanFoodReview) {
    const option = allOptions(review).find(
      (item) => item.kind === "custom" && item.label === NEW_FOOD_LABEL,
    );
    if (option) select(review, option);
  }

  const ready =
    reviews.length > 0 &&
    reviews.every((review) => {
      const selection = selections[review.key];
      if (!selection) return false;
      return typeof selection.proposal?.name === "string" && selection.proposal.name.trim().length > 0;
    });

  return (
    <section aria-labelledby="ingredient-review-title" className="mt-3">
      <h3 id="ingredient-review-title" className="text-[10px] font-semibold uppercase tracking-wider text-ink/35">
        Review {reviews.length} ingredient{reviews.length === 1 ? "" : "s"} before saving
      </h3>
      <p className="mt-1 text-[10px] leading-relaxed text-muted">
        Four ways to fill every ingredient: search your <strong>saved foods</strong> in the right
        pane, search <strong>USDA</strong>, ask the <strong>AI</strong> for a revision, or enter it
        <strong> manually</strong>. All three searches open the workbench beside this list. The highlighted
        choice is only a suggestion — nothing is stored until you confirm.
      </p>
      <p className="mt-1 text-[9px] leading-snug text-muted" data-testid="usda-preview-budget">
        No USDA lookup has been made. Search in the workbench is opt-in — NutriPlan will only contact
        FoodData Central when you ask.
      </p>

      <ul className="mt-2 max-h-[46vh] space-y-2 overflow-y-auto pr-1">
        {reviews.map((review) => {
          const selection = selections[review.key];
          const draft = drafts[review.key] ?? foodDraftFromInput(selection?.proposal);
          const isEditing = editing.has(review.key);
          return (
            <li
              key={review.key}
              data-workbench-source={workbench?.key === review.key ? "true" : undefined}
              className={`rounded-xl border bg-bg p-2.5 ${
                workbench?.key === review.key
                  ? "border-accent shadow-[0_0_0_1px_var(--accent)]"
                  : "border-line"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-ink">{review.name}</span>
                <span className="tabular shrink-0 text-[10px] text-muted">{Math.round(review.grams)} g total</span>
              </div>

              <div role="radiogroup" aria-label={`Choose a food for ${review.name}`} className="mt-1.5 space-y-1">
                {allOptions(review).map((option, index) => {
                  const optionKey =
                    option.kind === "local"
                      ? `local:${option.foodId}`
                      : option.kind === "usda"
                        ? `usda:${option.candidate.fdcId}`
                        : `custom:${index}`;
                  const checked =
                    (option.kind === "local" && selection?.kind === "local" && option.foodId === selection.foodId) ||
                    (option.kind === "usda" && selection?.kind === "usda" && option.candidate.fdcId === selection.fdcId) ||
                    (option.kind === "custom" && selection?.kind === "custom" && option.proposal === selection.proposal);
                  const meta =
                    option.kind === "local"
                      ? `your food · reuses saved values${option.via === "alias" ? " · matched alias" : ""}`
                      : option.kind === "usda"
                        ? [
                            option.candidate.dataType ?? "USDA",
                            option.candidate.kcalPer100g != null
                              ? `${option.candidate.kcalPer100g} kcal/100 g`
                              : "kcal unknown",
                            option.candidate.publishedDate ? `pub ${option.candidate.publishedDate}` : null,
                            `fdc ${option.candidate.fdcId}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : option.proposal.source === "ai-generated" &&
                            (option.proposal.estimated?.length ?? 0) > 0
                          ? `AI estimate · ${option.proposal.estimated?.length} marked estimated — edit before saving`
                          : "all nutrients unknown until you fill them";
                  return (
                    <label
                      key={optionKey}
                      className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-[11px] ${
                        checked ? "border-accent bg-accent/5" : "border-line/60 hover:border-accent/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`ingredient-${review.key}`}
                        aria-label={`${review.name}: ${
                          option.kind === "local"
                            ? option.label
                            : option.kind === "usda"
                              ? option.candidate.name
                              : option.label
                        } — ${meta}`}
                        checked={checked}
                        onChange={() => select(review, option)}
                        className="mt-0.5 accent-accent"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium leading-snug">
                          {option.kind === "local"
                            ? option.label
                            : option.kind === "usda"
                              ? option.candidate.name
                              : option.label}
                        </span>
                        <span className="block text-[9px] leading-snug text-muted">{meta}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              {selection?.kind === "custom" &&
                selection.proposal.source === "ai-generated" &&
                (selection.proposal.estimated?.length ?? 0) > 0 && (
                  <p className="mt-1 text-[9px] leading-snug text-accent">
                    AI estimate · {selection.proposal.estimated?.length} nutrient
                    {selection.proposal.estimated?.length === 1 ? "" : "s"} marked estimated — edit any value below.
                  </p>
                )}
              {selection?.kind === "custom" &&
                Object.entries(selection.proposal.estimatedNotes ?? {})
                  .filter(([, note]) => !!note)
                  .slice(0, 3)
                  .map(([code, note]) => (
                    <p key={code} className="mt-0.5 text-[9px] leading-snug text-muted">
                      {code}: {note}
                    </p>
                  ))}
              {selection?.kind !== "local" && (
                <button
                  type="button"
                  onClick={() => setEditing((current) => {
                    const next = new Set(current);
                    if (next.has(review.key)) next.delete(review.key);
                    else next.add(review.key);
                    return next;
                  })}
                  aria-expanded={isEditing}
                  aria-label={`${isEditing ? "Hide" : "Edit"} food values for ${review.name}`}
                  className="mt-1.5 text-[10px] font-medium text-accent hover:underline"
                >
                  {isEditing ? "Hide details" : "Edit this food's values"}
                </button>
              )}
              {selection?.kind === "local" && (
                <p className="mt-1 text-[9px] leading-snug text-ink/45">
                  Reused foods are never rewritten here — edit them from Foods.
                </p>
              )}
              {isEditing && selection?.kind !== "local" && (
                <div className="mt-2 rounded-lg border border-line bg-surface p-2">
                  <FoodFields draft={draft} onChange={(next) => editDraft(review, next)} compact />
                  <p className="mt-2 text-[9px] leading-snug text-muted">
                    {selection?.proposal.source === "ai-generated"
                      ? "This record was proposed by AI. Changing a nutrient makes it yours; a name-only edit keeps its origin. Only what you confirm is stored."
                      : "This record keeps its origin code as provenance. Changing a nutrient makes the values yours; a name-only edit keeps the original source."}
                  </p>
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  ref={(node) => {
                    if (node) openerRef.current.set(`${review.key}:foods`, node);
                    else openerRef.current.delete(`${review.key}:foods`);
                  }}
                  type="button"
                  onClick={() => onWorkbenchOpen?.({ key: review.key, operation: "foods" })}
                  disabled={busy}
                  aria-controls="ingredient-workbench"
                  aria-expanded={workbench?.key === review.key && workbench.operation === "foods"}
                  aria-label={`Saved food for ${review.name}`}
                  data-workbench-opener={`${review.key}:foods`}
                  className="rounded-md border border-line px-2 py-1 text-[10px] font-medium disabled:opacity-50 aria-expanded:border-accent aria-expanded:bg-accent/10"
                >
                  Saved food
                </button>
                <button
                  ref={(node) => {
                    if (node) openerRef.current.set(`${review.key}:usda`, node);
                    else openerRef.current.delete(`${review.key}:usda`);
                  }}
                  type="button"
                  onClick={() => onWorkbenchOpen?.({ key: review.key, operation: "usda" })}
                  disabled={busy}
                  aria-controls="ingredient-workbench"
                  aria-expanded={workbench?.key === review.key && workbench.operation === "usda"}
                  aria-label={`USDA search for ${review.name}`}
                  data-workbench-opener={`${review.key}:usda`}
                  className="rounded-md border border-line px-2 py-1 text-[10px] font-medium disabled:opacity-50 aria-expanded:border-accent aria-expanded:bg-accent/10"
                >
                  USDA search
                </button>
                <button
                  ref={(node) => {
                    if (node) openerRef.current.set(`${review.key}:ai`, node);
                    else openerRef.current.delete(`${review.key}:ai`);
                  }}
                  type="button"
                  onClick={() => onWorkbenchOpen?.({ key: review.key, operation: "ai" })}
                  disabled={busy}
                  aria-controls="ingredient-workbench"
                  aria-expanded={workbench?.key === review.key && workbench.operation === "ai"}
                  aria-label={`✨ AI estimate for ${review.name}`}
                  data-workbench-opener={`${review.key}:ai`}
                  className="rounded-md border border-accent/40 bg-accent/5 px-2 py-1 text-[10px] font-medium text-accent disabled:opacity-50 aria-expanded:border-accent aria-expanded:bg-accent/15"
                >
                  ✨ AI estimate
                </button>
                <button
                  type="button"
                  onClick={() => enterManually(review)}
                  aria-label={`Manual entry for ${review.name}`}
                  className="rounded-md border border-line px-2 py-1 text-[10px] font-medium"
                >
                  Manual entry
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {error && <p role="alert" className="mt-2 text-[10px] text-danger-ink">{error}</p>}
      {!ready && (
        <p className="mt-2 text-[10px] text-warn-ink">
          Every ingredient needs a choice before the recipe can be saved.
        </p>
      )}
    </section>
  );
}
