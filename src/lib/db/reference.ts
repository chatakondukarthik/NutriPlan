import starter from "@/lib/data/starter-foods.json";
import { SEED_FOODS } from "@/lib/data/foods";
import { makeProfile } from "@/lib/nutrition/engine";
import type { Food, NutrientCode } from "@/lib/nutrition/types";

/**
 * The bundled food starter pack.
 *
 * This used to be a separate `reference.sqlite` built from an 8,209-row USDA
 * snapshot. A file-first app keeps the whole database in memory and exports
 * it as one file, so that shape was wrong: it made every save and every new
 * database unnecessarily large. The pack now contains 166 common USDA rows
 * plus the curated household staples, and it is a plain module that works in
 * the browser without a second SQLite file.
 *
 * The rows are a pinned extract of USDA FoodData Central (Foundation and SR
 * Legacy, public domain). Their IDs are stable (`usda-<fdcId>`), so a food
 * referenced by an older diary still resolves as long as it is in the pack.
 */

export interface ReferenceSource {
  name: string;
  release?: string;
  url?: string;
  sha256?: string;
  note?: string;
}

interface StarterRow {
  fdcId: number;
  name: string;
  category: string;
  dataType: "Foundation" | "SR Legacy";
  published: string;
  nutrients: Partial<Record<NutrientCode, number>>;
  portions: [label: string, grams: number][];
}

interface StarterPack {
  id: string;
  version: string;
  attribution: string;
  sources: ReferenceSource[];
  foods: StarterRow[];
}

const PACK = starter as StarterPack;

const SOURCE_LABELS: Record<StarterRow["dataType"], string> = {
  Foundation: "USDA FDC Foundation",
  "SR Legacy": "USDA FDC SR Legacy",
};

const SOURCE_KINDS: Record<StarterRow["dataType"], string> = {
  Foundation: "foundation",
  "SR Legacy": "sr_legacy",
};

const COOKED_NAME =
  /\b(cooked|boiled|roasted|baked|grilled|fried|toasted|steamed|braised|stewed|simmered|microwaved|reheated)\b/i;

function snapshotFood(row: StarterRow): Food {
  return {
    id: `usda-${row.fdcId}`,
    name: row.name,
    aliases: [],
    category: row.category,
    kind: "raw",
    state: COOKED_NAME.test(row.name) ? "cooked" : "raw",
    portions: row.portions.map(([label, grams]) => ({
      label,
      grams,
      source: "USDA household measure",
    })),
    nutrients: makeProfile(row.nutrients, SOURCE_LABELS[row.dataType], String(row.fdcId)),
    sourceCode: String(row.fdcId),
    sourceKind: SOURCE_KINDS[row.dataType],
    sourcePublished: row.published,
    basis: "per_100g",
  };
}

/**
 * The curated staples keep their historical ids so preset recipes and older
 * diary rows keep resolving. They are tagged `curated` so the UI never
 * presents hand-entered values as USDA measurements.
 */
function curatedFoods(): Food[] {
  return SEED_FOODS.map((food) => ({ ...food, sourceKind: "curated" }));
}

const FOODS: Food[] = [...curatedFoods(), ...PACK.foods.map(snapshotFood)];
const BY_ID = new Map(FOODS.map((food) => [food.id, food]));

const CATEGORIES = [...new Set(FOODS.map((food) => food.category))].sort((a, b) =>
  a.localeCompare(b, "en"),
);

export const STARTER_PACK_SIZE = PACK.foods.length;

/** Every built-in food, in starter-pack order. Immutable for the session. */
export function listReferenceFoods(): Food[] {
  return FOODS;
}

export function listReferenceCategories(): string[] {
  return CATEGORIES;
}

export function countReferenceFoods(): number {
  return FOODS.length;
}

export function getReferenceFood(id: string): Food | undefined {
  return BY_ID.get(id);
}

/** Dataset identity and attribution, for diagnostics and the About screen. */
export function referenceDatasetInfo(): {
  id: string;
  version: string;
  attribution: string;
  sources: ReferenceSource[];
  foods: number;
  path: string;
} {
  return {
    id: `${PACK.id}+curated-staples`,
    version: PACK.version,
    attribution: `${PACK.attribution} Also includes ${SEED_FOODS.length} hand-entered household staples whose values have not been verified against a published table.`,
    sources: [
      ...PACK.sources,
      {
        name: "Curated household staples",
        release: "hand-entered",
        note: "Unverified values kept for Indian staples until an INDB/IFCT import replaces them.",
      },
    ],
    foods: FOODS.length,
    path: "bundled",
  };
}
