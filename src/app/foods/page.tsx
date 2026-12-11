"use client";

import Link from "next/link";
import { listFoodCategories, listFoods, listCapturedFoods } from "@/lib/db/foods";
import { FOOD_PAGE_SIZE, FoodsBrowser } from "@/components/foods-browser";
import { foodOrigin } from "@/lib/provenance";
import { aiStatus } from "@/lib/ai/client";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { Rise } from "@/components/motion/reveal";
import { useDbData } from "@/lib/client-store";

export default function FoodsPage() {
  const data = useDbData(() => {
    const all = listFoods();
    const captured = listCapturedFoods();
    // The rack opens on the same first page `searchFoodsAction` returns, so a
    // filter change never swaps a curated-first list for a different order.
    const initial = all.slice(0, FOOD_PAGE_SIZE);

    const originCounts: Record<string, number> = { all: all.length };
    for (const food of all) {
      const origin = foodOrigin(food);
      originCounts[origin] = (originCounts[origin] ?? 0) + 1;
    }

    return {
      all,
      captured,
      initial,
      originCounts,
      categories: listFoodCategories(),
      ai: aiStatus(),
    };
  }, []);

  return (
    <PageShell>
      <div className="mb-4">
        <PageHeader
          title="Spice Rack"
          kicker={`${data.captured.length} of your own · ${data.all.length - data.captured.length} stocked`}
          lead="Every ingredient the house cooks with — USDA-seeded, your own captures on top."
        >
          <Link href="/foods/import" className="rounded-md border border-line px-3 py-1.5 text-xs font-medium hover:bg-ink/5">
            Import CSV
          </Link>
          <Link href="/foods/new" className="btn-sheen rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink transition hover:bg-accent-strong active:scale-[0.97]">
            New food
          </Link>
        </PageHeader>
      </div>
      <Rise delay={0.08}>
        <FoodsBrowser
          foods={data.initial}
          total={data.all.length}
          categories={data.categories}
          capturedFoods={data.captured}
          originCounts={data.originCounts}
          aiEnabled={data.ai.enabled}
          hasKey={data.ai.hasKey}
        />
      </Rise>
    </PageShell>
  );
}
