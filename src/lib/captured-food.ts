import { NUTRIENT_CODES, type Food, type NutrientCode, type NutrientStatus } from "@/lib/nutrition/types";
import { MAX_GRAMS } from "@/lib/nutrition/units";

/**
 * Captured-food validation and normalisation.
 *
 * Separate from the database for the same reason `recipe-validate.ts` is:
 * the rules are the risky part, and they should be testable without a file.
 * Nothing here writes.
 */

export const CAPTURED_KINDS = ["provisional", "branded", "composite", "raw"] as const;
export type CapturedKind = (typeof CAPTURED_KINDS)[number];

export const CAPTURED_STATES = ["raw", "cooked"] as const;
export type CapturedState = (typeof CAPTURED_STATES)[number];

export const CAPTURED_BASES = ["per_100g", "per_serving", "per_pack"] as const;
export type CapturedBasis = (typeof CAPTURED_BASES)[number];

export interface CapturedPortionInput {
  label: string;
  grams: number;
  source?: string;
}

export interface CapturedFoodInput {
  name: string;
  aliases?: string[];
  category?: string;
  kind?: CapturedKind;
  state?: CapturedState;
  densityGPerMl?: number;
  basis?: CapturedBasis;
  servingSizeG?: number;
  servingsPerPack?: number;
  source?: string;
  sourceCode?: string;
  sourceKind?: string | null;
  sourcePublished?: string | null;
  imagePath?: string;
  confidence?: number;
  /**
   * Values as printed on the label, in the unit chosen by `basis`. They are
   * converted to per 100 g during preparation. Omitted/null means unknown.
   */
  nutrients?: Partial<Record<NutrientCode, number | null>>;
  /** Which of the supplied nutrient values are estimates rather than facts. */
  estimated?: NutrientCode[];
  /** Model reasons/confidence for those estimates; never a source of numbers. */
  estimatedNotes?: Partial<Record<NutrientCode, string>>;
  portions?: CapturedPortionInput[];
}

export interface PreparedPortion {
  label: string;
  grams: number;
  source: string | null;
}

export interface PreparedNutrient {
  nutrient: NutrientCode;
  amount: number | null;
  status: NutrientStatus;
  /** Provenance marker, e.g. "ai:google:gemini-2.5-flash". Null for user/editor input. */
  method?: string | null;
  /** Short human-readable reason attached to an AI-estimated value. */
  note?: string | null;
}

export interface PreparedCapturedFood {
  name: string;
  aliases: string[];
  category: string;
  kind: CapturedKind;
  state: CapturedState;
  densityGPerMl: number | null;
  basis: CapturedBasis | null;
  servingSizeG: number | null;
  servingsPerPack: number | null;
  source: string;
  sourceCode: string | null;
  sourceKind: string | null;
  sourcePublished: string | null;
  imagePath: string | null;
  confidence: number | null;
  /** Only captured foods carry the who/when of capture. */
  createdBy?: string | null;
  createdAt?: string | null;
  nutrients: PreparedNutrient[];
  portions: PreparedPortion[];
}

export type PrepareCapturedResult =
  | { ok: true; food: PreparedCapturedFood }
  | { ok: false; message: string };

/** Energy cannot exceed pure fat: 9 kcal/g × 100 g. */
const MAX_ENERGY_PER_100G = 900;
/** Nothing in a nutrition panel exceeds a kilogram per 100 g. */
const MAX_PER_100G = 1_000_000;

function optionalPositive(
  value: number | undefined,
  label: string,
  max = Number.POSITIVE_INFINITY,
): string | null {
  if (value == null) return null;
  if (!Number.isFinite(value) || value <= 0) return `${label} must be a positive number.`;
  if (value > max) return `${label} is too large — check the value.`;
  return null;
}

/** Bounds `image_path`: it is stored verbatim and later rendered. */
const MAX_IMAGE_PATH = 500;

const SOURCE_KINDS = new Set([
  "sr_legacy",
  "foundation",
  "fndds",
  "branded",
  "indb",
  "off",
  "llm",
  "manual",
]);

/** Keep only the provenance kinds the app knows how to name; drop the rest. */
function normalizeSourceKind(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const kind = value.trim().toLowerCase();
  return SOURCE_KINDS.has(kind) ? kind : null;
}

/** A date-ish label for the row the value came from. Free text, bounded. */
function normalizePublished(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const published = value.trim();
  return published ? published.slice(0, 40) : null;
}

