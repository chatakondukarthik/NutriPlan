"use client";

import type { UsdaCandidate } from "@/lib/food-sources/usda";

/**
 * One USDA result row, shared by `/foods/new` and the AI ingredient review.
 * Calories and data type are shown *before* import: same-name records can
 * differ wildly, and the user is the one who decides which is plausible.
 */
export function UsdaCandidateList({
  candidates,
  onPick,
  busy = false,
  selectedFdcId,
  label,
  actionContext,
}: {
  candidates: UsdaCandidate[];
  onPick: (candidate: UsdaCandidate) => void;
  busy?: boolean;
  selectedFdcId?: number | null;
  label?: string;
  /** Ingredient name, so repeated "Use this" buttons remain distinguishable. */
  actionContext?: string;
}) {
  if (candidates.length === 0) return null;
  return (
    <ul
      aria-label={label ?? "USDA matches"}
      className="max-h-52 divide-y divide-line overflow-auto rounded-md border border-line bg-surface p-1 text-xs"
    >
      {candidates.map((candidate) => {
        const meta = [
          candidate.dataType,
          candidate.category,
          candidate.kcalPer100g != null ? `${candidate.kcalPer100g} kcal/100 g` : "kcal unknown",
          candidate.publishedDate ? `pub ${candidate.publishedDate}` : null,
          candidate.brandOwner ? `owner ${candidate.brandOwner}` : null,
          candidate.gtinUpc ? `UPC ${candidate.gtinUpc}` : null,
          candidate.packageWeight ? String(candidate.packageWeight) : null,
          candidate.ingredients ? `ingredients ${candidate.ingredients.slice(0, 160)}` : null,
          `fdc ${candidate.fdcId}`,
        ]
          .filter(Boolean)
          .join(" · ");
        const selected = candidate.fdcId === selectedFdcId;
        return (
          <li key={candidate.fdcId} title={meta} className="flex items-start justify-between gap-2 px-1.5 py-1.5 hover:bg-ink/5">
            <span className="min-w-0">
              <span className="block truncate font-medium leading-snug">{candidate.name}</span>
              <span className="mt-0.5 block truncate text-[9px] leading-snug text-muted">
                {candidate.dataType && (
                  <span className="mr-1 rounded bg-ink/5 px-1 py-px font-medium">{candidate.dataType}</span>
                )}
                {candidate.kcalPer100g != null && (
                  <span className="tabular mr-1 font-medium text-ink/70">{candidate.kcalPer100g} kcal/100 g</span>
                )}
                {candidate.category}
                {candidate.brand ? ` · ${candidate.brand}` : ""}
                {candidate.publishedDate ? ` · ${candidate.publishedDate}` : ""}
                {candidate.gtinUpc ? ` · UPC ${candidate.gtinUpc}` : ""}
                {` · fdc ${candidate.fdcId}`}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onPick(candidate)}
              disabled={busy}
              aria-pressed={selected}
              aria-label={`${selected ? "Selected" : "Use this"} ${candidate.name}${
                actionContext ? ` for ${actionContext}` : ""
              }`}
              className="mt-0.5 shrink-0 rounded-md border border-line px-2 py-0.5 text-[10px] font-medium disabled:opacity-50"
            >
              {selected ? "Selected" : "Use this"}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
