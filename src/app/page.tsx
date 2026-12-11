"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Diary } from "@/components/diary";
import { DiarySkeleton } from "@/components/page-skeletons";
import { listFoodCategories, listFoodsByIds } from "@/lib/db/foods";
import { SEED_FOODS } from "@/lib/data/foods";
import { listEntries, today } from "@/lib/db/entries";
import { getProfile } from "@/lib/db/profile";
import { getTargetRules } from "@/lib/db/settings";
import { isDefaultProfile } from "@/lib/profile";
import { targetsFor } from "@/lib/targets";
import { getPlan, listPlanEntries } from "@/lib/db/plan";
import { listRecipeOptions } from "@/lib/db/recipes";
import { getActivePerson } from "@/lib/person-server";
import { weekStart, SLOTS, SLOT_LABELS, entryRollup, entriesForDay, versionName } from "@/lib/plan";
import { useDbData } from "@/lib/client-store";

export default function HomePage() {
  return (
    <Suspense fallback={<DiarySkeleton />}>
      <DiaryScreen />
    </Suspense>
  );
}

function DiaryScreen() {
  const requested = useSearchParams().get("day") ?? undefined;

  const data = useDbData(() => {
    const person = getActivePerson();
    const day = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : today();
    const entries = listEntries(person.id, day);
    const profile = getProfile(person.id);
    const targets = targetsFor(profile, getTargetRules(person.id));

    // Planned for this day, so the Diary reflects the plan live.
    const plan = getPlan(person.id, weekStart(day));
    const allRecipes = listRecipeOptions();
    const recipeByVersion = new Map(allRecipes.map((o) => [o.versionId, o]));
    const plannedRaw = plan ? entriesForDay(listPlanEntries(person.id, plan.id), day) : [];

    // The picker starts with what this day already shows, plus the curated
    // staples. Everything else is searched on demand.
    const foods = listFoodsByIds([
      ...entries.map((entry) => entry.foodId).filter((id): id is string => !!id),
      ...plannedRaw.map((entry) => entry.foodId).filter((id): id is string => !!id),
      ...SEED_FOODS.map((food) => food.id),
    ]);
    const foodById = new Map(foods.map((f) => [f.id, f]));
    const planned = plannedRaw.map((entry) => {
      const kcal = entryRollup(entry, foodById, recipeByVersion)?.totals.ENERC_KCAL ?? null;
      let name = "Unknown";
      if (entry.foodId) name = foodById.get(entry.foodId)?.name ?? entry.foodId;
      else if (entry.recipeVersionId) {
        const recipe = recipeByVersion.get(entry.recipeVersionId);
        name = recipe ? versionName(recipe) : "Unavailable pinned recipe";
      }
      const slot = SLOTS.find((s) => s === entry.slot);
      return {
        id: entry.id,
        slot: slot ? SLOT_LABELS[slot] : entry.slot,
        name,
        qty: entry.foodId
          ? `${Math.round(entry.grams ?? 0)} g`
          : `${entry.servings} serving${entry.servings === 1 ? "" : "s"}`,
        kcal,
      };
    });

    return {
      day,
      entries,
      targets,
      planned,
      foods,
      categories: listFoodCategories(),
      recipes: allRecipes,
      profileIsDefault: isDefaultProfile(profile),
    };
  }, [requested]);

  return (
    <Diary
      foods={data.foods}
      categories={data.categories}
      recipes={data.recipes}
      entries={data.entries}
      targets={data.targets}
      day={data.day}
      planned={data.planned}
      profileIsDefault={data.profileIsDefault}
    />
  );
}
