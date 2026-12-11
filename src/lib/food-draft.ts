import { storedAmountToLabel, type CapturedFoodInput, type CapturedPortionInput } from "@/lib/captured-food";
import type { Food } from "@/lib/nutrition/types";
import { NUTRIENT_CODES, type NutrientCode } from "@/lib/nutrition/types";

/**
 * The editable shape behind every food form.
 *
 * Values stay as strings until `prepareCapturedFood` validates them in the
 * save path; that keeps half-typed numbers from becoming `NaN` while the user
 * edits, and gives the standalone review dialog and `/foods/new` one shared
 * contract instead of two copies of the same state machine.
 */
export interface FoodDraft {
  name: string;
  aliases: string;
  category: string;
  kind: string;
  state: string;
  basis: string;
  servingSizeG: string;
  servingsPerPack: string;
  portions: { label: string; grams: string; source?: string }[];
  nutrients: Record<string, string>;
  estimated: Set<string>;
  /** Model reasons for estimated values, carried through review edits. */
  estimatedNotes: Record<string, string>;
  source: string;
  sourceCode: string;
  sourceKind: string;
  sourcePublished: string;
  imagePath: string;
}

export type ProposalOrigin = "ai" | "barcode" | "usda" | "manual";

const CATEGORIES = [
  "Dairy", "Grains", "Vegetables", "Fruits", "Legumes", "Oils", "Nuts",
  "Meat", "Seafood", "Spices", "Beverages", "Custom",
];

/** Exported so both the page editor and the embedded editor show the same list. */
export const FOOD_CATEGORIES = CATEGORIES;

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function numberText(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function nutrientStrings(input: CapturedFoodInput | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input?.nutrients) return out;
  for (const code of NUTRIENT_CODES) {
    const raw = input.nutrients[code];
    if (typeof raw === "number" && Number.isFinite(raw)) out[code] = String(raw);
  }
  return out;
}

function estimatedNotesFrom(
  notes: Partial<Record<NutrientCode, string>> | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!notes || typeof notes !== "object") return out;
  for (const [code, note] of Object.entries(notes)) {
    if (typeof note === "string" && note.trim()) out[code] = note.slice(0, 300);
  }
  return out;
}

function portionsFromInput(input: CapturedFoodInput | null | undefined): FoodDraft["portions"] {
  return (input?.portions ?? [])
    .filter((portion): portion is CapturedPortionInput => !!portion && typeof portion.label === "string")
    .map((portion) => ({
      label: portion.label,
      grams: numberText(portion.grams),
      ...(portion.source ? { source: portion.source } : {}),
    }));
}

export function foodDraftFromInput(input?: CapturedFoodInput | null): FoodDraft {
  return {
    name: stringValue(input?.name),
    aliases: (input?.aliases ?? []).filter((a): a is string => typeof a === "string").join(", "),
    category: stringValue(input?.category, "Custom"),
    kind: stringValue(input?.kind, "provisional"),
    state: stringValue(input?.state, "raw"),
    basis: stringValue(input?.basis, "per_100g"),
    servingSizeG: numberText(input?.servingSizeG),
    servingsPerPack: numberText(input?.servingsPerPack),
    portions: portionsFromInput(input),
    nutrients: nutrientStrings(input),
    estimated: new Set(
      (input?.estimated ?? []).filter((code): code is NutrientCode =>
        typeof code === "string" && (NUTRIENT_CODES as readonly string[]).includes(code),
      ),
    ),
    estimatedNotes: estimatedNotesFrom(input?.estimatedNotes),
    source: stringValue(input?.source, "manual"),
    sourceCode: stringValue(input?.sourceCode),
    sourceKind: stringValue(input?.sourceKind),
    sourcePublished: stringValue(input?.sourcePublished),
    imagePath: stringValue(input?.imagePath),
  };
}

/** Seed and captured foods share this shape; review editors can reuse either. */
export function foodDraftFromFood(food?: Food | null): FoodDraft {
  if (!food) return foodDraftFromInput();
  const { basis, scale } = storedAmountToLabel(food);
  return {
    name: food.name,
    aliases: (food.aliases ?? []).join(", "),
    category: food.category ?? "Custom",
    kind: food.kind ?? "provisional",
    state: food.state ?? "raw",
    basis,
    servingSizeG: numberText(food.servingSizeG),
    servingsPerPack: numberText(food.servingsPerPack),
    portions: (food.portions ?? []).map((portion) => ({
      label: portion.label,
      grams: numberText(portion.grams),
      ...(portion.source ? { source: portion.source } : {}),
    })),
    nutrients: (() => {
      const out: Record<string, string> = {};
      for (const code of NUTRIENT_CODES) {
        const amount = food.nutrients?.[code]?.amount;
        if (typeof amount === "number" && Number.isFinite(amount)) {
          out[code] = String(Number((amount * scale).toPrecision(10)));
        }
      }
      return out;
    })(),
    estimated: new Set(
      NUTRIENT_CODES.filter((code) => food.nutrients?.[code]?.status === "estimated"),
    ),
    estimatedNotes: estimatedNotesFrom(
      Object.fromEntries(
        NUTRIENT_CODES.flatMap((code) => {
          const note = food.nutrients?.[code]?.note;
          return food.nutrients?.[code]?.status === "estimated" && typeof note === "string"
            ? [[code, note] as [NutrientCode, string]]
            : [];
        }),
      ) as Partial<Record<NutrientCode, string>>,
    ),
    source: food.source ?? "manual",
    sourceCode: food.sourceCode ?? "",
    sourceKind: food.sourceKind ?? "",
    sourcePublished: food.sourcePublished ?? "",
    imagePath: food.imagePath ?? "",
  };
}

