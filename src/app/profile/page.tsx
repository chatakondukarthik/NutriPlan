"use client";

import { ProfileEditor } from "@/components/profile-editor";
import { getProfile } from "@/lib/db/profile";
import { getTargetRules } from "@/lib/db/settings";
import { getActivePerson } from "@/lib/person-server";
import { isDefaultProfile } from "@/lib/profile";
import { listFoodsByIds } from "@/lib/db/foods";
import { listEntries, today } from "@/lib/db/entries";
import { listRecipeOptions } from "@/lib/db/recipes";
import { addDays, weekdayShort } from "@/lib/plan";
import { dayRollup } from "@/lib/day";
import { WeekStrip } from "@/components/week-strip";
import { NUTRIENT_CODES, type Food } from "@/lib/nutrition/types";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { Rise } from "@/components/motion/reveal";
import { useDbData } from "@/lib/client-store";

export default function ProfilePage() {
  const data = useDbData(() => {
    const person = getActivePerson();
    const profile = getProfile(person.id);

    // The ledger's honest sparkline — real kcal, per day, from the diary.
    const todayStr = today();
    const ledgerDays = Array.from({ length: 7 }, (_, index) => addDays(todayStr, -(6 - index)));
    // Only foods that appear in the last week of entries, not the whole rack.
    const foods = listFoodsByIds(
      ledgerDays
        .flatMap((day) => listEntries(person.id, day))
        .map((entry) => entry.foodId)
        .filter((id): id is string => !!id),
    );
    const allRecipes = listRecipeOptions();
    const recipeByVersion = new Map(allRecipes.map((o) => [o.versionId, o]));
    const resolveFood = (id: string): Food =>
      foods.find((f) => f.id === id) ?? {
        id,
        name: "Deleted food",
        aliases: [],
        category: "Custom",
        kind: "provisional",
        state: "raw",
        portions: [],
        nutrients: Object.fromEntries(
          NUTRIENT_CODES.map((code) => [
            code,
            { amount: null, status: "unknown", source: "none" },
          ]),
        ) as Food["nutrients"],
      };
    const week = ledgerDays.map((day) => ({
      day,
      label: weekdayShort(day),
      kcal: dayRollup(listEntries(person.id, day), resolveFood, recipeByVersion).totals.ENERC_KCAL,
    }));

    return {
      person,
      profile,
      rules: getTargetRules(person.id),
      todayStr,
      week,
    };
  }, []);

  return (
    <PageShell className="legible-copy">
      <div className="mb-4">
        <PageHeader
          title="Profile"
          kicker={`For ${data.person.displayName}`}
          lead="Used to work out targets for this person. Nothing here is sent anywhere."
        />
      </div>

      {isDefaultProfile(data.profile) && (
        <Rise delay={0.03} className="mb-4">
          <p className="rounded-xl border border-warn-line bg-warn-soft px-3 py-2 text-[11px] text-warn-ink">
            These are the default numbers, not {data.person.displayName}&apos;s. Change them and
            save to make the diary and plan use these targets.
          </p>
        </Rise>
      )}

      <Rise delay={0.08}>
        <WeekStrip days={data.week} today={data.todayStr} />
      </Rise>

      <Rise delay={0.14}>
        <ProfileEditor
          // The editor keeps the person's numbers in client state; remount it
          // on a person switch so one person's draft can never save onto
          // another person's diary.
          key={data.person.id}
          personId={data.person.id}
          personName={data.person.displayName}
          profile={data.profile}
          rules={data.rules}
        />
      </Rise>

      <footer className="mt-5">
        <Rise delay={0.2}>
          <p className="text-[11px] leading-relaxed text-faint">
            Energy uses Mifflin–St Jeor by default, or Katch–McArdle when body fat is known, with
            an activity multiplier and a goal adjustment. Protein scales with body weight. Minerals
            and vitamins are ICMR–NIN 2020 reference allowances, banded by sex and age, and are
            seed values that have not been through a verified review. Targets are a starting point
            to adjust against what actually happens, not medical advice.
          </p>
        </Rise>
      </footer>
    </PageShell>
  );
}
