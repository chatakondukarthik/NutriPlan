"use client";

import {
  FOOD_CATEGORIES,
  type FoodDraft,
} from "@/lib/food-draft";
import { NUTRIENT_CODES, NUTRIENTS } from "@/lib/nutrition/types";

/**
 * The editable fields every food form shares.
 *
 * `/foods/new` and the AI ingredient review render this same component over
 * the same `FoodDraft`, so a fix to provenance, units or the estimated flag
 * lands in both places instead of drifting into two near-copies.
 */
export function FoodFields({
  draft,
  onChange,
  compact = false,
}: {
  draft: FoodDraft;
  onChange: (next: FoodDraft) => void;
  compact?: boolean;
}) {
  const patch = (values: Partial<FoodDraft>) => onChange({ ...draft, ...values });
  const knownCount = NUTRIENT_CODES.filter((code) => (draft.nutrients[code] ?? "").trim() !== "").length;
  const gap = compact ? "gap-2" : "gap-3";
  const needsServing = draft.basis === "per_serving" && !(Number(draft.servingSizeG) > 0);
  const needsPack =
    draft.basis === "per_pack" &&
    (!(Number(draft.servingSizeG) > 0) || !(Number(draft.servingsPerPack) > 0));

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className={`grid ${gap} sm:grid-cols-2`}>
        <label className="flex flex-col gap-1 text-xs sm:col-span-2">
          <span className="font-medium">Name</span>
          <input
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder="e.g. Mom's curd"
            className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs sm:col-span-2">
          <span className="font-medium">
            Also known as <span className="font-normal text-muted">(optional, comma separated)</span>
          </span>
          <input
            value={draft.aliases}
            onChange={(event) => patch({ aliases: event.target.value })}
            placeholder="dahi, kalonji curd…"
            className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Category</span>
          <select
            value={draft.category}
            onChange={(event) => patch({ category: event.target.value })}
            className="rounded-md border border-line bg-bg px-2 py-2 text-sm"
          >
            {FOOD_CATEGORIES.map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Type</span>
          <select
            value={draft.kind}
            onChange={(event) => patch({ kind: event.target.value })}
            className="rounded-md border border-line bg-bg px-2 py-2 text-sm"
          >
            <option value="provisional">Homemade / provisional</option>
            <option value="branded">Branded / packaged</option>
            <option value="raw">Raw ingredient</option>
            <option value="composite">Composite</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">State</span>
          <select
            value={draft.state}
            onChange={(event) => patch({ state: event.target.value })}
            className="rounded-md border border-line bg-bg px-2 py-2 text-sm"
          >
            <option value="raw">Raw</option>
            <option value="cooked">Cooked</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Nutrients are per…</span>
          <select
            value={draft.basis}
            onChange={(event) => patch({ basis: event.target.value })}
            className="rounded-md border border-line bg-bg px-2 py-2 text-sm"
          >
            <option value="per_100g">100 g</option>
            <option value="per_serving">one serving</option>
            <option value="per_pack">the pack</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Serving size <span className="font-normal text-muted">(g)</span></span>
          <input
            value={draft.servingSizeG}
            onChange={(event) => patch({ servingSizeG: event.target.value })}
            className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Servings per pack</span>
          <input
            value={draft.servingsPerPack}
            onChange={(event) => patch({ servingsPerPack: event.target.value })}
            className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
          />
        </label>
      </div>

      {(needsServing || needsPack) && (
        <p role="alert" className="rounded-md border border-warn/40 bg-warn/5 px-2 py-1.5 text-[11px] leading-snug text-warn-ink">
          {needsServing
            ? "Add a serving size before saving per-serving values — otherwise they cannot be converted."
            : "Add a serving size and servings per pack before saving pack values."}
        </p>
      )}

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink/50">Nutrients</h3>
            <p className="text-[11px] leading-snug text-muted">
              {draft.basis === "per_100g"
                ? "Amounts are per 100 g. Blank = unknown, never zero."
                : `Amounts are per ${draft.basis === "per_pack" ? "pack" : "serving"}. They are converted to per 100 g when saved, so recipes and the diary stay consistent. Blank = unknown, never zero.`}
            </p>
          </div>
          <span className="tabular text-[10px] text-ink/50">{knownCount}/{NUTRIENT_CODES.length} known</span>
        </div>
        <div className={`mt-2 grid grid-cols-2 gap-1.5 ${compact ? "" : "sm:grid-cols-3"}`}>
          {NUTRIENT_CODES.map((code) => {
            const meta = NUTRIENTS[code];
            const value = draft.nutrients[code] ?? "";
            const estimated = draft.estimated.has(code);
            return (
              <div key={code} className="flex items-baseline justify-between gap-1.5 rounded-lg border border-line bg-bg px-2 py-1.5">
                <span className="text-[10px] leading-tight text-ink/60" title={meta.label}>{meta.short}</span>
                <span className="flex items-baseline gap-1">
                  <input
                    aria-label={`${meta.label} ${meta.unit}`}
                    value={value}
                    onChange={(event) => {
                      const nutrients = { ...draft.nutrients };
                      if (event.target.value === "") delete nutrients[code];
                      else nutrients[code] = event.target.value;
                      // A model reason describes the model's number. Once a
                      // person changes the number, that reason is stale.
                      const estimatedNotes = { ...draft.estimatedNotes };
                      delete estimatedNotes[code];
                      patch({ nutrients, estimatedNotes });
                    }}
                    inputMode="decimal"
                    className="w-14 rounded border-0 bg-transparent p-0 text-right text-xs focus:outline-none"
                  />
                  <span className="text-[9px] text-muted">{meta.unit}</span>
                  {value.trim() !== "" && (
                    <input
                      type="checkbox"
                      aria-label={`Mark ${meta.label} as estimated`}
                      checked={estimated}
                      onChange={(event) => {
                        const estimatedSet = new Set(draft.estimated);
                        if (event.target.checked) estimatedSet.add(code);
                        else estimatedSet.delete(code);
                        const estimatedNotes = { ...draft.estimatedNotes };
                        delete estimatedNotes[code];
                        patch({ estimated: estimatedSet, estimatedNotes });
                      }}
                      className="h-3 w-3 accent-accent"
                      title="This value is an estimate, not a measured fact"
                    />
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
