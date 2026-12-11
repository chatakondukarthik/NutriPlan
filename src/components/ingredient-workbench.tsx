"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { importUsdaAction, retryPlanFoodAction, searchUsdaAction } from "@/app/actions";
import { ImageCapture, type CapturedImage } from "@/components/image-capture";
import { ProvenanceChip } from "@/components/provenance-chip";
import { UsdaCandidateList } from "@/components/usda-candidate-list";
import { foodToInput } from "@/lib/captured-food";
import type { ActivityResult } from "@/lib/ai/activity";
import type {
  AiSelectionOrigin,
  PlanFoodReview,
  PlanFoodSelection,
} from "@/lib/ai/plan-food-options";
import type { ProposedNutrient } from "@/lib/ai/estimate-food";
import type { CapturedFoodInput } from "@/lib/captured-food";
import { filterFoods, FOOD_ORIGINS } from "@/lib/nutrition/food-search";
import { foodOrigin, foodProvenance, type FoodOrigin } from "@/lib/provenance";
import type { Food, NutrientCode } from "@/lib/nutrition/types";
import type { UsdaCandidate } from "@/lib/food-sources/usda";

export type WorkbenchOperation = "ai" | "usda" | "foods";

export interface WorkbenchOrigin {
  key: string;
  operation: WorkbenchOperation;
}

/**
 * One immutable application event from the workbench to the review rows.
 * `id` makes repeated retries of the same row distinct state transitions.
 */
export interface WorkbenchApplied {
  id: number;
  key: string;
  operation: WorkbenchOperation;
  label?: string;
  foodId?: string;
  proposal?: CapturedFoodInput;
  values?: ProposedNutrient[];
  aiOrigin?: AiSelectionOrigin;
  candidate?: UsdaCandidate;
  receipt?: string;
  message?: string;
}

/** Mirrors the USDA action's allowlists; the action revalidates both. */
const DATA_TYPES = [
  { value: "", label: "All data types" },
  { value: "Foundation", label: "Foundation (research-grade)" },
  { value: "SR Legacy", label: "Reference (SR Legacy)" },
  { value: "Survey (FNDDS)", label: "Survey (FNDDS)" },
  { value: "Branded", label: "Branded products" },
] as const;

const SORTS = [
  { value: "score", label: "Best match" },
  { value: "publishedDate", label: "Newest first" },
  { value: "description", label: "A–Z" },
] as const;

type PriorOrigin = "plan-ai" | "retry-ai" | "none";

interface PriorContext {
  origin: PriorOrigin;
  values: ProposedNutrient[];
  notes?: string;
}

/**
 * Reconstruct prior context from the *selection*, never from a claim typed by
 * the user. Values are context for the next request, not known nutrients.
 */
function priorFromSelection(
  selection: PlanFoodSelection | undefined,
  review: PlanFoodReview,
): PriorContext {
  if (selection?.kind !== "custom") return { origin: "none", values: [] };
  const proposal = selection.proposal;
  const codes = (proposal.estimated ?? []).filter(
    (code): code is NutrientCode => typeof code === "string",
  );
  if (proposal.source !== "ai-generated" || codes.length === 0) {
    return { origin: "none", values: [] };
  }
  const values: ProposedNutrient[] = [];
  for (const code of codes) {
    const amount = proposal.nutrients?.[code];
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) continue;
    const note = proposal.estimatedNotes?.[code] ?? "";
    const match = note.match(/^\[(low|medium|high)\]\s*(.*)$/);
    values.push({
      code,
      amountPer100g: amount,
      confidence: match ? (match[1] as ProposedNutrient["confidence"]) : "low",
      reason: (match?.[2] ?? note).slice(0, 300),
    });
  }
  if (values.length === 0) return { origin: "none", values: [] };
  const origin: PriorOrigin =
    selection.aiOrigin?.origin === "retry-ai"
      ? "retry-ai"
      : selection.aiOrigin?.origin === "plan-ai"
        ? "plan-ai"
        : "plan-ai";
  return {
    origin,
    values,
    ...(review.proposal?.notes ? { notes: review.proposal.notes } : {}),
  };
}