/**
 * Only a bounded `https:` URL may reach `image_path`. It ends up in an
 * `<img src>`, so a `javascript:`/`data:` URL (XSS) or a megabyte-long
 * string is dropped to null rather than trimmed, following how the other
 * optional fields fall back to null.
 */
function safeImagePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_PATH) return null;
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : null;
  } catch {
    return null; // not a URL at all
  }
}

export function prepareCapturedFood(input: CapturedFoodInput): PrepareCapturedResult {
  // The input crosses the action boundary as untyped JSON, so a field
  // may be any JSON value despite the TypeScript type. Guard the shapes that
  // would otherwise throw (`"x".trim`, `.map`) and surface a typed failure.
  if (!input || typeof input !== "object") {
    return { ok: false, message: "That food is not valid." };
  }
  if (typeof input.name !== "string") {
    return { ok: false, message: "Give the food a name." };
  }
  if (input.aliases != null && !Array.isArray(input.aliases)) {
    return { ok: false, message: "Those alternate names are not valid." };
  }
  if (input.portions != null && !Array.isArray(input.portions)) {
    return { ok: false, message: "Those portions are not valid." };
  }
  if (input.estimated != null && !Array.isArray(input.estimated)) {
    return { ok: false, message: "Those estimated nutrients are not valid." };
  }

  const name = input.name.trim();
  if (!name) return { ok: false, message: "Give the food a name." };
  if (name.length > 80) return { ok: false, message: "That name is too long." };

  // Slice before mapping so a huge array is not materialised first.
  const aliases = [
    ...new Set(
      (input.aliases ?? [])
        .slice(0, 12)
        .map((alias) => String(alias).trim())
        .filter(Boolean),
    ),
  ].slice(0, 12);
  if (aliases.some((alias) => alias.length > 60)) {
    return { ok: false, message: "One of the alternate names is too long." };
  }

  const kind = input.kind ?? "provisional";
  if (!CAPTURED_KINDS.includes(kind)) {
    return { ok: false, message: "That food type is not supported." };
  }

  const state = input.state ?? "raw";
  if (!CAPTURED_STATES.includes(state)) {
    return { ok: false, message: "That preparation state is not supported." };
  }

  const basis = input.basis ?? null;
  if (basis && !CAPTURED_BASES.includes(basis)) {
    return { ok: false, message: "That nutrition basis is not supported." };
  }

  for (const [value, label, max] of [
    [input.densityGPerMl, "Density", 3],
    [input.servingSizeG, "Serving size", MAX_GRAMS],
    [input.servingsPerPack, "Servings per pack", 1000],
  ] as const) {
    const problem = optionalPositive(value, label, max);
    if (problem) return { ok: false, message: problem };
  }

  // The nutrition engine reads every stored profile as per 100 g. Convert at
  // this boundary so a value typed from a serving/pack label cannot silently
  // become a per-100 g number downstream. The original basis is kept for
  // disclosure, never used as the stored amount's unit.
  let basisScale = 1;
  if (basis === "per_serving") {
    if (input.servingSizeG == null) {
      return { ok: false, message: "Add a serving size before saving per-serving values." };
    }
    basisScale = 100 / input.servingSizeG;
  } else if (basis === "per_pack") {
    if (input.servingSizeG == null || input.servingsPerPack == null) {
      return {
        ok: false,
        message: "Add a serving size and servings per pack before saving pack values.",
      };
    }
    basisScale = 100 / (input.servingSizeG * input.servingsPerPack);
  }

  if (input.confidence != null) {
    if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) {
      return { ok: false, message: "Confidence must be between 0 and 1." };
    }
  }

  if ((input.portions?.length ?? 0) > 20) {
    return { ok: false, message: "That is a lot of portions. Keep the useful ones." };
  }
  const portions = (input.portions ?? []).map((portion) => {
    // Bounded like every other stored string: these are free-text fields
    // and an unbounded paste would bloat the portion rows.
    const label = String(portion?.label ?? "").trim().slice(0, 80);
    const source = String(portion?.source ?? "").trim().slice(0, 64) || null;
    return { label, grams: Number(portion?.grams), source };
  });

  if (portions.length > 20) {
    return { ok: false, message: "That is a lot of portions. Keep the useful ones." };
  }
  for (const portion of portions) {
    if (!portion.label) return { ok: false, message: "Every portion needs a name." };
    if (!Number.isFinite(portion.grams) || portion.grams <= 0) {
      return { ok: false, message: `The portion "${portion.label}" needs a weight.` };
    }
    if (portion.grams > MAX_GRAMS) {
      return { ok: false, message: `The portion "${portion.label}" is too large.` };
    }
  }

  if ((input.estimated?.length ?? 0) > 100) {
    return { ok: false, message: "Those estimated nutrients are not valid." };
  }
  const estimated = new Set(input.estimated ?? []);
  for (const code of estimated) {
    if (!NUTRIENT_CODES.includes(code)) {
      return { ok: false, message: "One of the estimated nutrients is not tracked." };
    }
  }
  if (input.estimatedNotes != null &&
      (typeof input.estimatedNotes !== "object" || Array.isArray(input.estimatedNotes))) {
    return { ok: false, message: "Those estimate notes are not valid." };
  }
  const estimatedNotes = new Map<NutrientCode, string>();
  for (const [code, raw] of Object.entries(input.estimatedNotes ?? {})) {
    if (!NUTRIENT_CODES.includes(code as NutrientCode) || !estimated.has(code as NutrientCode)) {
      return { ok: false, message: "Estimate notes must belong to an estimated nutrient." };
    }
    if (typeof raw !== "string" && raw != null) {
      return { ok: false, message: "Those estimate notes are not valid." };
    }
    const note = String(raw ?? "").trim().slice(0, 300);
    if (note) estimatedNotes.set(code as NutrientCode, note);
  }

  const nutrients: PreparedNutrient[] = [];
  for (const code of NUTRIENT_CODES) {
    const raw = input.nutrients?.[code];
    if (raw == null) {
      nutrients.push({ nutrient: code, amount: null, status: "unknown" });
      continue;
    }
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, message: "Nutrient amounts must be zero or more." };
    }
    const amount = raw * basisScale;
    if (!Number.isFinite(amount) || amount > MAX_PER_100G) {
      return { ok: false, message: "One of the nutrient amounts is too large." };
    }
    if (code === "ENERC_KCAL" && amount > MAX_ENERGY_PER_100G) {
      return {
        ok: false,
        message: "Energy cannot exceed 900 kcal per 100 g — check the units.",
      };
    }
    nutrients.push({
      nutrient: code,
      amount,
      status: estimated.has(code) ? "estimated" : "known",
      ...(estimated.has(code) && estimatedNotes.has(code) ? { note: estimatedNotes.get(code) } : {}),
    });
  }

  return {
    ok: true,
    food: {
      name,
      aliases,
      // The three free-text fields below carry third-party payloads
      // (USDA/OFF) and pasted text alike, so each is bounded to keep the
      // stored row and the CSV/JSON exports a sane size.
      category:
        (typeof input.category === "string" && input.category.trim()
          ? input.category.trim()
          : "Custom"
        ).slice(0, 80),
      kind,
      state,
      densityGPerMl: input.densityGPerMl ?? null,
      basis,
      servingSizeG: input.servingSizeG ?? null,
      servingsPerPack: input.servingsPerPack ?? null,
      source:
        (typeof input.source === "string" && input.source.trim()
          ? input.source.trim()
          : "manual"
        ).slice(0, 200),
      sourceCode:
        typeof input.sourceCode === "string" ? input.sourceCode.trim().slice(0, 64) || null : null,
      sourceKind: normalizeSourceKind(input.sourceKind),
      sourcePublished: normalizePublished(input.sourcePublished),
      imagePath: safeImagePath(input.imagePath),
      confidence: input.confidence ?? null,
      nutrients,
      portions,
    },
  };
}

