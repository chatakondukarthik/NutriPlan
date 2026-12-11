"use client";

import { useEffect, useRef, useState } from "react";
import { searchFoodsAction } from "@/app/actions";
import { runningTests } from "@/lib/runtime";
import type { Food } from "@/lib/nutrition/types";
import type { FoodSearchQuery } from "@/lib/nutrition/food-search";

/**
 * Keep a small food pool in sync with the local search action.
 *
 * Pages start with the rows they already need — curated staples, diary or
 * plan entries, recipe ingredients. As a picker's query or filters change,
 * this hook asks the database for a bounded page and merges it into that pool.
 * The component can keep filtering the pool synchronously, so existing
 * `searchFoods`/`filterFoods` call sites do not change.
 *
 * `foods` is a union, never a replacement: a food selected from one search
 * must survive the next query, and entry rows must remain resolvable.
 */
export function useFoodSearch(
  initialFoods: readonly Food[],
  options: FoodSearchQuery & { enabled?: boolean } = {},
): {
  foods: Food[];
  total: number | null;
  loading: boolean;
  error: string | null;
} {
  const {
    query = "",
    category = "All",
    origin = "all",
    state = "all",
    kind = "all",
    capturedOnly = false,
    limit = 40,
    enabled = true,
  } = options;

  const [foods, setFoods] = useState<Food[]>(() => [...initialFoods]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  // A data refresh can add a newly logged food while a search is open.
  useEffect(() => {
    setFoods((current) => mergeFoodLists(current, initialFoods));
  }, [initialFoods]);

  useEffect(() => {
    if (!enabled) return;

    // Component tests render with a small fixture list and no request
    // context. Keep them synchronous and deterministic; the action has its
    // own unit coverage.
    if (runningTests) return;

    const sequence = ++requestRef.current;
    let cancelled = false;

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const result = await searchFoodsAction({
          query,
          category,
          origin,
          state,
          kind,
          capturedOnly,
          limit,
        });
        if (cancelled || sequence !== requestRef.current) return;
        if (result.ok) {
          setFoods((current) => mergeFoodLists(current, result.foods));
          setTotal(result.total);
          setError(null);
        } else {
          setError(result.message);
        }
      } catch {
        if (!cancelled && sequence === requestRef.current) {
          setError("Could not search foods.");
        }
      } finally {
        if (!cancelled && sequence === requestRef.current) setLoading(false);
      }
    }, 140);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, query, category, origin, state, kind, capturedOnly, limit]);

  return { foods, total, loading, error };
}

function mergeFoods(current: Food[], incoming: readonly Food[]): Food[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((food) => [food.id, food]));
  let changed = false;
  for (const food of incoming) {
    if (byId.get(food.id) === food) continue;
    byId.set(food.id, food);
    changed = true;
  }
  return changed ? [...byId.values()] : current;
}

/** Merge two food lists by id, keeping the right-hand copy on a collision. */
export function mergeFoodLists(left: readonly Food[], right: readonly Food[]): Food[] {
  if (left.length === 0) return [...right];
  if (right.length === 0) return [...left];
  const byId = new Map(left.map((food) => [food.id, food]));
  for (const food of right) byId.set(food.id, food);
  return [...byId.values()];
}
