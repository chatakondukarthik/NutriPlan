"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Node } from "@xyflow/react";
import { searchFoods } from "@/lib/nutrition/food-search";
import { useFoodSearch } from "@/components/use-food-search";
import { fromGrams, parseUnitKey, toGrams, unitsFor } from "@/lib/nutrition/units";
import { MAX_FOOD_LABEL } from "@/lib/nutrition/graph-validate";
import { MAX_NOTE_LENGTH } from "@/lib/notes";
import { fmt } from "@/lib/format";
import { NUTRIENT_CODES, NUTRIENTS, type Food } from "@/lib/nutrition/types";

type FoodInspectorData = {
  label?: string;
  foodName?: string;
  foodId: string;
  grams: number;
  amount?: number | null;
  unit?: string | null;
  note?: string | null;
};

function sourceLabel(food: Food | undefined): string | null {
  if (!food?.source) return null;
  if (food.source === "usda") return "Imported from USDA FoodData Central";
  if (food.source === "openfoodfacts") return "Imported from Open Food Facts";
  return `Source: ${food.source}`;
}

/**
 * The clicked-ingredient panel.
 *
 * Three jobs, in the order a cook thinks about them: what this recipe calls
 * the ingredient, which food it actually points at, and how much. The food
 * row is always visible even when the recipe name is custom, and the linked
 * food can be changed here without deleting the ingredient or its notes.
 */
