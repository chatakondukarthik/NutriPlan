"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { FlowEditor } from "@/components/flow-editor";
import { RecipeBuilder } from "@/components/recipe-builder";
import { PageShell } from "@/components/page-shell";
import { RecipeSkeleton } from "@/components/page-skeletons";
import { aiStatus } from "@/lib/ai/client";
import { listFoodCategories, listFoodsByIds } from "@/lib/db/foods";
import { SEED_FOODS } from "@/lib/data/foods";
import { graphFromBlocks, factorRows } from "@/lib/nutrition/graph-server";
import { getPreset } from "@/lib/data/preset-recipes";
import { builderFromDraft, emptyBuilder } from "@/lib/recipe-draft";
import { useDbData } from "@/lib/client-store";

export default function NewRecipePage() {
  return (
    <Suspense fallback={<RecipeSkeleton />}>
      <NewRecipeScreen />
    </Suspense>
  );
}

function NewRecipeScreen() {
  const params = useSearchParams();
  const presetId = params.get("preset") ?? undefined;
  // `?mode=simple` opts into the guided 5-step editor. It is offered for new
  // recipes only: converting a saved v2 graph back into a linear draft would
  // drop branches and retention factors, so the edit route always uses the
  // flow editor (D-055).
  const guided = params.get("mode") === "simple";

  const data = useDbData(() => {
    const preset = getPreset(presetId);
    const builder = preset ? builderFromDraft(preset.draft) : emptyBuilder();
    // The editor starts with the preset's own ingredients plus the curated
    // staples. The palette searches the reference table on demand.
    const foods = listFoodsByIds([
      ...SEED_FOODS.map((food) => food.id),
      ...builder.blocks.flatMap((block) => block.inputs.map((input) => input.foodId)),
    ]);
    const foodMap = new Map(foods.map((f) => [f.id, f]));
    return {
      preset,
      builder,
      foods,
      categories: listFoodCategories(),
      initialGraph: preset ? graphFromBlocks(builder.blocks, foodMap) : null,
      factors: factorRows(),
      ai: aiStatus(),
    };
  }, [presetId]);

  const presetPart = presetId ? `preset=${encodeURIComponent(presetId)}` : "";
  const flowHref = `/recipes/new${presetPart ? `?${presetPart}` : ""}`;
  const guidedHref = `/recipes/new?mode=simple${presetPart ? `&${presetPart}` : ""}`;

  const presetNotice = data.preset ? (
    <p className="rounded-xl border border-accent/20 bg-accent/5 px-3 py-2 text-[11px] text-accent">
      Starting from <span className="font-semibold">{data.preset.name}</span>. Change anything —
      saving creates your own recipe.
    </p>
  ) : null;

  if (guided) {
    return (
      <PageShell measure="reading">
        {presetNotice && <div className="mb-4">{presetNotice}</div>}
        <RecipeBuilder
          foods={data.foods}
          initial={data.builder}
          recipeId={null}
          switchHref={flowHref}
        />
      </PageShell>
    );
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl space-y-2 px-5 pt-5">
        {presetNotice}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink/45">
          <span>Prefer a step-by-step form?</span>
          <Link href={guidedHref} className="underline underline-offset-2 hover:text-accent">
            Use guided steps
          </Link>
        </p>
      </div>
      <FlowEditor
        foods={data.foods}
        categories={data.categories}
        factorRows={data.factors}
        ai={data.ai}
        recipeId={null}
        initialGraph={data.initialGraph}
        initialName={data.preset?.name ?? ""}
        aiAction={{ enabled: data.ai.enabled }}
      />
    </>
  );
}