/** Build the full `Food` shape, with every untracked nutrient explicitly unknown. */
export function capturedFoodToFood(
  row: PreparedCapturedFood & { id: string },
): Food {
  const nutrients = {} as Food["nutrients"];
  for (const code of NUTRIENT_CODES) {
    const prepared = row.nutrients.find((entry) => entry.nutrient === code);
    nutrients[code] = {
      amount: prepared?.amount ?? null,
      status: prepared?.status ?? "unknown",
      source: row.source,
      ...(row.sourceCode ? { sourceFoodCode: row.sourceCode } : {}),
      ...(prepared?.method ? { method: prepared.method } : {}),
      ...(prepared?.note ? { note: prepared.note } : {}),
    };
  }

  return {
    id: row.id,
    name: row.name,
    aliases: row.aliases,
    category: row.category,
    kind: row.kind,
    state: row.state,
    ...(row.densityGPerMl != null ? { densityGPerMl: row.densityGPerMl } : {}),
    portions: row.portions.map((portion) => ({
      label: portion.label,
      grams: portion.grams,
      source: portion.source ?? "user measure",
    })),
    nutrients,
    source: row.source,
    ...(row.sourceCode ? { sourceCode: row.sourceCode } : {}),
    ...(row.sourceKind ? { sourceKind: row.sourceKind } : {}),
    ...(row.sourcePublished ? { sourcePublished: row.sourcePublished } : {}),
    ...(row.createdBy !== undefined ? { createdBy: row.createdBy } : {}),
    ...(row.createdAt !== undefined ? { createdAt: row.createdAt } : {}),
    ...(row.basis ? { basis: row.basis } : {}),
    ...(row.servingSizeG != null ? { servingSizeG: row.servingSizeG } : {}),
    ...(row.servingsPerPack != null ? { servingsPerPack: row.servingsPerPack } : {}),
    ...(row.imagePath ? { imagePath: row.imagePath } : {}),
    ...(row.confidence != null ? { confidence: row.confidence } : {}),
  };
}