export function FoodInspector({
  node,
  foods,
  onPatch,
  onRemove,
  onReplaceFood,
}: {
  node: Node;
  foods: Food[];
  onPatch: (id: string, patch: Record<string, unknown>) => void;
  onRemove: (id: string) => void;
  onReplaceFood: (id: string, food: Food) => void;
}) {
  const d = node.data as FoodInspectorData;
  const food = foods.find((candidate) => candidate.id === d.foodId);
  const amount = d.amount ?? d.grams;
  const unitKey = d.unit ?? "g";
  const parsed = parseUnitKey(unitKey);
  const preview = food
    ? toGrams(food, { amount: Number(amount) || 0, unit: parsed.unit, portionLabel: parsed.portionLabel })
    : null;
  const resolved = preview?.ok ? preview.grams : d.grams;
  const [showAll, setShowAll] = useState(false);
  const [replacing, setReplacing] = useState(false);
  // Switching units re-derives the amount from grams. Keep the assumption the
  // inverse conversion made visible even after the node data is patched.
  const [unitNote, setUnitNote] = useState<string | null>(null);

  // The input is allowed to be empty while typing even though the canvas
  // falls back to the food's name. Only a trimmed value becomes the recipe's
  // stored label.
  const [nameDraft, setNameDraft] = useState(d.label ?? "");
  useEffect(() => {
    setNameDraft(d.label ?? "");
  }, [node.id, d.label]);

  function patchAmount(nextAmount: number) {
    const next = food
      ? toGrams(food, { amount: nextAmount, unit: parsed.unit, portionLabel: parsed.portionLabel })
      : null;
    setUnitNote(null);
    onPatch(node.id, {
      amount: nextAmount,
      grams: next?.ok ? next.grams : nextAmount,
    });
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-wider text-ink/40">Ingredient</p>
          <h2 className="font-display text-sm font-semibold tracking-tight text-ink">
            {d.label || food?.name || "Ingredient"}
          </h2>
        </div>
      </div>

      <label className="mt-3 flex flex-col gap-1 text-xs">
        <span className="font-medium">Ingredient name</span>
        <input
          value={nameDraft}
          onChange={(event) => {
            const next = event.target.value;
            setNameDraft(next);
            onPatch(node.id, { label: next.trim() ? next : "" });
          }}
          maxLength={MAX_FOOD_LABEL}
          aria-label="Ingredient name"
          placeholder={food?.name ?? "Ingredient name"}
          className="rounded-md border border-line bg-bg px-2 py-1.5 text-sm"
        />
        <span className="text-[10px] text-ink/40">
          What this recipe calls it. Leave blank to use the food name.
        </span>
      </label>

      {/* ---------------- Linked food ---------------- */}
      <div className="mt-3 rounded-lg border border-line bg-bg px-2.5 py-2">
        <p className="text-[10px] font-medium uppercase tracking-wider text-ink/40">Food</p>
        <div className="mt-0.5 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink" title={food?.name ?? d.foodId}>
              {food?.name ?? d.foodId}
            </p>
            {sourceLabel(food) && (
              <p className="mt-0.5 text-[10px] leading-snug text-muted">{sourceLabel(food)}</p>
            )}
            {!food && (
              <p className="mt-0.5 text-[10px] leading-snug text-warn-ink">
                Not in your library — its nutrients are unavailable.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setReplacing((open) => !open)}
            aria-expanded={replacing}
            className="shrink-0 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink/60 hover:bg-ink/5"
          >
            {replacing ? "Cancel" : "Change food"}
          </button>
        </div>

        {replacing && (
          <FoodSwapPicker
            currentFoodId={d.foodId}
            foods={foods}
            onPick={(picked) => {
              onReplaceFood(node.id, picked);
              setReplacing(false);
            }}
          />
        )}
      </div>

      <div className="mt-3 flex flex-col gap-1 text-xs">
        <span className="font-medium">Amount</span>
        <div className="flex items-stretch gap-1.5">
          <input
            type="number"
            min={0}
            step="any"
            value={amount}
            aria-label="Quantity"
            onChange={(event) => patchAmount(Math.max(0, Number(event.target.value) || 0))}
            className="w-24 min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1.5 text-sm"
          />
          <select
            value={unitKey}
            aria-label="Unit"
            onChange={(event) => {
              const nextKey = event.target.value;
              if (!food) {
                onPatch(node.id, { unit: nextKey });
                return;
              }
              const parsedKey = parseUnitKey(nextKey);
              // Keep the mass, re-derive the amount for the new unit.
              const derived = fromGrams(food, resolved, parsedKey.unit, parsedKey.portionLabel);
              if (!derived.ok) {
                setUnitNote(null);
                onPatch(node.id, { unit: nextKey });
                return;
              }
              setUnitNote(derived.note ?? null);
              onPatch(node.id, { amount: derived.amount, unit: nextKey, grams: resolved });
            }}
            className="max-w-[130px] rounded-md border border-line bg-bg px-2 py-1.5 text-sm"
          >
            {food ? (
              unitsFor(food).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))
            ) : (
              <option value="g">g</option>
            )}
          </select>
        </div>
        <p className="text-[10px] text-ink/45">
          = <span className="tabular font-medium text-ink/65">{fmt(resolved, 0)} g</span>
          {preview && !preview.ok && (
            <span className="ml-1 text-warn-ink">· {preview.reason}</span>
          )}
          {(preview?.ok && preview.note) || unitNote ? (
            <span className="ml-1 text-warn-ink">
              · {(preview?.ok && preview.note) || unitNote}
            </span>
          ) : null}
        </p>
      </div>

      {food && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="flex items-center gap-1 text-xs font-medium text-muted hover:text-ink"
          >
            <span className={`transition-transform ${showAll ? "rotate-90" : ""}`}>▸</span>
            Nutrients per 100 g
            {Object.values(food.nutrients).some((value) => value?.amount == null) ? " (some unknown)" : ""}
          </button>
          {showAll && (
            <ul className="mt-2 divide-y divide-line border-t border-line text-xs">
              {NUTRIENT_CODES.map((code) => {
                const value = food.nutrients[code];
                const meta = NUTRIENTS[code];
                const unknown = value?.amount == null;
                return (
                  <li key={code} className="flex items-baseline justify-between gap-2 py-1.5">
                    <span className="text-ink/70">{meta.label}</span>
                    <span className="tabular text-ink/55">
                      {unknown ? (
                        <span className="text-ink/30">unknown</span>
                      ) : (
                        `${fmt(value.amount!, meta.precision)} ${meta.unit}`
                      )}
                      {value?.status === "estimated" && (
                        <span className="ml-1 rounded bg-warn-soft px-1 text-[9px] text-warn-ink">
                          est
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <label className="mt-4 flex flex-col gap-1 text-xs">
        <span className="flex items-baseline justify-between font-medium">
          <span>Note (optional)</span>
          {(d.note?.length ?? 0) > MAX_NOTE_LENGTH * 0.8 && (
            <span className="tabular text-[10px] text-ink/35">
              {d.note?.length}/{MAX_NOTE_LENGTH}
            </span>
          )}
        </span>
        <textarea
          value={d.note ?? ""}
          onChange={(event) => onPatch(node.id, { note: event.target.value })}
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          placeholder="e.g. Pat dry before searing."
          className="rounded-md border border-line bg-bg px-2 py-1.5 text-sm"
        />
        <span className="text-[10px] text-ink/40">
          Prep or handling detail for this ingredient. Optional — leave it empty if there is nothing worth
          noting.
        </span>
      </label>

      <button
        type="button"
        onClick={() => onRemove(node.id)}
        className="mt-4 text-xs text-danger-ink underline"
      >
        Remove ingredient
      </button>
    </div>
  );
}

/** Search the same library the palette uses, then swap the node's food. */
function FoodSwapPicker({
  currentFoodId,
  foods,
  onPick,
}: {
  currentFoodId: string;
  foods: Food[];
  onPick: (food: Food) => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const { foods: pool, loading } = useFoodSearch(foods, { query, limit: 24 });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const list = query.trim() ? searchFoods(pool, query) : pool;
    return list.filter((food) => food.id !== currentFoodId).slice(0, 8);
  }, [pool, query, currentFoodId]);

  return (
    <div className="mt-2 border-t border-line pt-2">
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search foods…"
        aria-label="Search foods to replace"
        className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs"
      />
      <ul className="mt-1.5 max-h-52 space-y-0.5 overflow-auto">
        {results.map((food) => (
          <li key={food.id}>
            <button
              type="button"
              onClick={() => onPick(food)}
              className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-ink/5"
            >
              <span className="block truncate font-medium">{food.name}</span>
              {(food.category || food.source) && (
                <span className="block truncate text-[10px] text-muted">
                  {[food.category, food.source].filter(Boolean).join(" · ")}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {results.length === 0 && (
        <p role="status" className="px-2 py-1.5 text-[11px] text-muted">
          {loading ? "Searching…" : "No match. Try a shorter word, or add the food in Foods first."}
        </p>
      )}
    </div>
  );
}
