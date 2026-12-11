"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Food } from "@/lib/nutrition/types";
import { searchFoodsAction } from "@/app/actions";
import { mergeFoodLists } from "@/components/use-food-search";
import { runningTests } from "@/lib/runtime";
import { filterFoods, FOOD_ORIGINS } from "@/lib/nutrition/food-search";
import { toGrams, parseUnitKey } from "@/lib/nutrition/units";
import { defaultAmountFor } from "@/lib/nutrition/defaults";
import { serializeFragment } from "@/lib/recipe-fragment";
import { BulkEstimateButton } from "@/components/bulk-estimate-button";
import { Spotlight } from "@/components/spotlight";
import { AnimatePresence, motion } from "motion/react";
import { SPRING } from "@/lib/motion/tokens";
import { ProvenanceChip } from "@/components/provenance-chip";
import { foodOrigin, foodProvenance, type FoodOrigin } from "@/lib/provenance";
import { NUTRIENT_CODES } from "@/lib/nutrition/types";

const CATEGORIES = ["All", "Dairy", "Grains", "Vegetables", "Fruits", "Legumes", "Oils", "Nuts", "Meat", "Seafood", "Spices", "Beverages", "Custom"];

/**
 * The rack now holds thousands of reference foods. Rendering every match would
 * put the whole table in the DOM at once, so the list pages in batches. The
 * count line always says how many matched, and "Show more" discloses the rest.
 */
export const FOOD_PAGE_SIZE = 60;