function attemptCount(activity: ActivityResult | null): string {
  if (!activity || "unavailable" in activity) return "Not recorded";
  return `${activity.aiAttempts} AI attempt${activity.aiAttempts === 1 ? "" : "s"} · ${activity.usdaNetworkCalls} USDA network call${activity.usdaNetworkCalls === 1 ? "" : "s"}`;
}

/**
 * The contextual operation pane inside the single recipe dialog.
 *
 * It is a `region`, not a second modal: the parent dialog keeps the only focus
 * trap. Opening it focuses a static heading; Escape and Close are handled by
 * the parent and return focus to the exact row button that opened it.
 */
export function IngredientWorkbench({
  origin,
  review,
  selection,
  savedFoods,
  activity,
  activityGroupId,
  activityEntityId,
  onClose,
  onApplied,
  onActivityChange,
}: {
  origin: WorkbenchOrigin;
  review: PlanFoodReview;
  selection: PlanFoodSelection | undefined;
  savedFoods: Food[];
  activity: ActivityResult | null;
  activityGroupId?: string;
  activityEntityId?: string;
  onClose: () => void;
  onApplied: (applied: WorkbenchApplied) => void;
  onActivityChange?: () => void | Promise<void>;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sequence = useRef(0);
  const [note, setNote] = useState("");
  const [images, setImages] = useState<CapturedImage[]>([]);
  const [query, setQuery] = useState(review.name);
  const [dataType, setDataType] = useState("");
  const [sortBy, setSortBy] = useState<string>("score");
  const [results, setResults] = useState<UsdaCandidate[]>([]);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] = useState("All");
  const [libraryOrigin, setLibraryOrigin] = useState<"all" | FoodOrigin>("all");
  const [libraryState, setLibraryState] = useState<"all" | Food["state"]>("all");
  const [libraryKind, setLibraryKind] = useState<"all" | Food["kind"]>("all");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const prior = priorFromSelection(selection, review);
  const operationLabel =
    origin.operation === "ai" ? "AI revision" : origin.operation === "foods" ? "Saved foods" : "USDA lookup";
  const libraryCategories = useMemo(() => {
    const set = new Set(savedFoods.map((food) => food.category));
    return ["All", ...Array.from(set).filter((category) => category !== "All").sort()];
  }, [savedFoods]);
  const libraryResults = useMemo(
    () => filterFoods(savedFoods, {
      query: libraryQuery,
      category: libraryCategory,
      origin: libraryOrigin,
      state: libraryState,
      kind: libraryKind,
    }),
    [savedFoods, libraryQuery, libraryCategory, libraryOrigin, libraryState, libraryKind],
  );

  useLayoutEffect(() => {
    setNote("");
    setImages([]);
    setQuery(review.name);
    setDataType("");
    setSortBy("score");
    setResults([]);
    setLibraryQuery("");
    setLibraryCategory("All");
    setLibraryOrigin("all");
    setLibraryState("all");
    setLibraryKind("all");
    setStatus(null);
    setError(null);
    // Focus before paint so a fast typist cannot lose the first keystroke to
    // a late animation-frame callback stealing focus from the USDA query.
    // Keep the current scroll position: the pane is sticky, and jumping the
    // dialog back to its heading would scroll the button that opened it —
    // and the connector drawn from it — out of view.
    headingRef.current?.focus({ preventScroll: true });
  }, [origin.key, origin.operation, review.name]);

  function notifyActivity(): void {
    if (onActivityChange) void Promise.resolve(onActivityChange()).catch(() => {});
  }

  function nextId(): number {
    sequence.current += 1;
    return sequence.current;
  }

  async function retry(): Promise<void> {
    if (running) return;
    setRunning(true);
    setError(null);
    setStatus(
      prior.origin === "none"
        ? "Asking AI for per-100 g values. This is one explicit, counted call."
        : "Asking AI to revise the values above, with your note and photos as context. This is one counted call.",
    );
    try {
      const result = await retryPlanFoodAction({
        key: review.key,
        name: review.name,
        note: note.trim() || undefined,
        images: images.length ? images : undefined,
        activityGroupId,
        prior: {
          origin: prior.origin,
          values: prior.values,
          ...(prior.notes ? { notes: prior.notes } : {}),
          groupId: selection?.kind === "custom" ? selection.aiOrigin?.groupId : undefined,
          model: selection?.kind === "custom" ? selection.aiOrigin?.model : undefined,
        },
      });
      if (!result.ok) {
        setError(result.message ?? "That revision failed.");
        setStatus(null);
        return;
      }
      const used =
        result.priorUsed.origin === "none"
          ? "No prior AI context was used."
          : `Prior AI values from ${result.priorUsed.origin === "plan-ai" ? "the plan" : "the earlier revision"} were carried forward.`;
      const ledger = result.activity && !("unavailable" in result.activity)
        ? `${result.activity.aiAttempts} AI attempt${result.activity.aiAttempts === 1 ? "" : "s"} recorded.`
        : "Activity is temporarily unavailable.";
      setStatus(`${used} ${ledger}`);
      if (result.proposal) {
        onApplied({
          id: nextId(),
          key: review.key,
          operation: "ai",
          label: "AI revision — every value marked estimated",
          proposal: result.proposal,
          values: result.values,
          aiOrigin: {
            origin: "retry-ai",
            groupId: activityGroupId ?? "",
            model: result.model ?? "unknown",
            ...(note.trim() ? { note: note.trim().slice(0, 1000) } : {}),
          },
        });
      } else if (result.message) {
        setStatus(`${result.message} ${ledger}`);
      }
    } catch {
      setError("The revision failed. You can still enter the values yourself.");
      setStatus(null);
    } finally {
      setRunning(false);
      notifyActivity();
    }
  }

  async function search(): Promise<void> {
    const exactQuery = query.trim();
    if (!exactQuery || running) return;
    setRunning(true);
    setError(null);
    setStatus(`Searching FoodData Central for “${exactQuery}” — this is one opt-in network call.`);
    try {
      const response = await searchUsdaAction(exactQuery, {
        dataType: dataType || undefined,
        sortBy,
        purpose: "manual-review-search",
        entityType: "recipe",
        entityId: activityEntityId,
        requestGroupId: activityGroupId,
      });
      if (!response.ok) {
        setError(response.message ?? "That USDA search failed.");
        setStatus(null);
        return;
      }
      setResults(response.results ?? []);
      setStatus(
        `Exact query: “${exactQuery}” · ${dataType || "All data types"} · ${SORTS.find((sort) => sort.value === sortBy)?.label ?? sortBy}. ` +
          `${response.results?.length ?? 0} match${response.results?.length === 1 ? "" : "es"}.`,
      );
    } catch {
      setError("That USDA search failed. You can still use New Food.");
      setStatus(null);
    } finally {
      setRunning(false);
      notifyActivity();
    }
  }

  async function pick(candidate: UsdaCandidate): Promise<void> {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      const response = await importUsdaAction(candidate.fdcId, {
        purpose: "manual-review-import",
        entityType: "recipe",
        entityId: activityEntityId,
        requestGroupId: activityGroupId,
      });
      if (!response.ok || !response.proposal) {
        setError(response.message ?? "That USDA record could not be loaded.");
        return;
      }
      onApplied({
        id: nextId(),
        key: review.key,
        operation: "usda",
        label: candidate.name,
        proposal: response.proposal,
        candidate,
        ...(response.receipt ? { receipt: response.receipt } : {}),
      });
      setStatus(`Selected “${candidate.name}”. Nothing is saved until you confirm the recipe.`);
    } catch {
      setError("That USDA record could not be loaded. You can still use New Food.");
    } finally {
      setRunning(false);
      notifyActivity();
    }
  }

  function pickSaved(food: Food): void {
    onApplied({
      id: nextId(),
      key: review.key,
      operation: "foods",
      foodId: food.id,
      label: `Saved food: ${food.name}`,
      proposal: foodToInput(food),
    });
    setStatus(`Selected “${food.name}” from your library. Confirm the row to use it.`);
  }

  return (
    <section
      id="ingredient-workbench"
      data-workbench-open="true"
      role="region"
      aria-labelledby="ingredient-workbench-title"
      className="ingredient-workbench flex w-full shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-accent/30 bg-surface p-3 shadow-card outline-none sm:w-[22rem]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3
            id="ingredient-workbench-title"
            ref={headingRef}
            tabIndex={-1}
            className="text-xs font-semibold text-ink outline-none"
          >
            Working on: {review.name} · {operationLabel}
          </h3>
          <p className="mt-0.5 text-[10px] leading-snug text-muted">
            {attemptCount(activity)} · this pane stays open; nothing is written until you confirm.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close ingredient workbench"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink/45 hover:bg-ink/5"
        >
          ✕
        </button>
      </div>

      <div aria-live="polite" className="min-h-[2rem] text-[10px] leading-snug text-muted">
        {status ?? (origin.operation === "ai"
          ? "Add a note or photo if you have one, then ask AI. Every estimate or retry is its own counted call."
          : origin.operation === "foods"
            ? "Search your saved foods locally — no AI or USDA call is made. Pick a row to prefill it, then confirm the recipe."
            : "Search FoodData Central yourself. No lookup happens until you press Search, and importing a record is a second explicit call.")}
      </div>

      {origin.operation === "ai" ? (
        <>
          <div className="rounded-lg border border-line bg-bg p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink/45">
              Prior AI context
            </p>
            {prior.origin === "none" ? (
              <p className="mt-1 text-[10px] leading-snug text-muted">
                No prior AI context — this row came from a saved food or a blank New Food.
              </p>
            ) : (
              <>
                <p className="mt-1 text-[10px] leading-snug text-muted">
                  {prior.origin === "plan-ai" ? "Proposed by the plan call." : "Proposed by an earlier revision."}{" "}
                  Every value below was marked estimated and is shown to you before it is used.
                </p>
                {prior.notes && (
                  <p className="mt-1 text-[10px] italic leading-snug text-ink/55">Plan note: {prior.notes}</p>
                )}
                <ul className="mt-1.5 max-h-24 space-y-0.5 overflow-y-auto font-mono text-[9px] text-ink/70">
                  {prior.values.map((value) => (
                    <li key={value.code}>
                      {value.code}: {value.amountPer100g}/100 g · {value.confidence} · {value.reason || "no reason recorded"}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <label className="block text-[10px] font-medium text-ink/70" htmlFor="workbench-note">
            Correction note (optional)
          </label>
          <textarea
            id="workbench-note"
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 1000))}
            rows={3}
            placeholder="e.g. this is dry roasted, not raw; use the label photo"
            className="w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-[11px]"
          />
          <p className="text-[9px] text-muted">
            Recommended for a retry. {note.length}/1000 characters
          </p>

          <ImageCapture
            label="Photos for this retry (optional)"
            hint="Up to 3. The model sees these as context, not as an authoritative label."
            disabled={running}
            onChange={setImages}
          />

          <button
            type="button"
            onClick={() => void retry()}
            disabled={running}
            className="rounded-md bg-accent px-3 py-1.5 text-[11px] font-semibold text-accent-ink disabled:opacity-50"
          >
            {running
              ? "Working…"
              : prior.origin === "none"
                ? "Estimate with AI"
                : "Retry with AI"}
          </button>
        </>
      ) : origin.operation === "foods" ? (
        <>
          <label className="block text-[10px] font-medium text-ink/70" htmlFor="workbench-food-query">
            Search saved foods
          </label>
          <input
            id="workbench-food-query"
            value={libraryQuery}
            onChange={(event) => setLibraryQuery(event.target.value)}
            placeholder="Search foods as you type…"
            aria-label="Search saved foods"
            className="w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-[11px]"
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-medium text-ink/70">
              Category
              <select
                value={libraryCategory}
                onChange={(event) => setLibraryCategory(event.target.value)}
                aria-label="Filter by category"
                className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-[10px]"
              >
                {libraryCategories.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
            <label className="text-[10px] font-medium text-ink/70">
              State
              <select
                value={libraryState}
                onChange={(event) => setLibraryState(event.target.value as "all" | Food["state"])}
                aria-label="Filter by state"
                className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-[10px]"
              >
                <option value="all">All</option>
                <option value="raw">Raw</option>
                <option value="cooked">Cooked</option>
              </select>
            </label>
            <label className="text-[10px] font-medium text-ink/70">
              Kind
              <select
                value={libraryKind}
                onChange={(event) => setLibraryKind(event.target.value as "all" | Food["kind"])}
                aria-label="Filter by kind"
                className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-[10px]"
              >
                <option value="all">All</option>
                <option value="raw">Raw</option>
                <option value="branded">Branded</option>
                <option value="composite">Composite</option>
                <option value="provisional">Provisional</option>
              </select>
            </label>
          </div>
          <div
            role="group"
            aria-label="Filter by origin"
            className="flex h-8 w-fit flex-wrap items-center gap-0.5 rounded-lg bg-ink/[0.06] p-0.5 text-[10px] font-medium"
          >
            {FOOD_ORIGINS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setLibraryOrigin(option.value)}
                aria-pressed={libraryOrigin === option.value}
                className={`rounded-md px-2 py-1 transition ${
                  libraryOrigin === option.value ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                {option.label} ({option.value === "all"
                  ? savedFoods.length
                  : savedFoods.filter((food) => foodOrigin(food) === option.value).length})
              </button>
            ))}
          </div>
          {libraryResults.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-[10px] leading-snug text-muted">
              No saved foods match. Try a different spelling or filter, or use USDA, AI or New Food.
            </p>
          ) : (
            <ul aria-label="Saved foods" className="max-h-[24rem] space-y-1.5 overflow-y-auto pr-1">
              {libraryResults.map((food) => (
                <li key={food.id}>
                  <button
                    type="button"
                    onClick={() => pickSaved(food)}
                    aria-label={`Use ${food.name}`}
                    className="w-full rounded-lg border border-line bg-bg p-2 text-left transition hover:border-accent/35 hover:shadow-card"
                  >
                    <span className="block truncate text-[11px] font-semibold text-ink">{food.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <ProvenanceChip provenance={foodProvenance(food.source ?? null, food.sourceKind ?? null)} />
                      <span className="text-[9px] text-muted">
                        {food.category} · {food.kind} · {food.state}
                        {food.aliases?.length ? ` · ${food.aliases.slice(0, 3).join(", ")}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[9px] text-ink/45">
            {libraryResults.length} of {savedFoods.length} saved foods · local only, no counted call.
          </p>
        </>
      ) : (
        <>
          <label className="block text-[10px] font-medium text-ink/70" htmlFor="workbench-usda-query">
            Exact USDA query
          </label>
          <input
            id="workbench-usda-query"
            value={query}
            onChange={(event) => setQuery(event.target.value.slice(0, 200))}
            onKeyDown={(event) => {
              if (event.key === "Enter") void search();
            }}
            className="w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-[11px]"
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-medium text-ink/70">
              Data type
              <select
                value={dataType}
                onChange={(event) => setDataType(event.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-[10px]"
              >
                {DATA_TYPES.map((item) => (
                  <option key={item.value || "all"} value={item.value}>{item.label}</option>
                ))}
              </select>
            </label>
            <label className="text-[10px] font-medium text-ink/70">
              Sort
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-[10px]"
              >
                {SORTS.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={() => void search()}
            disabled={running || !query.trim()}
            className="rounded-md border border-line px-3 py-1.5 text-[11px] font-medium disabled:opacity-50"
          >
            {running ? "Searching…" : "Search USDA — one counted call"}
          </button>
          {results.length > 0 && (
            <UsdaCandidateList
              candidates={results}
              onPick={(candidate) => void pick(candidate)}
              busy={running}
              selectedFdcId={selection?.kind === "usda" ? selection.fdcId : null}
              label={`USDA matches for ${review.name}`}
              actionContext={review.name}
            />
          )}
        </>
      )}

      {error && <p role="alert" className="text-[10px] leading-snug text-danger-ink">{error}</p>}
      <p className="mt-auto border-t border-line/70 pt-2 text-[9px] leading-snug text-ink/45">
        {origin.operation === "foods"
          ? `Close returns you to the ${review.name} row. Picking a saved food only prefills it — the recipe is unchanged until you confirm.`
          : `Close returns you to the ${review.name} row. Retry as many times as you need — only the app's real daily cap or a temporarily busy provider can stop a call.`}
      </p>
    </section>
  );
}