export function foodDraftToInput(draft: FoodDraft): CapturedFoodInput {
  const nutrients: Partial<Record<NutrientCode, number | null>> = {};
  for (const code of NUTRIENT_CODES) {
    const raw = draft.nutrients[code];
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) nutrients[code] = value;
  }
  return {
    name: draft.name,
    aliases: draft.aliases.split(",").map((a) => a.trim()).filter(Boolean),
    category: draft.category,
    kind: draft.kind as CapturedFoodInput["kind"],
    state: draft.state as CapturedFoodInput["state"],
    basis: draft.basis as CapturedFoodInput["basis"],
    servingSizeG: draft.servingSizeG ? Number(draft.servingSizeG) : undefined,
    servingsPerPack: draft.servingsPerPack ? Number(draft.servingsPerPack) : undefined,
    source: draft.source || "manual",
    ...(draft.sourceCode ? { sourceCode: draft.sourceCode } : {}),
    ...(draft.sourceKind ? { sourceKind: draft.sourceKind } : {}),
    ...(draft.sourcePublished ? { sourcePublished: draft.sourcePublished } : {}),
    ...(draft.imagePath ? { imagePath: draft.imagePath } : {}),
    nutrients,
    estimated: [...draft.estimated].filter((code): code is NutrientCode =>
      (NUTRIENT_CODES as readonly string[]).includes(code),
    ),
    ...(() => {
      const notes = estimatedNotesFrom(draft.estimatedNotes);
      return Object.keys(notes).length > 0 ? { estimatedNotes: notes } : {};
    })(),
    portions: draft.portions
      .filter((p) => p.label.trim() && p.grams.trim())
      .map((p) => ({
        label: p.label.trim(),
        grams: Number(p.grams),
        ...(p.source ? { source: p.source } : {}),
      })),
  };
}

/**
 * Apply a model proposal to the current draft. `origin` decides the provenance
 * label: an AI extraction never inherits "manual" just because its schema has
 * no source field, and a USDA/OFF row keeps its code, kind and publish date.
 */
export function applyFoodProposal(
  current: FoodDraft,
  proposal: unknown,
  origin: ProposalOrigin,
): FoodDraft {
  if (!proposal || typeof proposal !== "object") return current;
  const p = proposal as Record<string, unknown>;
  const next: FoodDraft = { ...current, estimated: new Set(current.estimated) };
  // Notes describe the numbers in this proposal, not the previous one.
  next.estimatedNotes = estimatedNotesFrom(p.estimatedNotes as Partial<Record<NutrientCode, string>>);

  if (typeof p.name === "string" && p.name.trim()) next.name = p.name;
  if (Array.isArray(p.aliases)) {
    next.aliases = p.aliases.filter((a): a is string => typeof a === "string").join(", ");
  }
  if (typeof p.category === "string" && p.category.trim()) next.category = p.category;
  if (typeof p.kind === "string") next.kind = p.kind;
  if (typeof p.state === "string") next.state = p.state;
  if (typeof p.basis === "string") next.basis = p.basis;
  if (p.servingSizeG != null) next.servingSizeG = numberText(p.servingSizeG);
  if (p.servingsPerPack != null) next.servingsPerPack = numberText(p.servingsPerPack);
  if (Array.isArray(p.portions)) {
    next.portions = p.portions
      .filter((portion): portion is Record<string, unknown> => !!portion && typeof portion === "object")
      .map((portion) => ({
        label: stringValue(portion.label),
        grams: numberText(portion.grams),
        ...(typeof portion.source === "string" ? { source: portion.source } : {}),
      }));
  }

  // Nutrients are replaced as a set, never merged: a second proposal must not
  // leave stale numbers from the first record behind.
  const nutrients = nutrientStrings(p as unknown as CapturedFoodInput);
  next.nutrients = nutrients;
  const estimated = Array.isArray(p.estimated)
    ? p.estimated.filter((code): code is string => typeof code === "string")
    : [];
  if (origin === "ai" && Object.keys(nutrients).length > 0) {
    // A model may mark only some of its numbers as estimates; the rest are
    // still model-authored. Never promote an unlisted value to a measured fact.
    next.estimated = new Set([...estimated, ...Object.keys(nutrients)]);
  } else {
    next.estimated = new Set(estimated);
  }

  if (origin === "ai") {
    next.source = "ai-generated";
    next.sourceCode = "";
    next.sourceKind = "";
    next.sourcePublished = "";
  } else if (origin === "barcode") {
    next.source = typeof p.source === "string" && p.source.trim() ? p.source : "off";
    next.sourceCode = stringValue(p.sourceCode);
    next.sourceKind = stringValue(p.sourceKind);
    next.sourcePublished = stringValue(p.sourcePublished);
  } else if (origin === "usda") {
    next.source = "usda";
    next.sourceCode = stringValue(p.sourceCode);
    next.sourceKind = stringValue(p.sourceKind);
    next.sourcePublished = stringValue(p.sourcePublished);
  } else {
    next.source = typeof p.source === "string" && p.source.trim() ? p.source : current.source;
  }

  return next;
}