export function FoodsBrowser({
  foods,
  total: rackTotalProp,
  categories: categoryNames,
  capturedFoods = foods,
  originCounts,
  aiEnabled,
  hasKey,
}: {
  foods: Food[];
  /** Every food in the registry, not just the first page. */
  total?: number;
  /** Category names across the registry, for the filter control. */
  categories?: string[];
  /** All household captures, so the bulk-estimate action sees every gap. */
  capturedFoods?: Food[];
  /** Origin counts across the registry, computed from the database. */
  originCounts?: Partial<Record<FoodOrigin | "all", number>>;
  aiEnabled: boolean;
  hasKey: boolean;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [origin, setOrigin] = useState<"all" | FoodOrigin>("all");
  const [selectedFoods, setSelectedFoods] = useState<Map<string, Food>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const [limit, setLimit] = useState(FOOD_PAGE_SIZE);
  const [results, setResults] = useState<Food[]>(foods);
  const [matchTotal, setMatchTotal] = useState(rackTotalProp ?? foods.length);
  const [loading, setLoading] = useState(false);
  const noticeTimer = useRef<number | null>(null);
  const requestRef = useRef(0);
  const testing = runningTests;
  const rackTotal = rackTotalProp ?? foods.length;

  const selected = useMemo(() => new Set(selectedFoods.keys()), [selectedFoods]);

  const localResults = useMemo(
    () => filterFoods(foods, { query, category, origin }),
    [foods, query, category, origin],
  );

  // A new filter is a new list; start it at the first page again.
  useEffect(() => {
    setLimit(FOOD_PAGE_SIZE);
  }, [query, category, origin]);

  // Component tests render a small fixture; keep the local filter synchronous.
  // Production pages the database through `searchFoodsAction`.
  useEffect(() => {
    if (!testing) return;
    setResults(localResults);
    setMatchTotal(localResults.length);
  }, [testing, localResults]);

  useEffect(() => {
    if (testing) return;
    const sequence = ++requestRef.current;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const result = await searchFoodsAction({
          query,
          category,
          origin,
          limit: FOOD_PAGE_SIZE,
          offset: 0,
        });
        if (sequence !== requestRef.current) return;
        if (result.ok) {
          setResults(result.foods);
          setMatchTotal(result.total);
        } else {
          flashNotice(result.message);
        }
      } catch {
        if (sequence === requestRef.current) flashNotice("Could not search foods.");
      } finally {
        if (sequence === requestRef.current) setLoading(false);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [testing, query, category, origin]);

  const shown = useMemo(
    () => (testing ? results.slice(0, limit) : results),
    [testing, results, limit],
  );

  const categories = useMemo(() => {
    if (categoryNames && categoryNames.length > 0) {
      return ["All", ...categoryNames.filter((name) => name !== "All")];
    }
    const set = new Set(foods.map((f) => f.category));
    return ["All", ...Array.from(set).filter((c) => c !== "All").sort()];
  }, [categoryNames, foods]);

  async function showMore() {
    if (testing) {
      setLimit((current) => current + FOOD_PAGE_SIZE);
      return;
    }
    const sequence = ++requestRef.current;
    setLoading(true);
    try {
      const result = await searchFoodsAction({
        query,
        category,
        origin,
        limit: FOOD_PAGE_SIZE,
        offset: results.length,
      });
      if (sequence !== requestRef.current) return;
      if (result.ok) {
        setResults((current) => mergeFoodLists(current, result.foods));
        setMatchTotal(result.total);
      } else {
        flashNotice(result.message);
      }
    } catch {
      if (sequence === requestRef.current) flashNotice("Could not load more foods.");
    } finally {
      if (sequence === requestRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  function flashNotice(text: string) {
    setNotice(text);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600);
  }

  const pendingFoods = useMemo(
    () =>
      capturedFoods
        .map((food) => ({
          id: food.id,
          name: food.name,
          captured: !!food.source,
          missingCodes: NUTRIENT_CODES.filter((code) => food.nutrients[code]?.amount == null),
        }))
        .filter((food) => food.captured && food.missingCodes.length > 0),
    [capturedFoods],
  );

  const visibleIds = shown.map((food) => food.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const someVisibleSelected = visibleIds.some((id) => selected.has(id));
  const selectedCount = selected.size;

  function toggleAll() {
    setSelectedFoods((prev) => {
      const next = new Map(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const food of shown) next.set(food.id, food);
      }
      return next;
    });
  }

  function toggleOne(food: Food) {
    setSelectedFoods((prev) => {
      const next = new Map(prev);
      if (next.has(food.id)) next.delete(food.id);
      else next.set(food.id, food);
      return next;
    });
  }

  /** Copy the selected foods as a recipe fragment; paste it on the canvas. */
  function copySelected() {
    const chosen = [...selectedFoods.values()];
    if (chosen.length === 0) return;

    const nodes = chosen.map((food, index) => {
      // Carry each food's own default (portions, serving size, rules)
      // so the pasted canvas node opens with a sensible quantity.
      const chosenAmount = defaultAmountFor(food);
      const parsed = parseUnitKey(chosenAmount.unit);
      const converted = toGrams(food, {
        amount: chosenAmount.amount,
        unit: parsed.unit,
        portionLabel: parsed.portionLabel,
      });
      return {
        id: food.id,
        type: "food" as const,
        position: { x: (index % 4) * 240, y: Math.floor(index / 4) * 170 },
        data: {
          foodId: food.id,
          label: food.name,
          grams: converted.ok ? converted.grams : chosenAmount.amount,
          amount: chosenAmount.amount,
          unit: chosenAmount.unit,
        },
      };
    });
    const json = serializeFragment(nodes, [], new Set(chosen.map((food) => food.id)));
    if (!json) return;

    try {
      navigator.clipboard?.writeText(json).catch(() => {});
    } catch {
      /* clipboard unavailable in some contexts */
    }
    flashNotice(
      `Copied ${chosen.length} food${chosen.length === 1 ? "" : "s"} as JSON — open a recipe and use “Paste JSON…”.`,
    );
  }

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search foods as you type…"
          aria-label="Search foods"
          className="flex-1 min-w-[200px] rounded-md border border-line bg-bg px-3 py-2 text-sm"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filter by category"
          className="rounded-md border border-line bg-bg px-2 py-2 text-sm"
        >
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="mt-2 -mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div
          role="group"
          aria-label="Filter by origin"
          className="flex h-9 w-max items-center gap-0.5 rounded-lg bg-ink/[0.06] p-0.5 text-[11px] font-medium"
        >
          {FOOD_ORIGINS.map((option) => {
            const active = origin === option.value;
            const count =
              option.value === "all"
                ? rackTotal
                : (originCounts?.[option.value] ??
                  foods.filter((f) => foodOrigin(f) === option.value).length);
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setOrigin(option.value)}
                aria-pressed={active}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 transition ${
                  active ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                {option.label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-3 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-3">
        <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-ink/70">
          <input
            type="checkbox"
            checked={allVisibleSelected}
            ref={(el) => {
              if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected;
            }}
            onChange={toggleAll}
            aria-label={`Select all ${visibleIds.length} shown`}
          />
          Select all
        </label>
        <span aria-live="polite" className="min-w-[5.5rem] text-[11px] tabular text-ink/45">
          {selectedCount} selected
        </span>
        <BulkEstimateButton
          pendingFoods={pendingFoods}
          selectedIds={selected}
          aiEnabled={aiEnabled}
          hasKey={hasKey}
          onStatus={flashNotice}
        />
        <button
          type="button"
          onClick={() => setSelectedFoods(new Map())}
          disabled={selectedCount === 0}
          className="min-w-[2.25rem] text-[11px] font-medium text-muted transition hover:text-ink disabled:invisible"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={copySelected}
          disabled={selectedCount === 0}
          title={selectedCount === 0 ? "Select at least one food" : "Copy the selection as a recipe fragment (paste it on the canvas)"}
          className="ml-auto min-w-[9.5rem] rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          Copy selected{selectedCount > 0 ? ` (${selectedCount})` : ""}
        </button>
      </div>

      {matchTotal === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line bg-surface p-6 text-sm text-muted">
          {loading ? "Searching the rack…" : "No foods match. Try a different spelling or filter, or add a new food."}
        </p>
      ) : (
        <ul className="scroll-stable mt-4 grid max-h-[70vh] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {shown.map((food, index) => {
            const estimatedCount = Object.values(food.nutrients).filter(
              (value) => value?.status === "estimated",
            ).length;
            return (
            <Spotlight
              as="li"
              key={food.id}
              className="flex items-start gap-2.5 rounded-xl border border-line bg-surface p-3 text-sm shadow-card transition-[box-shadow,border-color] duration-200 ease-out hover:border-accent/35 hover:shadow-plate"
              index={index}
            >
              <input
                type="checkbox"
                className="mt-1"
                checked={selected.has(food.id)}
                onChange={() => toggleOne(food)}
                aria-label={`Select ${food.name}`}
              />
              <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                <div>
                  <p className="font-display text-[13px] font-semibold tracking-tight text-ink">{food.name}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    <ProvenanceChip provenance={foodProvenance(food.source ?? null, food.sourceKind ?? null)} />
                    {estimatedCount > 0 && (
                      <span
                        title={`${estimatedCount} value${estimatedCount === 1 ? "" : "s"} are AI estimates`}
                        className="rounded bg-warn-soft px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-warn-ink"
                      >
                        est. {estimatedCount}
                      </span>
                    )}
                    <span>
                      {food.category} · {food.kind} · {food.state}
                      {food.aliases?.length ? ` · ${food.aliases.slice(0, 3).join(", ")}` : ""}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Link href={`/foods/view?id=${encodeURIComponent(food.id)}`} className="text-xs text-muted underline underline-offset-2 hover:text-ink">
                    View
                  </Link>
                  {food.source ? (
                    <Link href={`/foods/edit?id=${encodeURIComponent(food.id)}`} className="text-xs text-muted underline underline-offset-2 hover:text-ink">
                      Edit
                    </Link>
                  ) : null}
                </div>
              </div>
            </Spotlight>
            );
          })}
        </ul>
      )}
      <div className="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted">
          {loading ? "Searching…" : `Showing ${shown.length} of ${matchTotal} matching`} ·{" "}
          {rackTotal} in the rack.
        </p>
        {shown.length < matchTotal && (
          <button
            type="button"
            onClick={showMore}
            disabled={loading}
            className="rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-muted transition hover:bg-ink/5 hover:text-ink disabled:opacity-50"
          >
            Show {Math.min(FOOD_PAGE_SIZE, matchTotal - shown.length)} more
          </button>
        )}
      </div>

      <AnimatePresence>
        {notice && (
          <motion.p
            role="status"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ ...SPRING.settle }}
            className="pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full border border-line bg-surface px-4 py-1.5 text-[11px] text-ink shadow-card"
          >
            {notice}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
