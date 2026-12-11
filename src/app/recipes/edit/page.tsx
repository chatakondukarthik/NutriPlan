"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { FlowEditor } from "@/components/flow-editor";
import { RecipeSkeleton } from "@/components/page-skeletons";
import { aiStatus } from "@/lib/ai/client";
import { listFoodCategories, listFoodsByIds } from "@/lib/db/foods";
import { SEED_FOODS } from "@/lib/data/foods";
import { countVersionReferences, getRecipe, getVersion } from "@/lib/db/recipes";
import { graphFromBlocks, factorRows } from "@/lib/nutrition/graph-server";
import { builderFromVersion } from "@/lib/recipe-draft";
import { hashString } from "@/lib/hash";
import { useDbData } from "@/lib/client-store";
import { PageShell } from "@/components/page-shell";

export default function EditRecipePage() {
  return (
    <Suspense fallback={<RecipeSkeleton />}>
      <EditRecipeScreen />
    </Suspense>
  );
}

function EditRecipeScreen() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const requestedVersion = params.get("version") ?? undefined;

  const data = useDbData(() => {
    const recipe = id ? getRecipe(id) : undefined;
    if (!recipe) return null;

    const versionId =
      requestedVersion && requestedVersion.length > 0
        ? requestedVersion
        : recipe.summary.currentVersionId;
    if (!versionId) return null;

    const version = getVersion(versionId);
    if (!version || version.recipeId !== id) return null;

    const references = countVersionReferences(version.id);
    // FlowEditor keeps the live canvas in client state. When a save changes
    // the snapshot under the same route (new version or replacement), a
    // router push alone does not remount it. Keying on the stored snapshot
    // makes the editor adopt the saved version instead of showing the
    // pre-save canvas.
    const editorKey = hashString(
      `${version.id}:${version.versionNo}:${JSON.stringify(version.snapshot)}`,
    ).slice(0, 16);

    const foods = listFoodsByIds([
      ...SEED_FOODS.map((food) => food.id),
      ...(version.blocks ?? []).flatMap((block) => block.inputs.map((input) => input.foodId)),
      ...foodIdsIn(version.snapshot),
    ]);
    const foodMap = new Map(foods.map((f) => [f.id, f]));
    const ai = aiStatus();
    const categories = listFoodCategories();

    const stored = version.snapshot as unknown as {
      graph?: { nodes: never; edges: never };
      layout?: never;
    };
    const storedGraph = stored?.graph ?? null;

    const graph =
      storedGraph ??
      (() => {
        const builder = builderFromVersion(version);
        return graphFromBlocks(builder.blocks, foodMap);
      })();

    return { recipe, version, editorKey, foods, categories, ai, graph, stored, references };
  }, [id, requestedVersion]);

  if (!data) {
    return (
      <PageShell>
        <div className="rounded-2xl border border-line bg-surface p-8 text-center">
          <h1 className="font-display text-lg font-semibold tracking-tight">Recipe not found</h1>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink/50">
            This recipe is not in the open database file. It may have been deleted, or the link may
            belong to a different file.
          </p>
          <Link
            href="/recipes"
            className="mt-4 inline-block rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink"
          >
            Back to recipes
          </Link>
        </div>
      </PageShell>
    );
  }

  const { recipe, version, editorKey, foods, categories, ai, graph, stored, references } = data;

  return (
    <>
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-5 pt-4 text-[11px] text-ink/40">
        <span>
          {version.id === recipe.summary.currentVersionId ? "Editing" : "Editing older version"}{" "}
          <span className="font-medium text-ink/55">{version.recipeName}</span> · v
          {version.versionNo}
          {version.label && <span className="text-ink/35"> · {version.label}</span>}
        </span>
        <span className="hidden sm:inline">Changes are saved as a new version by default</span>
      </div>
      <FlowEditor
        key={editorKey}
        foods={foods}
        categories={categories}
        factorRows={factorRows()}
        ai={ai}
        recipeId={id}
        initialGraph={graph as never}
        initialLayout={(stored as { layout?: Record<string, { x: number; y: number }> }).layout}
        initialName={version.recipeName}
        initialInstructions={version.instructions}
        initialServings={String(version.servings)}
        initialVersionLabel=""
        versionId={version.id}
        versionNo={version.versionNo}
        replacePinned={references}
        aiAction={{ enabled: ai.enabled }}
      />
    </>
  );
}

/**
 * Every `foodId` inside a stored snapshot.
 *
 * A saved graph is the authority on which foods the canvas needs, including
 * rows whose blocks were later edited. Walking it keeps the initial library
 * complete without loading the whole reference table.
 */
function foodIdsIn(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) foodIdsIn(item, ids);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key === "foodId" && typeof child === "string") ids.add(child);
      else foodIdsIn(child, ids);
    }
  }
  return ids;
}