/**
 * The honest starting point for an ingredient the AI named but nobody has
 * saved yet: a real record with every nutrient unknown. Used by both the old
 * resolver and the reviewed-ingredient flow so the two never drift.
 */
export function provisionalFoodInput(name: string): CapturedFoodInput {
  return {
    name: String(name ?? "").trim().slice(0, 80),
    kind: "provisional",
    state: "raw",
    source: "ai-generated",
    nutrients: {},
  };
}

/**
 * Turn an existing `Food` back into a `CapturedFoodInput`.
 *
 * This is the inverse of `capturedFoodToFood` and is deliberately lossless
 * about the fields a review editor can change: values, portions, basis and
 * provenance all survive, so "reuse this saved food" can be edited without
 * silently turning a measured record into a manual one.
 */
/**
 * Stored amounts are always per 100 g; `basis` only remembers the label the
 * numbers were copied from. This returns the basis an editor should display
 * and the multiplier that turns a stored amount back into that label's value,
 * so re-saving converts forward exactly once. Foods saved before that
 * conversion existed are healed the same way.
 */
export function storedAmountToLabel(
  food: Pick<Food, "basis" | "servingSizeG" | "servingsPerPack">,
): { basis: CapturedBasis; scale: number } {
  let basis: CapturedBasis = food.basis ?? "per_100g";
  let scale = 1;
  if (basis === "per_serving" && food.servingSizeG && food.servingSizeG > 0) {
    scale = food.servingSizeG / 100;
  } else if (
    basis === "per_pack" &&
    food.servingSizeG &&
    food.servingSizeG > 0 &&
    food.servingsPerPack &&
    food.servingsPerPack > 0
  ) {
    scale = (food.servingSizeG * food.servingsPerPack) / 100;
  } else {
    // Without a usable size the only honest basis for the stored numbers is
    // per 100 g; keep the sizes as metadata for the editor.
    basis = "per_100g";
  }
  return { basis, scale };
}

export function foodToInput(food: Food): CapturedFoodInput {
  const nutrients: Partial<Record<NutrientCode, number | null>> = {};
  const estimated: NutrientCode[] = [];
  const estimatedNotes: Partial<Record<NutrientCode, string>> = {};
  const { basis, scale } = storedAmountToLabel(food);

  for (const code of NUTRIENT_CODES) {
    const value = food.nutrients?.[code]?.amount;
    if (typeof value === "number" && Number.isFinite(value)) {
      nutrients[code] = Number((value * scale).toPrecision(10));
    }
    if (food.nutrients?.[code]?.status === "estimated") {
      estimated.push(code);
      const note = food.nutrients?.[code]?.note;
      if (typeof note === "string" && note.trim()) estimatedNotes[code] = note;
    }
  }
  return {
    name: food.name,
    aliases: food.aliases ?? [],
    category: food.category,
    kind: food.kind,
    state: food.state,
    densityGPerMl: food.densityGPerMl,
    basis,
    servingSizeG: food.servingSizeG,
    servingsPerPack: food.servingsPerPack,
    source: food.source ?? "manual",
    sourceCode: food.sourceCode,
    sourceKind: food.sourceKind,
    sourcePublished: food.sourcePublished,
    imagePath: food.imagePath,
    confidence: food.confidence,
    nutrients,
    estimated,
    ...(Object.keys(estimatedNotes).length > 0 ? { estimatedNotes } : {}),
    portions: food.portions ?? [],
  };
}
