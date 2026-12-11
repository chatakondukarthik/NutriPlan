"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { getCapturedFood } from "@/lib/db/foods";
import { getFoodDefaultPin } from "@/lib/db/defaults";
import { FoodEditor } from "@/components/food-editor";
import { getActivePerson } from "@/lib/person-server";
import { aiStatus } from "@/lib/ai/client";
import { PageShell } from "@/components/page-shell";
import { useDbData } from "@/lib/client-store";

export default function EditFoodPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-ink/45">Loading food…</p>}>
      <EditFoodScreen />
    </Suspense>
  );
}

function EditFoodScreen() {
  const id = useSearchParams().get("id") ?? "";

  const data = useDbData(() => {
    const person = getActivePerson();
    const food = id ? getCapturedFood(id) : undefined;
    if (!food) return null;
    const ai = aiStatus();
    return {
      food,
      ai: { enabled: ai.enabled, hasKey: ai.hasKey },
      defaultPin: getFoodDefaultPin(person.id, id),
    };
  }, [id]);

  if (!data) {
    return (
      <PageShell>
        <div className="rounded-2xl border border-line bg-surface p-8 text-center">
          <h1 className="font-display text-lg font-semibold tracking-tight">Food not found</h1>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink/50">
            Only foods you captured yourself can be edited. This one is not in the open database
            file.
          </p>
          <Link
            href="/foods"
            className="mt-4 inline-block rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink"
          >
            Back to foods
          </Link>
        </div>
      </PageShell>
    );
  }

  return <FoodEditor initial={data.food} mode="edit" ai={data.ai} defaultPin={data.defaultPin} />;
}
