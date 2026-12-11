"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { PlanBoard } from "@/components/plan-board";
import { PlanSkeleton } from "@/components/page-skeletons";
import { listFoodsByIds } from "@/lib/db/foods";
import { SEED_FOODS } from "@/lib/data/foods";
import { today, listEntries } from "@/lib/db/entries";
import { getPlan, listPlanEntries } from "@/lib/db/plan";
import { getProfile } from "@/lib/db/profile";
import { getTargetRules } from "@/lib/db/settings";
import { listRecipeOptions } from "@/lib/db/recipes";
import { getActivePerson } from "@/lib/person-server";
import { weekStart } from "@/lib/plan";
import { isDefaultProfile } from "@/lib/profile";
import { targetsFor } from "@/lib/targets";
import { useDbData } from "@/lib/client-store";

export default function PlanPage() {
  return (
    <Suspense fallback={<PlanSkeleton />}>
      <PlanScreen />
    </Suspense>
  );
}

function PlanScreen() {
  const requested = useSearchParams().get("week") ?? undefined;

  const data = useDbData(() => {
    const person = getActivePerson();
    const week = weekStart(isDay(requested) ? requested : today());
    const plan = getPlan(person.id, week);
    const entries = plan ? listPlanEntries(person.id, plan.id) : [];
    const profile = getProfile(person.id);

    // The palette starts with what this week already uses, plus the curated
    // staples. Anything else is fetched by `searchFoodsAction` as the user
    // types.
    const foods = listFoodsByIds([
      ...entries.map((entry) => entry.foodId).filter((id): id is string => !!id),
      ...SEED_FOODS.map((food) => food.id),
    ]);

    return {
      personId: person.id,
      week,
      foods,
      recipes: listRecipeOptions(),
      entries,
      targets: targetsFor(profile, getTargetRules(person.id)),
      profileIsDefault: isDefaultProfile(profile),
      hasDiaryEntries: listEntries(person.id, today()).length > 0,
    };
  }, [requested]);

  return (
    <PlanBoard
      // The board holds the person's entries in client state; remount it on
      // a person switch so a draft can never belong to the wrong diary.
      key={data.personId}
      week={data.week}
      today={today()}
      foods={data.foods}
      recipes={data.recipes}
      entries={data.entries}
      targets={data.targets}
      profileIsDefault={data.profileIsDefault}
      hasDiaryEntries={data.hasDiaryEntries}
    />
  );
}

function isDay(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}
