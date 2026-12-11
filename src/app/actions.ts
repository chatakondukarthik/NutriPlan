"use client";

import { addEntry, removeEntry, today } from "@/lib/db/entries";
import { db, transaction } from "@/lib/db/client";
import {
  addPlanEntry,
  listPlanEntries,
  getOrCreatePlan,
  movePlanEntry,
  removePlanEntry,
  updatePlanEntryQuantity,
} from "@/lib/db/plan";
import { saveProfile } from "@/lib/db/profile";
import { getRecipe, getVersion } from "@/lib/db/recipes";
import { getFood } from "@/lib/db/foods";
import { filterFoods, type FoodSearchQuery } from "@/lib/nutrition/food-search";
import { resolveDefaultAmount, getFoodDefaultPin, setFoodDefaultPin } from "@/lib/db/defaults";
import {
  getActivePerson,
  getActivePersonId,
  assertExpectedPerson,
  setActivePerson,
} from "@/lib/person-server";
import {
  archivePerson,
  createPerson,
  deletePerson,
  getPerson,
  unarchivePerson,
  updatePerson,
} from "@/lib/db/people";
import { toGrams, parseUnitKey, MAX_GRAMS, UNITS, type Unit } from "@/lib/nutrition/units";
import { validateStoredAmount } from "@/lib/nutrition/defaults";
import { parseImageParts } from "@/lib/ai/images";
import { SLOTS, weekDays, weekStart, type PlanEntry, type Slot } from "@/lib/plan";
import { parseProfile } from "@/lib/profile";
import { saveRecipeDraft, type RecipeDraft } from "@/lib/recipes";
import { builderFromVersion } from "@/lib/recipe-draft";
import { builderToDraft } from "@/lib/recipe-draft";
import type { CapturedFoodInput } from "@/lib/captured-food";
import { cleanNote } from "@/lib/notes";
import type { Food, NutrientCode } from "@/lib/nutrition/types";
import { publicError } from "@/lib/security/errors";
import { notifyDataChanged } from "@/lib/client-store";

export interface AddResult {
  ok: boolean;
  message?: string;
}

const VALID_UNITS: Unit[] = ["g", "kg", "ml", "l", "portion"];

/**
 * Every catch in this file returns a fixed sentence, never `error.message`:
 * raw messages carry file paths, SQL and — in the AI layer — provider
 * response bodies. The redacted detail is logged to the browser console.
 */
function fail(fallback: string, error: unknown, context: string): { ok: false; message: string } {
  return { ok: false, message: publicError(fallback, error, context) };
}

/** Servings are counts, not weights — bound them like the plan path bounds grams. */
const MAX_SERVINGS = 1000;

/**
 * The host a key is bound to.
 *
 * Only a caller-supplied `baseUrl` needs this: fixed provider endpoints use
 * `getKey`. Returning `null` leaves the key unbound, which is correct for a
 * fixed endpoint and fail-closed for a custom one (the key will not be sent).
 */
function hostFromUrl(raw: string | undefined | null): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * A caller-controlled id must be a string before it reaches a SQLite binding.
 * An object or array would throw inside the driver and surface as a 500; a
 * plain check turns that into a normal action result (A2-05).
 */
function isId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 128;
}

/**
 * In-process throttle for actions that spend upstream quota or hold a socket.
 *
 * The daily AI cap is the primary cost brake; this stops a rapid loop from
 * draining it in one second. Separate buckets per action so a burst of
 * planning does not lock the user out of a connection test.
 */
async function aiThrottle(bucket: string, limit = 20, windowMs = 60_000): Promise<string | null> {
  const { rateLimit } = await import("@/lib/security/rate-limit");
  const budget = rateLimit(`ai:${bucket}`, limit, windowMs);
  return budget.ok ? null : `Too many requests — try again in ${budget.retryAfter}s.`;
}

/**
 * Add a food to today's list.
 *
 * Treat every action input as untrusted: validate the unit, the amount and
 * the food id here, and never rely on the form to have done it. The gram
 * conversion lives in one shared function for the same reason — there is
 * exactly one place a weight can be produced.
 */
export async function addFoodAction(input: {
  foodId: string;
  amount: number;
  unit: string;
  portionLabel?: string;
  /** The diary day being viewed; omitted means today. */
  day?: string;
}): Promise<AddResult> {
  const personId = await getActivePersonId();
  if (!isId(input?.foodId)) return { ok: false, message: "That food does not exist." };
  const food = getFood(input.foodId);
  if (!food) {
    return { ok: false, message: "That food does not exist." };
  }

  if (!VALID_UNITS.includes(input.unit as Unit)) {
    return { ok: false, message: "Unsupported unit." };
  }

  const unit = input.unit as Unit;
  const converted = toGrams(food, {
    amount: input.amount,
    unit,
    portionLabel: input.portionLabel,
  });

  if (!converted.ok) {
    return { ok: false, message: converted.reason };
  }

  const day = input.day == null ? today() : input.day;
  if (!isDay(day)) {
    return { ok: false, message: "That day is not valid." };
  }

  addEntry(personId, {
    foodId: food.id,
    grams: converted.grams,
    amount: input.amount,
    unit: input.unit,
    day,
  });

  notifyDataChanged();
  return { ok: true };
}

export async function removeEntryAction(id: string): Promise<void> {
  if (!isId(id)) return;
  const personId = await getActivePersonId();
  removeEntry(personId, id);
  notifyDataChanged();
}

export interface SaveRecipeResult {
  ok: boolean;
  message?: string;
  recipeId?: string;
  versionId?: string;
  versionNo?: number;
}

/**
 * Save a recipe draft.
 *
 * Every save produces a new immutable version (D-018, D-024). The
 * nutrition snapshot is computed here from the stored gram weights — never
 * trusted from the form.
 */
export async function saveRecipeAction(draft: RecipeDraft): Promise<SaveRecipeResult> {
  try {
    const result = saveRecipeDraft(draft);
    if (!result.ok) return result;

    notifyDataChanged();

    return {
      ok: true,
      recipeId: result.recipeId,
      versionId: result.versionId,
      versionNo: result.versionNo,
    };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not save the recipe.", error),
    };
  }
}

/* ---------------------------------------------------------------- plan */

export interface PlanActionResult {
  ok: boolean;
  message?: string;
  entry?: PlanEntry;
}

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Add a food or a pinned recipe version to a day of the plan.
 *
 * The week arrives from the client as a start date; the plan row is looked
 * up (or created) here, so a caller cannot write into someone else's week.
 * The day is checked against the week, and the quantity is checked against
 * what the entry actually points at — a food needs grams, a recipe needs
 * servings. Everything else about the item is read from the database, never
 * from the request.
 */
export async function addPlanEntryAction(input: {
  week: string;
  day: string;
  slot: string;
  foodId?: string | null;
  recipeVersionId?: string | null;
  grams?: number | null;
  /** Amount + unit travel together; omit both to use the default chain. */
  amount?: number | null;
  unit?: string | null;
  servings?: number | null;
}): Promise<PlanActionResult> {
  const personId = await getActivePersonId();
  if (!isDay(input.week)) return { ok: false, message: "That week is not valid." };

  const start = weekStart(input.week);
  if (!isDay(input.day) || !weekDays(start).includes(input.day)) {
    return { ok: false, message: "That day is not in this week." };
  }

  if (!SLOTS.includes(input.slot as Slot)) {
    return { ok: false, message: "Unknown meal slot." };
  }

  const hasFood = input.foodId != null;
  const hasRecipe = input.recipeVersionId != null;
  if (hasFood === hasRecipe) {
    return { ok: false, message: "Choose a food or a recipe." };
  }

  // Validate everything before touching the database: a rejected request
  // must not leave an empty plan row behind.
  let foodId: string | null = null;
  let versionId: string | null = null;
  let grams: number | null = null;
  let amount: number | null = null;
  let unit: string | null = null;
  let servings: number | null = null;

  if (hasFood) {
    if (typeof input.foodId !== "string") {
      return { ok: false, message: "That food does not exist." };
    }
    const food = getFood(input.foodId);
    if (!food) return { ok: false, message: "That food does not exist." };
    foodId = food.id;

    if (input.grams != null) {
      // Explicit grams from the caller: validate, and record the
      // user-facing pair so the row can show "120 g".
      grams = Number(input.grams);
      if (!Number.isFinite(grams) || grams <= 0) {
        return { ok: false, message: "Weight must be a positive number." };
      }
      amount = grams;
      unit = "g";
    } else if (input.amount != null || input.unit != null) {
      // Amount + unit travel together; half of the pair is a client bug.
      if (input.amount == null || input.unit == null) {
        return { ok: false, message: "Amount and unit go together." };
      }
      if (typeof input.unit !== "string") {
        return { ok: false, message: "That amount could not be measured." };
      }
      amount = Number(input.amount);
      unit = input.unit;
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, message: "Amount must be a positive number." };
      }
      const parsed = parseUnitKey(unit);
      const converted = toGrams(food, {
        amount,
        unit: parsed.unit,
        portionLabel: parsed.portionLabel,
      });
      grams = converted.ok ? converted.grams : null;
      if (grams == null) {
        return { ok: false, message: "That amount could not be measured." };
      }
    } else {
      // No quantity from the client: the default chain answers
      // (pin → last-used → portion → serving → rules → 100 g).
      const resolved = resolveDefaultAmount(personId, food.id) ?? { amount: 100, unit: "g" };
      amount = resolved.amount;
      unit = resolved.unit;
      const parsed = parseUnitKey(unit);
      const converted = toGrams(food, {
        amount,
        unit: parsed.unit,
        portionLabel: parsed.portionLabel,
      });
      grams = converted.ok ? converted.grams : 100;
    }

    if (grams == null || !Number.isFinite(grams) || grams <= 0) {
      return { ok: false, message: "Weight must be a positive number." };
    }
    if (grams > MAX_GRAMS) {
      return { ok: false, message: "That weight is too large — check the amount." };
    }
  } else {
    const version = getVersion(input.recipeVersionId as string);
    if (!version) return { ok: false, message: "That recipe version does not exist." };
    versionId = version.id;

    servings = Number(input.servings);
    if (!Number.isFinite(servings) || servings <= 0 || servings > MAX_SERVINGS) {
      return { ok: false, message: "Servings must be a positive number." };
    }
  }

  try {
    const plan = getOrCreatePlan(personId, start);
    const entry = addPlanEntry(personId, {
      planId: plan.id,
      day: input.day,
      slot: input.slot as Slot,
      foodId,
      recipeVersionId: versionId,
      grams,
      amount,
      unit,
      servings,
    });
    return { ok: true, entry };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not add that item.", error),
    };
  }
}

/** Change only the quantity; what the entry points at never moves. */
export async function updatePlanEntryQuantityAction(
  id: string,
  patch:
    | { grams: number; amount?: number | null; unit?: string | null }
    | { servings: number },
): Promise<PlanActionResult> {
  const personId = await getActivePersonId();
  try {
    if ("grams" in patch) {
      const grams = Number(patch.grams);
      if (!Number.isFinite(grams) || grams <= 0) {
        return { ok: false, message: "Weight must be a positive number." };
      }
      if (grams > MAX_GRAMS) {
        return { ok: false, message: "That weight is too large — check the amount." };
      }
      if (patch.amount != null && !(Number.isFinite(patch.amount) && patch.amount > 0)) {
        return { ok: false, message: "Amount must be a positive number." };
      }
      // The unit is display metadata, but it is still client input. Accept
      // only a known unit or `portion:<label>`; a 1 MB string here would be
      // stored and re-rendered on every plan read.
      const unit = patch.unit ?? null;
      if (unit != null) {
        // Portion labels are stored up to 80 chars (`captured-food.ts`), so
        // `portion:` + 80 is the real ceiling. 64 rejected labels the UI
        // itself offers.
        if (unit.length > "portion:".length + 80 || !UNITS.some((u) => u.value === parseUnitKey(unit).unit)) {
          return { ok: false, message: "Unsupported unit." };
        }
      }
      updatePlanEntryQuantity(personId, id, { grams, amount: patch.amount ?? null, unit });
    } else {
      const servings = Number(patch.servings);
      if (!Number.isFinite(servings) || servings <= 0 || servings > MAX_SERVINGS) {
        return { ok: false, message: "Servings must be a positive number." };
      }
      updatePlanEntryQuantity(personId, id, { servings });
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not update that item.", error),
    };
  }
}

export async function removePlanEntryAction(id: string): Promise<void> {
  if (!isId(id)) return;
  const personId = await getActivePersonId();
  removePlanEntry(personId, id);
}

/**
 * Move a planned item to another day or slot.
 *
 * The week and the day are checked exactly as they are on add: the client
 * cannot move an entry into a day that is not part of the week it claims.
 * What the entry points at and its quantity are untouched.
 */
export async function movePlanEntryAction(input: {
  week: string;
  id: string;
  day: string;
  slot: string;
}): Promise<PlanActionResult> {
  const personId = await getActivePersonId();
  if (!isDay(input.week)) return { ok: false, message: "That week is not valid." };

  const start = weekStart(input.week);
  if (!isDay(input.day) || !weekDays(start).includes(input.day)) {
    return { ok: false, message: "That day is not in this week." };
  }

  if (!SLOTS.includes(input.slot as Slot)) {
    return { ok: false, message: "Unknown meal slot." };
  }

  try {
    const entry = movePlanEntry(personId, input.id, {
      day: input.day,
      slot: input.slot as Slot,
    });
    return { ok: true, entry };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not move that item.", error),
    };
  }
}

/* ------------------------------------------------------------- profile */

export interface ProfileFormState {
  ok: boolean;
  message?: string;
}

/**
 * Save the one local profile.
 *
 * The form is the only place these numbers enter the system, so it is the
 * only place they are validated. Targets are derived, never stored: change
 * the profile and every screen recalculates from it.
 */
export async function saveProfileAction(
  _previous: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const person = await getActivePerson();
  const expected = formData.get("expectedPersonId");
  try {
    assertExpectedPerson(typeof expected === "string" ? expected : null, person);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Review this form and submit it again.",
    };
  }

  const parsed = parseProfile({
    sex: formData.get("sex"),
    ageYears: formData.get("ageYears"),
    heightCm: formData.get("heightCm"),
    weightKg: formData.get("weightKg"),
    activity: formData.get("activity"),
    goal: formData.get("goal"),
    bodyFatPercent: formData.get("bodyFatPercent"),
    pace: formData.get("pace"),
    targetWeightKg: formData.get("targetWeightKg"),
    targetEnergyKcal: formData.get("targetEnergyKcal"),
  });

  if (!parsed.ok) return { ok: false, message: parsed.message };

  saveProfile(person.id, parsed.profile);
  notifyDataChanged();

  return { ok: true, message: "Saved. Targets now use these numbers." };
}

// ---------- Captured foods ----------

import {
  capturedFoodToFood,
  prepareCapturedFood,
  provisionalFoodInput,
} from "@/lib/captured-food";
import { saveCapturedFood, updateCapturedFood, archiveCapturedFood } from "@/lib/db/foods";
import { extractFoodFromText, extractFoodFromImage, proposalToInput } from "@/lib/ai/extract";
import type { ImagePart } from "@/lib/ai/types";
import { getAiConfig, aiStatus } from "@/lib/ai/client";
import { readAiConfig, writeAiConfig } from "@/lib/ai/config";
import { getKey, setKey, hasKey } from "@/lib/ai/secrets";
import { getAdapter } from "@/lib/ai/adapters";
import { aiFailure, aiConfigFailure, type AiFailureKind } from "@/lib/ai/errors";

export interface SaveFoodResult {
  ok: boolean;
  message?: string;
  foodId?: string;
  duplicateOf?: string;
}

export async function saveCapturedFoodAction(input: CapturedFoodInput): Promise<SaveFoodResult> {
  try {
    const personId = await getActivePersonId();
    const prepared = prepareCapturedFood(input);
    if (!prepared.ok) return { ok: false, message: prepared.message };
    const result = saveCapturedFood(prepared.food, { createdBy: personId });
    if (!result.ok) return { ok: false, message: result.message, duplicateOf: result.duplicateOf };
    notifyDataChanged();
    return { ok: true, foodId: result.food.id };
  } catch (error) {
    return { ok: false, message: publicError("Could not save that food.", error, "saveCapturedFoodAction") };
  }
}

export async function updateCapturedFoodAction(
  id: string,
  input: CapturedFoodInput,
): Promise<SaveFoodResult> {
  try {
    if (typeof id !== "string" || !id.trim()) return { ok: false, message: "That food does not exist." };
    const prepared = prepareCapturedFood(input);
    if (!prepared.ok) return { ok: false, message: prepared.message };
    const result = updateCapturedFood(id, prepared.food);
    if (!result.ok) return { ok: false, message: result.message, duplicateOf: result.duplicateOf };
    notifyDataChanged();
    return { ok: true, foodId: result.food.id };
  } catch (error) {
    return { ok: false, message: publicError("Could not update that food.", error, "updateCapturedFoodAction") };
  }
}

/**
 * The default amount a food pre-fills with when added anywhere:
 * pin → last-used → portion → serving size → name/category rules → 100 g.
 * Client components call this so their optimistic value can be refined
 * with the two stored layers (pin, last-used) they cannot compute.
 */
export async function defaultAmountAction(foodId: string): Promise<{
  ok: boolean;
  amount?: number;
  unit?: string;
  source?: string;
  message?: string;
}> {
  try {
    const personId = await getActivePersonId();
    const resolved = resolveDefaultAmount(personId, foodId);
    if (!resolved) return { ok: false, message: "That food does not exist." };
    return { ok: true, amount: resolved.amount, unit: resolved.unit, source: resolved.source };
  } catch (error) {
    return { ok: false, message: publicError("Could not resolve a default.", error) };
  }
}

const FOOD_STATES = new Set<string>(["all", "raw", "cooked"]);
const FOOD_KINDS = new Set<string>(["all", "raw", "branded", "composite", "provisional"]);
const FOOD_ORIGINS = new Set<string>([
  "all",
  "seed",
  "usda",
  "indb",
  "off",
  "manual",
  "llm",
]);

/**
 * Search the local food registry for a picker.
 *
 * The client no longer receives the whole 8k-row reference table. It starts
 * with the rows already on screen and asks for a bounded page as the user
 * types. Filtering and ranking stay in one pure function (`filterFoods`), so
 * the database search and any offline caller agree.
 */
export async function searchFoodsAction(
  input: FoodSearchQuery = {},
): Promise<
  | { ok: true; foods: Food[]; total: number }
  | { ok: false; message: string }
> {
  try {
    const query = typeof input.query === "string" ? input.query.slice(0, 120) : "";
    const category =
      typeof input.category === "string" ? input.category.slice(0, 80) : "All";
    const origin =
      typeof input.origin === "string" && FOOD_ORIGINS.has(input.origin)
        ? input.origin
        : "all";
    const state =
      typeof input.state === "string" && FOOD_STATES.has(input.state)
        ? input.state
        : "all";
    const kind =
      typeof input.kind === "string" && FOOD_KINDS.has(input.kind) ? input.kind : "all";
    const limit = Math.min(Math.max(Math.trunc(Number(input.limit) || 40), 1), 100);
    const offset = Math.min(
      Math.max(Math.trunc(Number(input.offset) || 0), 0),
      10_000,
    );

    const matches = filterFoods(listFoods(), {
      query,
      category,
      origin: origin as FoodSearchQuery["origin"],
      state: state as FoodSearchQuery["state"],
      kind: kind as FoodSearchQuery["kind"],
      capturedOnly: input.capturedOnly === true,
    });

    return {
      ok: true,
      foods: matches.slice(offset, offset + limit),
      total: matches.length,
    };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not search foods.", error, "searchFoodsAction"),
    };
  }
}

/** Read the pinned default for the food editor. */
export async function getFoodDefaultAction(foodId: string): Promise<{
  ok: boolean;
  amount?: number;
  unit?: string;
}> {
  try {
    const personId = await getActivePersonId();
    const pin = getFoodDefaultPin(personId, foodId);
    return pin ? { ok: true, ...pin } : { ok: true };
  } catch {
    return { ok: false };
  }
}

/**
 * Pin the default amount for a food (undefined-ish null clears it).
 * `null` pin clears; validation of usefulness happens at read time in
 * `defaultAmountFor`, but nonsense here is rejected outright.
 */
export async function saveFoodDefaultAction(
  foodId: string,
  pin: { amount: number; unit: string } | null,
): Promise<SaveFoodResult> {
  try {
    const food = getFood(foodId);
    if (!food) return { ok: false, message: "That food does not exist." };
    if (pin !== null) {
      // The food editor offers `portion:<label>` pins, so the write seam must
      // use the same validator as the read seam instead of only bare units.
      const problem = validateStoredAmount(food, pin);
      if (problem) return { ok: false, message: problem };
      if (pin.amount > 100_000) {
        return { ok: false, message: "That default amount is too large." };
      }
    }
    setFoodDefaultPin((await getActivePersonId()), foodId, pin);
    notifyDataChanged();
    return { ok: true, foodId };
  } catch (error) {
    return { ok: false, message: publicError("Could not save the default.", error) };
  }
}

export async function archiveCapturedFoodAction(id: string): Promise<SaveFoodResult> {
  if (!isId(id)) return { ok: false, message: "That food does not exist." };
  const result = archiveCapturedFood(id);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true };
}

export interface AiConfigResult {
  ok: boolean;
  message?: string;
  /** Category for a failed test/list call, shown in Settings. */
  kind?: AiFailureKind;
  /** Redacted one-line diagnostic the user can copy and share. */
  detail?: string;
}

/**
 * Persist the AI config.
 *
 * Three things a caller used to control freely: the four `baseUrl` fields
 * (which later receive the stored API key as a Bearer header), the provider
 * ids (which select which key is sent), and `dailyCallCap` (the only cost
 * brake). All three are validated here rather than stored and trusted.
 */
export async function saveAiConfigAction(input: {
  enabled?: boolean;
  provider: string;
  model: string;
  fallbackProvider?: string;
  fallbackModel?: string;
  baseUrl?: string;
  fallbackBaseUrl?: string;
  imageProvider?: string;
  imageModel?: string;
  imageBaseUrl?: string;
  imageFallbackProvider?: string;
  imageFallbackModel?: string;
  imageFallbackBaseUrl?: string;
  dailyCallCap?: number;
  key?: string;
}): Promise<AiConfigResult> {
  try {
    const limited = await aiThrottle("config", 20);
    if (limited) return { ok: false, message: limited };
    const { ADAPTERS } = await import("@/lib/ai/adapters");
    const { validateOutboundUrl } = await import("@/lib/security/urls");
    const { effectiveDailyCap, clampDailyCap } = await import("@/lib/ai/client");
    const known = Object.keys(ADAPTERS);

    const provider = String(input.provider ?? "").trim();
    if (!known.includes(provider)) return { ok: false, message: "Unknown provider." };
    const fallbackProvider = input.fallbackProvider?.trim();
    if (fallbackProvider && !known.includes(fallbackProvider)) {
      return { ok: false, message: "Unknown fallback provider." };
    }
    const imageProvider = input.imageProvider?.trim();
    if (imageProvider && !known.includes(imageProvider)) {
      return { ok: false, message: "Unknown image provider." };
    }
    const imageFallbackProvider = input.imageFallbackProvider?.trim();
    if (imageFallbackProvider && !known.includes(imageFallbackProvider)) {
      return { ok: false, message: "Unknown image provider." };
    }

    // Reject bad endpoints on save so the mistake surfaces in the form,
    // and re-check in the adapters so a hand-edited config is caught too.
    const baseUrls: Array<[string, string | undefined]> = [
      ["Base URL", input.baseUrl],
      ["Fallback base URL", input.fallbackBaseUrl],
      ["Image base URL", input.imageBaseUrl],
      ["Image fallback base URL", input.imageFallbackBaseUrl],
    ];
    for (const [label, value] of baseUrls) {
      if (!value?.trim()) continue;
      const verdict = await validateOutboundUrl(value.trim());
      if (!verdict.ok) return { ok: false, message: `${label}: ${verdict.reason}` };
    }

    const model = String(input.model ?? "").trim().slice(0, 200);
    if (!model) return { ok: false, message: "Pick a model." };

    const config = {
      enabled: input.enabled !== false,
      provider,
      model,
      baseUrl: input.baseUrl?.trim() || undefined,
      fallbackProvider: (fallbackProvider || undefined) as any,
      fallbackModel: input.fallbackModel?.trim().slice(0, 200) || undefined,
      fallbackBaseUrl: input.fallbackBaseUrl?.trim() || undefined,
      imageProvider: (imageProvider || undefined) as any,
      imageModel: input.imageModel?.trim().slice(0, 200) || undefined,
      imageBaseUrl: input.imageBaseUrl?.trim() || undefined,
      imageFallbackProvider: (imageFallbackProvider || undefined) as any,
      imageFallbackModel: input.imageFallbackModel?.trim().slice(0, 200) || undefined,
      imageFallbackBaseUrl: input.imageFallbackBaseUrl?.trim() || undefined,
      // Absent means "use the default"; an out-of-range number is clamped
      // again at read time, so a stale file cannot disable the brake.
      dailyCallCap:
        input.dailyCallCap === undefined ? undefined : clampDailyCap(input.dailyCallCap),
    };
    if (input.key && input.key.trim()) {
      if (input.key.trim().length > 4_096) {
        return { ok: false, message: "That key is too long." };
      }
      // Bind the key to the endpoint it was entered for. A later change to
      // `baseUrl` then fails closed instead of posting the key to the new
      // host (see `secrets.ts`).
      setKey(provider, input.key.trim(), hostFromUrl(input.baseUrl));
    }
    writeAiConfig(config as any);
    notifyDataChanged();
    return { ok: true };
  } catch (error) {
    return fail("Could not save the AI settings.", error, "saveAiConfigAction");
  }
}

export interface ActivityRetentionResult {
  ok: boolean;
  message?: string;
  aiDeleted?: number;
  usdaDeleted?: number;
}

/** Toggle the local activity-log cap and prune immediately when enabling it. */
export async function setActivityRetentionAction(enabled: boolean): Promise<ActivityRetentionResult> {
  try {
    const { setActivityRetentionEnabled, pruneActivityLogs } = await import("@/lib/activity-retention");
    setActivityRetentionEnabled(enabled === true);
    const pruned = enabled === true ? pruneActivityLogs() : { aiDeleted: 0, usdaDeleted: 0 };
    notifyDataChanged();
    return { ok: true, ...pruned };
  } catch (error) {
    return fail("Could not save log retention.", error, "setActivityRetentionAction");
  }
}

export async function removeAiKeyAction(provider: string): Promise<AiConfigResult> {
  try {
    const limited = await aiThrottle("config", 20);
    if (limited) return { ok: false, message: limited };
    const { ADAPTERS } = await import("@/lib/ai/adapters");
    const providerId = typeof provider === "string" ? provider.trim() : "";
    if (!Object.keys(ADAPTERS).includes(providerId)) return { ok: false, message: "Unknown provider." };
    setKey(providerId, null);
    notifyDataChanged();
    return { ok: true };
  } catch (error) {
    return fail("Could not remove the key.", error, "removeAiKeyAction");
  }
}

export async function setAiKeyAction(
  provider: string,
  key: string,
  baseUrl?: string,
): Promise<AiConfigResult> {
  try {
    const limited = await aiThrottle("config", 20);
    if (limited) return { ok: false, message: limited };
    const { ADAPTERS } = await import("@/lib/ai/adapters");
    const known = Object.keys(ADAPTERS);
    const providerId = String(provider ?? "").trim();
    if (!known.includes(providerId)) return { ok: false, message: "Unknown provider." };
    // A key is a credential, not free text: cap it so a 16 MB body cannot be
    // written to `secrets.json` by a direct action call.
    const value = String(key ?? "").trim();
    if (value.length > 4_096) return { ok: false, message: "That key is too long." };
    // The endpoint becomes part of the storage key (`provider@host`) and is
    // re-read on every lookup, so validate and cap it here instead of letting
    // a direct call write a megabyte-long hostname.
    const { checkUrlSyntax } = await import("@/lib/security/urls");
    const endpoint = String(baseUrl ?? "").trim();
    if (endpoint) {
      const verdict = checkUrlSyntax(endpoint);
      if (!verdict.ok) return { ok: false, message: `Base URL: ${verdict.reason}` };
    }
    // `baseUrl` binds the key to the endpoint it was entered for, so the
    // fallback and image roles cannot silently receive the primary key.
    setKey(providerId, value, hostFromUrl(endpoint));
    notifyDataChanged();
    return { ok: true };
  } catch (error) {
    return fail(
      "That key could not be stored. Allow site data for this browser and try again.",
      error,
      "setAiKeyAction",
    );
  }
}

/**
 * The three actions below hit the provider outside `complete()`, so they
 * must pass through `withAiBudget` themselves — otherwise "test
 * connection" and "list models" were free, unlimited calls that made the
 * daily cap decorative. `getAdapter` moved inside the try too: an unknown
 * provider used to throw before the handler.
 */
export async function testAiConnectionAction(input?: {
  provider?: string;
  model?: string;
  baseUrl?: string;
}): Promise<AiConfigResult & { latencyMs?: number }> {
  let provider = "";
  let model = "";
  let baseUrl: string | undefined;
  const context = () => ({
    action: "testAiConnectionAction",
    provider,
    model,
    baseUrl,
  });
  try {
    const limited = await aiThrottle("test", 10);
    if (limited) return { ok: false, message: limited };
    const saved = getAiConfig();
    provider = String(input?.provider ?? saved.provider ?? "").trim();
    // The panel may have unsaved edits. Test what is on screen, not only what
    // was last saved, so "Test primary" answers the question the user is
    // actually asking. The key still comes from storage — a typed-but-unsaved
    // key is not used until Save writes it.
    const { ADAPTERS } = await import("@/lib/ai/adapters");
    if (!ADAPTERS[provider as keyof typeof ADAPTERS]) {
      return { ok: false, ...aiConfigFailure("Unknown provider.", context()) };
    }
    if (!hasKey(provider)) {
      return {
        ok: false,
        ...aiConfigFailure(
          "No key saved for that provider. Save the key first, then test.",
          context(),
        ),
      };
    }

    const savedBaseUrl = provider === saved.provider ? saved.baseUrl : undefined;
    baseUrl = input?.baseUrl?.trim() || savedBaseUrl || undefined;
    if (baseUrl) {
      const { validateOutboundUrl } = await import("@/lib/security/urls");
      const verdict = await validateOutboundUrl(baseUrl);
      if (!verdict.ok) {
        return { ok: false, ...aiConfigFailure(verdict.reason || "That base URL is not allowed.", context()) };
      }
    }

    model = String(input?.model ?? (provider === saved.provider ? saved.model : ""))
      .trim()
      .slice(0, 200);
    if (!model) {
      return { ok: false, ...aiConfigFailure("Pick a model first.", context()) };
    }

    const config = { ...saved, provider, model, baseUrl } as any;
    const adapter = getAdapter(provider as any);
    const { withAiBudget } = await import("@/lib/ai/client");
    const start = Date.now();
    await withAiBudget("text", () =>
      adapter.complete(config, {
        capability: "text",
        system: "Reply with the single word: ok",
        prompt: "ping",
        temperature: 0,
        maxTokens: 8,
        timeoutMs: 20_000,
      }),
    );
    return { ok: true, latencyMs: Date.now() - start };
  } catch (error) {
    return { ok: false, ...aiFailure("Connection failed.", error, context()) };
  }
}

export async function testProviderAction(input: {
  provider: string;
  model: string;
  baseUrl?: string;
}): Promise<AiConfigResult & { latencyMs?: number }> {
  let provider = "";
  let model = "";
  let baseUrl: string | undefined;
  const context = () => ({
    action: "testProviderAction",
    provider,
    model,
    baseUrl,
  });
  try {
    const limited = await aiThrottle("test", 10);
    if (limited) return { ok: false, message: limited };
    const secrets = await import("@/lib/ai/secrets");
    const adapters = await import("@/lib/ai/adapters");
    const { withAiBudget } = await import("@/lib/ai/client");

    provider = String(input.provider ?? "").trim();
    if (!adapters.ADAPTERS[provider]) {
      return { ok: false, ...aiConfigFailure("Unknown provider.", context()) };
    }
    if (!secrets.hasKey(provider)) {
      return {
        ok: false,
        ...aiConfigFailure("No key configured for that provider.", context()),
      };
    }

    baseUrl = input.baseUrl?.trim() || undefined;
    if (baseUrl) {
      // This URL never touches the config file — it goes straight to the
      // adapter, so it is validated here as well as at save time.
      const { validateOutboundUrl } = await import("@/lib/security/urls");
      const verdict = await validateOutboundUrl(baseUrl);
      if (!verdict.ok) return { ok: false, ...aiConfigFailure(verdict.reason || "That base URL is not allowed.", context()) };
    }

    model = String(input.model ?? "").trim().slice(0, 200);
    const config = { provider, model, baseUrl } as any;
    const adapter = adapters.getAdapter(provider);
    const start = Date.now();
    await withAiBudget("text", () =>
      adapter.complete(config, {
        capability: "text",
        system: "Reply with the single word: ok",
        prompt: "ping",
        temperature: 0,
        maxTokens: 8,
        timeoutMs: 20_000,
      }),
    );
    return { ok: true, latencyMs: Date.now() - start };
  } catch (error) {
    return { ok: false, ...aiFailure("Connection failed.", error, context()) };
  }
}

export async function listAiModelsAction(input?: {
  provider?: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; models?: { id: string; label: string }[]; message?: string; kind?: AiFailureKind; detail?: string }> {
  let provider = "";
  let baseUrl: string | undefined;
  const context = () => ({ action: "listAiModelsAction", provider, baseUrl });
  try {
    const limited = await aiThrottle("models", 10);
    if (limited) return { ok: false, message: limited };
    const saved = getAiConfig();
    provider = String(input?.provider ?? saved.provider ?? "").trim();
    const { ADAPTERS } = await import("@/lib/ai/adapters");
    if (!ADAPTERS[provider as keyof typeof ADAPTERS]) {
      return { ok: false, ...aiConfigFailure("Unknown provider.", context()) };
    }
    if (!hasKey(provider)) {
      return {
        ok: false,
        ...aiConfigFailure("No key saved for that provider. Save the key first.", context()),
      };
    }
    const savedBaseUrl = provider === saved.provider ? saved.baseUrl : undefined;
    baseUrl = input?.baseUrl?.trim() || savedBaseUrl || undefined;
    if (baseUrl) {
      const { validateOutboundUrl } = await import("@/lib/security/urls");
      const verdict = await validateOutboundUrl(baseUrl);
      if (!verdict.ok) return { ok: false, ...aiConfigFailure(verdict.reason || "That base URL is not allowed.", context()) };
    }
    const adapter = getAdapter(provider as any);
    const { withAiBudget } = await import("@/lib/ai/client");
    const models = await withAiBudget("text", () =>
      adapter.listModels({ ...saved, provider, baseUrl } as any),
    );
    return { ok: true, models: models.map((m) => ({ id: m.id, label: m.label })) };
  } catch (error) {
    return { ok: false, ...aiFailure("Could not list models.", error, context()) };
  }
}

/** Free text that becomes prompt tokens: cap it before it becomes spend. */
const MAX_PROMPT_CHARS = 8_000;

export async function extractFoodAction(input: {
  mode: "text" | "image";
  text?: string;
  images?: ImagePart[];
  note?: string;
}): Promise<{ ok: boolean; proposal?: any; message?: string }> {
  const { isAiEnabled } = await import("@/lib/ai/client");
  if (!isAiEnabled()) {
    return { ok: false, message: "AI is turned off in Settings." };
  }
  try {
    const limited = await aiThrottle("extract", 20);
    if (limited) return { ok: false, message: limited };
    if (input.mode === "image") {
      const parsed = parseImageParts(input.images, "label-scan");
      if (!parsed.ok) return { ok: false, message: parsed.message };

      const proposal = await extractFoodFromImage(
        parsed.images,
        input.note?.slice(0, MAX_PROMPT_CHARS),
      );
      // Normalise at the trust boundary: a partial model `estimated` list
      // must not turn the other numbers into measured facts in the editor.
      return {
        ok: true,
        proposal: { ...proposalToInput(proposal), rationale: proposal.rationale },
      };
    }
    const text = (input.text ?? "").slice(0, MAX_PROMPT_CHARS);
    const proposal = await extractFoodFromText(text);
    return {
      ok: true,
      proposal: { ...proposalToInput(proposal), rationale: proposal.rationale },
    };
  } catch (error) {
    return { ok: false, message: publicError("Extraction failed.", error, "extractFoodAction") };
  }
}

export async function duplicateRecipeAction(recipeId: string): Promise<{ ok: boolean; recipeId?: string; message?: string }> {
  const recipe = getRecipe(recipeId);
  if (!recipe) return { ok: false, message: "That recipe no longer exists." };
  const version = getVersion(recipe.summary.currentVersionId!);
  if (!version) return { ok: false, message: "That recipe has no version to copy." };
  const builder = builderFromVersion(version);
  builder.name = `Copy of ${recipe.summary.name}`;
  const draft = builderToDraft(builder, null);
  const result = saveRecipeDraft(draft);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true, recipeId: result.recipeId };
}

export async function copyPlanDayAction(
  sourceDay: string,
  targetDay: string,
): Promise<{ ok: boolean; message?: string; count?: number }> {
  const { weekStart, weekDays } = await import("@/lib/plan");
  // `weekStart("abc")` → Invalid Date → `toISOString()` throws RangeError
  // out of the action. Validate the shape before any date math (the add
  // and move actions already do this via isDay).
  if (!isDay(sourceDay) || !isDay(targetDay)) {
    return { ok: false, message: "That date is not valid." };
  }
  try {
    const personId = await getActivePersonId();
    const sourceWeek = weekStart(sourceDay);
    const targetWeek = weekStart(targetDay);
    if (!weekDays(sourceWeek).includes(sourceDay)) return { ok: false, message: "Invalid source day." };
    if (!weekDays(targetWeek).includes(targetDay)) return { ok: false, message: "Invalid target day." };

    const sourcePlan = getOrCreatePlan(personId, sourceWeek);
    const targetPlan = getOrCreatePlan(personId, targetWeek);
    const entries = listPlanEntries(personId, sourcePlan.id).filter((e) => e.day === sourceDay);

    // One transaction: a failure halfway through used to leave the target
    // day with a partial copy, which looks like data loss to the user.
    const count = transaction(() => {
      let copied = 0;
      for (const entry of entries) {
        if (entry.foodId) {
          addPlanEntry(personId, {
            planId: targetPlan.id,
            day: targetDay,
            slot: entry.slot,
            foodId: entry.foodId,
            grams: entry.grams ?? 0,
            amount: entry.amount ?? undefined,
            unit: entry.unit ?? undefined,
          });
        } else if (entry.recipeVersionId) {
          addPlanEntry(personId, {
            planId: targetPlan.id,
            day: targetDay,
            slot: entry.slot,
            recipeVersionId: entry.recipeVersionId,
            servings: entry.servings ?? 1,
          });
        }
        copied++;
      }
      return copied;
    });

    notifyDataChanged();
    return { ok: true, count };
  } catch (error) {
    return { ...fail("Could not copy that day.", error, "copyPlanDayAction") };
  }
}

export async function copyPlanWeekAction(
  sourceWeekStart: string,
  targetWeekStart: string,
): Promise<{ ok: boolean; message?: string; count?: number }> {
  const { weekStart, weekDays } = await import("@/lib/plan");
  if (!isDay(sourceWeekStart) || !isDay(targetWeekStart)) {
    return { ok: false, message: "That date is not valid." };
  }
  try {
    // Normalise to the Monday of each week. The plan row is keyed by the
    // raw string, so a non-Monday input used to create an orphan plan and
    // copy nothing while still reporting success.
    const personId = await getActivePersonId();
    const sourceWeek = weekStart(sourceWeekStart);
    const targetWeek = weekStart(targetWeekStart);
    if (sourceWeek === targetWeek) {
      return { ok: false, message: "Pick a different week to copy into." };
    }
    const sourceDays = weekDays(sourceWeek);
    const targetDays = weekDays(targetWeek);
    if (sourceDays.length !== 7 || targetDays.length !== 7) {
      return { ok: false, message: "Invalid week." };
    }

    const sourcePlan = getOrCreatePlan(personId, sourceWeek);
    const targetPlan = getOrCreatePlan(personId, targetWeek);
    const sourceEntries = listPlanEntries(personId, sourcePlan.id);

    // One transaction so a mid-week failure cannot leave a partial copy.
    const count = transaction(() => {
      let copied = 0;
      for (const entry of sourceEntries) {
        const dayIndex = sourceDays.indexOf(entry.day);
        if (dayIndex < 0) continue;
        const targetDay = targetDays[dayIndex];
        if (entry.foodId) {
          addPlanEntry(personId, {
            planId: targetPlan.id,
            day: targetDay,
            slot: entry.slot,
            foodId: entry.foodId,
            grams: entry.grams ?? 0,
            amount: entry.amount ?? undefined,
            unit: entry.unit ?? undefined,
          });
        } else if (entry.recipeVersionId) {
          addPlanEntry(personId, {
            planId: targetPlan.id,
            day: targetDay,
            slot: entry.slot,
            recipeVersionId: entry.recipeVersionId,
            servings: entry.servings ?? 1,
          });
        }
        copied++;
      }
      return copied;
    });

    notifyDataChanged();
    return { ok: true, count };
  } catch (error) {
    return { ...fail("Could not copy that week.", error, "copyPlanWeekAction") };
  }
}

export async function promoteFoodToRecipeAction(foodId: string): Promise<{ ok: boolean; recipeId?: string; message?: string }> {
  const personId = await getActivePersonId();
  const food = getFood(foodId);
  if (!food) return { ok: false, message: "That food does not exist." };
  const resolved = resolveDefaultAmount(personId, food.id) ?? { amount: 100, unit: "g" };
  const parsed = parseUnitKey(resolved.unit);
  const converted = toGrams(food, {
    amount: resolved.amount,
    unit: parsed.unit,
    portionLabel: parsed.portionLabel,
  });
  const draft: RecipeDraft = {
    name: food.name,
    versionLabel: "promoted",
    instructions: "",
    servings: 1,
    blocks: [
      {
        name: "Main",
        operation: null,
        outputGrams: converted.ok ? converted.grams : 100,
        inputs: [
          {
            foodId: food.id,
            amount: resolved.amount,
            unit: resolved.unit,
            preparation: "",
            note: "",
          },
        ],
      },
    ],
  };
  const result = saveRecipeDraft(draft);
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, recipeId: result.recipeId };
}

import { lookupBarcode, offToInput } from "@/lib/food-sources/openfoodfacts";

export async function lookupBarcodeAction(barcode: string): Promise<{
  ok: boolean;
  proposal?: any;
  message?: string;
}> {
  try {
    const { rateLimit } = await import("@/lib/security/rate-limit");
    // Each of these costs an upstream call and can stall a socket for 10 s;
    // without a window, a loop burns the upstream quota.
    const budget = rateLimit("off:barcode", 30, 60_000);
    if (!budget.ok) {
      return { ok: false, message: `Too many lookups — try again in ${budget.retryAfter}s.` };
    }
    const product = await lookupBarcode(barcode);
    if (!product) return { ok: false, message: "Not found in Open Food Facts. Try a different barcode or add it manually." };
    return { ok: true, proposal: offToInput(product) };
  } catch (error) {
    return { ...fail("Lookup failed.", error, "lookupBarcodeAction") };
  }
}

import { searchUsda, usdaCandidate, usdaToInput, UsdaHttpError } from "@/lib/food-sources/usda";
import type { UsdaCallPurpose, UsdaCandidate } from "@/lib/food-sources/usda";

/** Map a USDA HTTP failure to something the user can act on. */
function usdaHttpMessage(status: number): string {
  if (status === 429) {
    return "USDA's rate limit was hit. Wait a minute, or use a different USDA key in Settings → Data sources.";
  }
  if (status === 403 || status === 401) {
    return "USDA refused the request — check your USDA key in Settings → Data sources.";
  }
  if (status >= 500) {
    return "USDA is having trouble on their end (HTTP " + status + ") — try again in a bit.";
  }
  return `USDA could not complete this request (HTTP ${status}).`;
}

type UsdaActionEntityType = "recipe" | "food" | "preview" | "settings";
type SearchUsdaActionPurpose = Extract<UsdaCallPurpose, "manual-review-search" | "food-search">;
type ImportUsdaActionPurpose = Extract<UsdaCallPurpose, "manual-review-import" | "food-detail">;

const SEARCH_USDA_PURPOSES = new Set<SearchUsdaActionPurpose>([
  "manual-review-search",
  "food-search",
]);
const IMPORT_USDA_PURPOSES = new Set<ImportUsdaActionPurpose>([
  "manual-review-import",
  "food-detail",
]);
const USDA_ACTION_ENTITY_TYPES = new Set<UsdaActionEntityType>([
  "recipe",
  "food",
  "preview",
  "settings",
]);

function isUsdaActionValue<T extends string>(value: unknown, allowed: ReadonlySet<T>): value is T {
  return typeof value === "string" && allowed.has(value as T);
}

function usdaActionScope(options?: {
  entityType?: string;
  entityId?: string;
  requestGroupId?: string;
}):
  | { ok: true; entityType?: UsdaActionEntityType; entityId?: string; requestGroupId?: string }
  | { ok: false; message: string } {
  const rawType = options?.entityType;
  if (rawType !== undefined && !isUsdaActionValue(rawType, USDA_ACTION_ENTITY_TYPES)) {
    return { ok: false, message: "That activity scope is not valid." };
  }
  const rawId = options?.entityId;
  if (rawId !== undefined && typeof rawId !== "string") {
    return { ok: false, message: "That activity id is not valid." };
  }
  const rawGroup = options?.requestGroupId;
  if (rawGroup !== undefined && typeof rawGroup !== "string") {
    return { ok: false, message: "That activity group is not valid." };
  }
  return {
    ok: true,
    entityType: rawType,
    entityId: rawId?.slice(0, 200) || undefined,
    requestGroupId: rawGroup?.slice(0, 200) || undefined,
  };
}

export async function searchUsdaAction(
  query: string,
  options?: {
    dataType?: string;
    sortBy?: string;
    purpose?: SearchUsdaActionPurpose;
    entityType?: UsdaActionEntityType;
    entityId?: string;
    requestGroupId?: string;
  },
): Promise<{
  ok: boolean;
  results?: (UsdaCandidate & {
    /** Kept for callers that only need the old nutrient-count badge. */
    nutrients: number;
  })[];
  message?: string;
}> {
  try {
    if (options?.purpose !== undefined && !isUsdaActionValue(options.purpose, SEARCH_USDA_PURPOSES)) {
      return { ok: false, message: "That USDA search type is not valid." };
    }
    const scope = usdaActionScope(options);
    if (!scope.ok) return { ok: false, message: scope.message };

    const { rateLimit } = await import("@/lib/security/rate-limit");
    const budget = rateLimit("usda:search", 30, 60_000);
    if (!budget.ok) {
      return { ok: false, message: `Too many searches — try again in ${budget.retryAfter}s.` };
    }
    const foods = await searchUsda(String(query ?? "").slice(0, 200), {
      dataType: typeof options?.dataType === "string" ? options.dataType : undefined,
      sortBy: typeof options?.sortBy === "string" ? options.sortBy : undefined,
      purpose: options?.purpose ?? "food-search",
      entityType: scope.entityType,
      entityId: scope.entityId,
      requestGroupId: scope.requestGroupId,
    });
    return {
      ok: true,
      results: foods.map((f) => ({
        ...usdaCandidate(f),
        nutrients: Object.keys(f.nutrients).length,
      })),
    };
  } catch (error) {
    if (error instanceof UsdaHttpError) {
      return { ok: false, message: usdaHttpMessage(error.status) };
    }
    return { ...fail("Search failed.", error, "searchUsdaAction") };
  }
}

export async function importUsdaAction(
  fdcId: number,
  options?: {
    purpose?: ImportUsdaActionPurpose;
    entityType?: UsdaActionEntityType;
    entityId?: string;
    requestGroupId?: string;
  },
): Promise<{ ok: boolean; proposal?: any; receipt?: string; message?: string }> {
  try {
    // Interpolated into `https://api.nal.usda.gov/fdc/v1/food/${fdcId}`:
    // the host is fixed, but a string-typed value could reshape the path
    // and query. Only a positive integer is a food id.
    const id = Number(fdcId);
    if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) {
      return { ok: false, message: "That food id is not valid." };
    }
    if (options?.purpose !== undefined && !isUsdaActionValue(options.purpose, IMPORT_USDA_PURPOSES)) {
      return { ok: false, message: "That USDA import type is not valid." };
    }
    const scope = usdaActionScope(options);
    if (!scope.ok) return { ok: false, message: scope.message };

    const { rateLimit } = await import("@/lib/security/rate-limit");
    const budget = rateLimit("usda:import", 30, 60_000);
    if (!budget.ok) {
      return { ok: false, message: `Too many imports — try again in ${budget.retryAfter}s.` };
    }
    const { getUsdaFood, usdaToInput } = await import("@/lib/food-sources/usda");
    const { createUsdaReceipt } = await import("@/lib/food-sources/usda-receipt");
    const food = await getUsdaFood(id, {
      purpose: options?.purpose ?? "food-detail",
      entityType: scope.entityType,
      entityId: scope.entityId,
      requestGroupId: scope.requestGroupId,
    });
    if (!food) return { ok: false, message: "That food could not be loaded." };
    return { ok: true, proposal: usdaToInput(food), receipt: createUsdaReceipt(food) };
  } catch (error) {
    if (error instanceof UsdaHttpError) {
      return { ok: false, message: usdaHttpMessage(error.status) };
    }
    return { ...fail("Import failed.", error, "importUsdaAction") };
  }
}

const MAX_ACTIVITY_IDS = 100;
const MAX_ACTIVITY_ID_CHARS = 200;
const ACTIVITY_INPUT_MESSAGE = "That activity request is too large.";

function unavailableActivity(message: string): ActivityResult {
  // No counters: a failed read is an explicit state, never a measured zero.
  return { unavailable: true, message, groups: [], generatedAt: new Date().toISOString() };
}

/** Read-only refresh for the in-dialog activity panel after an explicit lookup. */
export async function getActivityAction(input: {
  groupIds?: unknown;
  entityId?: unknown;
}): Promise<ActivityResult> {
  const rawIds = Array.isArray(input?.groupIds) ? input.groupIds : [];
  const entityId = typeof input?.entityId === "string" ? input.entityId : undefined;
  if (
    rawIds.length > MAX_ACTIVITY_IDS ||
    rawIds.some((id) => typeof id === "string" && id.length > MAX_ACTIVITY_ID_CHARS) ||
    (entityId?.length ?? 0) > MAX_ACTIVITY_ID_CHARS
  ) {
    return unavailableActivity(ACTIVITY_INPUT_MESSAGE);
  }

  const groupIds = rawIds.filter((id): id is string => typeof id === "string");
  try {
    const { activityForScope } = await import("@/lib/ai/activity");
    return activityForScope(groupIds, entityId);
  } catch {
    // The durable rows are still visible in Settings and on the saved recipe
    // page. Say the read failed instead of inventing an empty ledger.
    return unavailableActivity("Activity is temporarily unavailable.");
  }
}

/** Pasted CSV used to arrive unbounded — only the framework's 1 MB cap applied. */
const MAX_IMPORT_CSV_CHARS = 400_000;
const MAX_IMPORT_ERRORS = 50;
/** Every row gets a visible review line, so a paste is capped at that size. */
const MAX_IMPORT_ROWS = MAX_IMPORT_ERRORS;

type ImportInputResult =
  | { ok: true; csvText: string; mapping: import("@/lib/importer/inndb").InndbMapping }
  | { ok: false; message: string };

async function parseImportInput(csvText: string, mappingJson?: string): Promise<ImportInputResult> {
  if (typeof csvText !== "string" || csvText.length === 0) {
    return { ok: false, message: "Paste a CSV to import." };
  }
  if (csvText.length > MAX_IMPORT_CSV_CHARS) {
    return { ok: false, message: "That CSV is too large — import it in smaller batches." };
  }
  if (csvText.split(/\r?\n/).length > MAX_IMPORT_ROWS + 1) {
    return { ok: false, message: `That CSV has more than ${MAX_IMPORT_ROWS} rows — import it in smaller batches so every row can be reviewed.` };
  }
  const { DEFAULT_INNDB_MAPPING } = await import("@/lib/importer/inndb");
  let mapping: import("@/lib/importer/inndb").InndbMapping = DEFAULT_INNDB_MAPPING;
  if (mappingJson) {
    if (mappingJson.length > 10_000) {
      return { ok: false, message: "That column mapping is too large." };
    }
    const parsed = JSON.parse(mappingJson);
    // Shape-check before it drives column lookups: unknown keys are
    // ignored downstream, but the name field must be a usable string and
    // `nutrients` must be a small map of known codes. A string there used
    // to be enumerated per row.
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, message: "That column mapping is not valid." };
    }
    for (const key of ["name", "aliases", "category", "code", "defaultCategory", "defaultKind"]) {
      if (parsed[key] !== undefined && typeof parsed[key] !== "string") {
        return { ok: false, message: "That column mapping is not valid." };
      }
    }
    const nutrients = parsed.nutrients;
    if (nutrients !== undefined) {
      const { NUTRIENT_CODES } = await import("@/lib/nutrition/types");
      const codes = new Set<string>(NUTRIENT_CODES);
      if (!nutrients || typeof nutrients !== "object" || Array.isArray(nutrients)) {
        return { ok: false, message: "That column mapping is not valid." };
      }
      const entries = Object.entries(nutrients);
      if (entries.length > 40) {
        return { ok: false, message: "That column mapping has too many nutrients." };
      }
      for (const [column, code] of entries) {
        if (typeof code !== "string" || !codes.has(code)) {
          return { ok: false, message: "That column mapping names an unknown nutrient." };
        }
        if (column.length > 200) {
          return { ok: false, message: "That column mapping is not valid." };
        }
      }
    }
    mapping = parsed as import("@/lib/importer/inndb").InndbMapping;
  }
  return { ok: true, csvText, mapping };
}

export type InndbPreviewActionResult =
  | { ok: true; preview: import("@/lib/importer/inndb").ImportPreview }
  | { ok: false; message: string };

/** Read-only: the importer's per-row verdicts before anything is saved. */
export async function previewInndbAction(
  csvText: string,
  mappingJson?: string,
): Promise<InndbPreviewActionResult> {
  try {
    const input = await parseImportInput(csvText, mappingJson);
    if (!input.ok) return input;
    const { previewInndb } = await import("@/lib/importer/inndb");
    const preview = previewInndb(input.csvText, input.mapping);
    return { ok: true, preview };
  } catch (error) {
    return { ...fail("Could not preview that CSV.", error, "previewInndbAction") };
  }
}

export async function importInndbAction(
  csvText: string,
  mappingJson?: string,
  includeRows?: number[],
): Promise<{ ok: boolean; imported?: number; skipped?: number; errors?: { row: number; name: string; message: string }[]; message?: string }> {
  try {
    const input = await parseImportInput(csvText, mappingJson);
    if (!input.ok) return input;
    const { importInndb } = await import("@/lib/importer/inndb");
    const selected =
      Array.isArray(includeRows) && includeRows.length > 0
        ? includeRows.filter((row) => Number.isInteger(row) && row >= 2 && row <= MAX_IMPORT_ROWS + 1)
        : undefined;
    // An explicit empty selection means "import nothing" and is accepted;
    // only a malformed `includeRows` value falls back to the full preview.
    const result = importInndb(input.csvText, input.mapping, {
      includeRows: Array.isArray(includeRows) ? (selected ?? []) : undefined,
    });
    notifyDataChanged();
    return {
      ok: true,
      imported: result.imported,
      skipped: result.skipped,
      errors: result.errors.slice(0, MAX_IMPORT_ERRORS),
    };
  } catch (error) {
    return { ...fail("Import failed.", error, "importInndbAction") };
  }
}

import { deleteRecipe } from "@/lib/db/recipes";
import { deleteCapturedFood } from "@/lib/db/foods";

export async function deleteRecipeAction(recipeId: string): Promise<{ ok: boolean; outcome?: string; message?: string }> {
  if (!isId(recipeId)) return { ok: false, message: "That recipe no longer exists." };
  const { getRecipe } = await import("@/lib/db/recipes");
  if (!getRecipe(recipeId)) return { ok: false, message: "That recipe no longer exists." };
  const result = deleteRecipe(recipeId);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true, outcome: result.outcome };
}

export async function deleteCapturedFoodAction(foodId: string): Promise<{ ok: boolean; outcome?: string; message?: string }> {
  if (!isId(foodId)) return { ok: false, message: "That food no longer exists." };
  const { getFood } = await import("@/lib/db/foods");
  if (!getFood(foodId)) return { ok: false, message: "That food no longer exists." };
  const result = deleteCapturedFood(foodId);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true, outcome: result.outcome };
}

import { saveGraphDraft } from "@/lib/recipes-v2";
import type { Graph } from "@/lib/nutrition/graph";
import { sanitizeGraph, sanitizeLayout, validateGraphShape, validateLayout } from "@/lib/nutrition/graph-validate";

/**
 * A graph arrives from the client as JSON with no size limit beyond the
 * framework body cap — 1 MB of nodes means a full recompute plus a
 * multi-megabyte snapshot write. `validateGraphShape` bounds the shape
 * (counts, per-node outputs, grams, factors, layout), not just the bytes.
 */
export async function saveGraphAction(input: {
  recipeId?: string | null;
  name: string;
  versionLabel?: string | null;
  instructions: string;
  servings: number | string;
  layout?: Record<string, { x: number; y: number }>;
  graph: Graph;
  mode?: "new-version" | "replace-current";
  replaceVersionId?: string | null;
  /** The user explicitly confirmed overwriting a pinned version. */
  forceReplace?: boolean;
}): Promise<{ ok: boolean; recipeId?: string; message?: string; warning?: string }> {
  try {
    const graphProblem = validateGraphShape(input?.graph);
    if (graphProblem) return { ok: false, message: graphProblem };
    const layoutProblem = validateLayout(input.layout);
    if (layoutProblem) return { ok: false, message: layoutProblem };
    // Validation bounds counts and ranges; this drops any extra keys a
    // caller attached to a node or layout position before they are stored.
    const graph = sanitizeGraph(input.graph);
    const layout = sanitizeLayout(input.layout);
    if (input.mode !== undefined && input.mode !== "new-version" && input.mode !== "replace-current") {
      return { ok: false, message: "Unknown save mode." };
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) return { ok: false, message: "Give the recipe a name." };
    if (name.length > 200) return { ok: false, message: "That recipe name is too long." };
    const versionLabel =
      typeof input.versionLabel === "string" ? input.versionLabel.trim() : null;
    if (versionLabel && versionLabel.length > 120) {
      return { ok: false, message: "That version label is too long." };
    }
    const instructions = typeof input.instructions === "string" ? input.instructions : "";
    if (instructions.length > 20_000) {
      return { ok: false, message: "Those instructions are too long to save." };
    }
    const servings = Number(input.servings);
    if (!Number.isFinite(servings) || servings <= 0 || servings > MAX_SERVINGS) {
      return { ok: false, message: "Servings must be a positive number." };
    }
    const result = saveGraphDraft({
      recipeId: input.recipeId ?? null,
      name,
      versionLabel,
      instructions,
      servings,
      layout,
      graph,
      mode: input.mode,
      replaceVersionId: input.replaceVersionId ?? null,
      forceReplace: input.forceReplace === true,
    });
    if (!result.ok) return { ok: false, message: result.message };
    notifyDataChanged();
    return { ok: true, recipeId: result.recipeId, warning: result.warning };
  } catch (error) {
    return { ...fail("Could not save that recipe.", error, "saveGraphAction") };
  }
}


/**
 * Persist only the canvas layout of the CURRENT version — saving when the
 * recipe content is unchanged must not mint a version and must not ask.
 */
export async function saveGraphLayoutAction(input: {
  recipeId: string;
  versionId?: string | null;
  layout: unknown;
}): Promise<{ ok: boolean; message?: string }> {
  try {
    const recipeId = typeof input?.recipeId === "string" ? input.recipeId : "";
    if (!recipeId) return { ok: false, message: "No recipe selected." };
    const layoutProblem = validateLayout(input.layout);
    if (layoutProblem) return { ok: false, message: layoutProblem };
    const layout = sanitizeLayout(input.layout) ?? {};
    const { getRecipe, getVersionOwner, writeVersionLayout } = await import("@/lib/db/recipes");
    const recipe = getRecipe(recipeId);
    if (!recipe?.summary.currentVersionId) return { ok: false, message: "This recipe has no version yet." };
    // Layout belongs to the current version only. A caller-supplied id must
    // not let a stale snapshot be rewritten in place.
    const versionId = recipe.summary.currentVersionId;
    if (getVersionOwner(versionId) !== recipeId) {
      return { ok: false, message: "That version does not belong to this recipe." };
    }
    writeVersionLayout(versionId, layout);
    notifyDataChanged();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: publicError("Could not save the layout.", error, "saveGraphLayoutAction") };
  }
}

import { clearEstimateCache, estimateNodeDeltas, type NodeEstimate } from "@/lib/ai/estimate";

export async function estimateNodeDeltasAction(input: {
  operation: string;
  qualifier?: string | null;
  inputs: { name: string; grams: number; kcalPer100g: number | null }[];
  note?: string;
}): Promise<{ ok: boolean; estimate?: NodeEstimate; message?: string }> {
  const { isAiEnabled, getAiConfig } = await import("@/lib/ai/client");
  if (!isAiEnabled()) return { ok: false, message: "AI is turned off in Settings." };
  try {
    const limited = await aiThrottle("estimate", 30);
    if (limited) return { ok: false, message: limited };
    if (!Array.isArray(input?.inputs) || input.inputs.length > 60) {
      return { ok: false, message: "That step has too many ingredients to estimate." };
    }
    if (typeof input.operation !== "string" || input.operation.length > 60) {
      return { ok: false, message: "That step name is not valid." };
    }
    // Validate each item, not just the array count: unbounded strings and
    // non-numeric grams produced `NaN g` in prompts and collided on the same
    // cache fingerprint (A2-06).
    for (const item of input.inputs) {
      if (
        !item ||
        typeof item.name !== "string" ||
        item.name.trim().length === 0 ||
        item.name.length > 200 ||
        typeof item.grams !== "number" ||
        !Number.isFinite(item.grams) ||
        item.grams <= 0 ||
        item.grams > MAX_GRAMS ||
        !(
          item.kcalPer100g === null ||
          (typeof item.kcalPer100g === "number" &&
            Number.isFinite(item.kcalPer100g) &&
            item.kcalPer100g >= 0 &&
            item.kcalPer100g <= 1000)
        )
      ) {
        return { ok: false, message: "That step has an invalid ingredient." };
      }
    }
    if (
      (input.qualifier != null &&
        (typeof input.qualifier !== "string" || input.qualifier.length > 200)) ||
      (input.note != null && (typeof input.note !== "string" || input.note.length > 1000))
    ) {
      return { ok: false, message: "That step has invalid details." };
    }
    const config = getAiConfig();
    if (!(await import("@/lib/ai/secrets")).hasKey(config.provider)) {
      return { ok: false, message: "No key configured. Add one in Settings." };
    }
    const estimate = await estimateNodeDeltas(input);
    return { ok: true, estimate };
  } catch (error) {
    return { ...fail("Estimation failed.", error, "estimateNodeDeltasAction") };
  }
}

import { convertAllLegacyRecipes } from "@/lib/legacy-convert";

export async function convertAllRecipesToV2Action(): Promise<{ ok: boolean; converted?: number; skipped?: number; errors?: { name: string; message: string }[]; message?: string }> {
  try {
    const limited = await aiThrottle("convert", 2, 300_000);
    if (limited) return { ok: false, message: limited };
    const result = convertAllLegacyRecipes();
    notifyDataChanged();
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, message: publicError("Conversion failed.", error) };
  }
}

import { planRecipeFromPrompt, materializeRecipe, type RecipePlan } from "@/lib/ai-generate-recipe";
import type { PlanFoodResolution } from "@/lib/ai/food-resolve";
import { collectPlanFoodOptions, type PlanFoodReview, type PlanFoodSelection } from "@/lib/ai/plan-food-options";
import type { ActivityDashboard, ActivityResult } from "@/lib/ai/activity";

export async function previewRecipeFromPromptAction(
  input: {
    prompt: string;
    recipeId?: string | null;
    /** A photo of a recipe card or dish the request should use. */
    images?: unknown;
    /**
     * Live canvas context — unsaved edits included. When present, the model
     * sees the canvas as it is, not the last-saved snapshot. Falls back to
     * `recipeId` when absent or invalid.
     */
    context?: {
      name?: string | null;
      servings?: number | null;
      instructions?: string | null;
      graph?: unknown;
    } | null;
  },
): Promise<{
  ok: boolean;
  plan?: RecipePlan;
  resolutions?: PlanFoodResolution[];
  reviews?: PlanFoodReview[];
  savedFoods?: Food[];
  activity?: ActivityDashboard;
  message?: string;
}> {
  const prompt = typeof input?.prompt === "string" ? input.prompt : "";
  if (prompt.length > 8_000) {
    return { ok: false, message: "Keep the request under 8,000 characters." };
  }
  const parsed = parseImageParts(input?.images, "plan");
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const images = parsed.images;

  if (!prompt.trim() && images.length === 0) {
    return { ok: false, message: "Ask for a dish or attach a photo." };
  }
  try {
    const limited = await aiThrottle("plan", 10);
    if (limited) return { ok: false, message: limited };
    let existing;
    if (input.context?.graph) {
      const { validateGraphShape, sanitizeGraph } = await import("@/lib/nutrition/graph-validate");
      const shapeError = validateGraphShape(input.context.graph);
      if (!shapeError) {
        const sanitized = sanitizeGraph(input.context.graph);
        // An empty canvas is a create prompt, not an edit prompt.
        if (sanitized.nodes.length > 0) {
          const servings = Number(input.context.servings);
          existing = {
            name: String(input.context.name ?? "this recipe").slice(0, 200),
            servings: Number.isFinite(servings) && servings > 0 ? Math.min(servings, 50) : 1,
            instructions: String(input.context.instructions ?? "").slice(0, 4000),
            graph: sanitized,
          };
        }
      }
    }
    if (!existing && input.recipeId) {
      const { getVersion } = await import("@/lib/db/recipes");
      const { getRecipe } = await import("@/lib/db/recipes");
      const recipe = getRecipe(input.recipeId);
      const version = recipe?.summary.currentVersionId ? getVersion(recipe.summary.currentVersionId) : undefined;
      if (version) {
        const snap = version.snapshot as unknown as { graph?: unknown };
        existing = {
          name: version.recipeName,
          servings: version.servings,
          instructions: version.instructions,
          graph: snap.graph ?? null,
        };
      }
    }
    const plan = await planRecipeFromPrompt(prompt, existing, images.length ? images : undefined);
    const { listFoods } = await import("@/lib/db/foods");
    // Preview is read-only and offline: it compares the plan against the
    // user's own foods only. USDA search happens only when the user asks.
    const { reviews, resolutions, savedFoods } = collectPlanFoodOptions(plan, listFoods());
    // The plan's call rows are already durable. Return their readable view so
    // the review dialog can explain the one AI call made before this point.
    const { activityForGroups } = await import("@/lib/ai/activity");
    const activity = activityForGroups(plan.activityGroupId ? [plan.activityGroupId] : []);
    return { ok: true, plan, resolutions, reviews, savedFoods, activity };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not plan that recipe.", error, "previewRecipeFromPromptAction"),
    };
  }
}

export async function createRecipeFromPlanAction(
  input: RecipePlan & {
    recipeId?: string | null;
    mode?: "new-version" | "replace-current";
    replaceVersionId?: string | null;
    /**
     * The user's explicit ingredient choices from the preview dialog. Always
     * supplied by the UI; an empty array means every ingredient was an exact
     * saved-food match. Omission is rejected so no caller can reach a second,
     * automatic USDA resolution path.
     */
    reviewed: PlanFoodSelection[];
    /** Fill missing ingredient nutrition with AI after the save (default: true). */
    fillMissingNutrition?: boolean;
    /**
     * Restrict that fill to these nutrient codes (checked against the
     * allowed set here).
     * Omitted = every unknown nutrient; empty array = fill nothing.
     */
    fillNutrientCodes?: string[] | null;
  },
): Promise<{ ok: boolean; recipeId?: string; message?: string }> {
  try {
    const limited = await aiThrottle("materialize", 10);
    if (limited) return { ok: false, message: limited };
    // The plan arrives from the client here, fully attacker-controlled:
    // validate its shape (operations, weights, servings, step count)
    // before it can become a stored graph.
    const { validateRecipePlan } = await import("@/lib/ai-generate-recipe");
    const valid = validateRecipePlan(input);
    if (!valid.ok) return { ok: false, message: valid.message };

    if (input.mode !== undefined && input.mode !== "new-version" && input.mode !== "replace-current") {
      return { ok: false, message: "Unknown save mode." };
    }
    if (input.recipeId != null && typeof input.recipeId !== "string") {
      return { ok: false, message: "That recipe id is not valid." };
    }
    if (input.replaceVersionId != null && typeof input.replaceVersionId !== "string") {
      return { ok: false, message: "That version id is not valid." };
    }
    if (!Array.isArray(input.reviewed)) {
      return { ok: false, message: "Review the ingredients before saving." };
    }

    const base = valid.plan;
    const saved = await materializeRecipe(base, input.recipeId ?? undefined, {
      mode: input.mode,
      replaceVersionId: input.replaceVersionId ?? null,
      reviewed: input.reviewed,
      createdBy: await getActivePersonId(),
      activityGroupId:
        typeof input.activityGroupId === "string" && input.activityGroupId.length < 200
          ? input.activityGroupId
          : undefined,
    });
    const { recipeId, fillTargets } = saved;
    // The plan call happened before a recipe id existed. Attach it to the
    // saved recipe so its page can show the complete, honest call history.
    if (typeof input.activityGroupId === "string" && input.activityGroupId.length < 200) {
      try {
        db.prepare(
          `UPDATE ai_calls SET entity_type = 'recipe', entity_id = ?
            WHERE request_group_id = ? AND (entity_type IS NULL OR entity_type = 'preview')`,
        ).run(recipeId, input.activityGroupId);
        db.prepare(
          `UPDATE usda_calls SET entity_type = 'recipe', entity_id = ?
            WHERE request_group_id = ?`,
        ).run(recipeId, input.activityGroupId);
      } catch {
        /* the ledger row stays usable from Settings even if relinking fails */
      }
    }
    notifyDataChanged();
    if (input.recipeId) notifyDataChanged();

    // Nutrition fill is one LLM call per unknown ingredient — slow, and
    // non-essential to the save itself. Schedule it after the response so
    // the recipe (and the button) never wait on the model. Failures are
    // non-fatal: foods stay unknown and can be filled from Foods later.
    if (input.fillMissingNutrition !== false && fillTargets.length > 0) {
      const { sanitizeNutrientCodes } = await import("@/lib/ai/estimate-food");
      const nutrientCodes =
        input.fillNutrientCodes == null ? undefined : sanitizeNutrientCodes(input.fillNutrientCodes);
      if (nutrientCodes !== undefined && nutrientCodes.length === 0) {
        // Explicit empty selection — the user chose to fill nothing.
      } else {
        // Do not make the save wait on one model call per unknown ingredient.
        // The browser has no `after()`, so the promise runs detached and
        // refreshes the pages when it settles.
        void (async () => {
          try {
            const { fillAllWithAi } = await import("@/lib/ai/estimate-food");
            await fillAllWithAi({ foodIds: fillTargets, nutrientCodes, recipeId });
          } catch {
            /* nutrition stayed as-is */
          }
          notifyDataChanged();
        })();
      }
    }

    return { ok: true, recipeId };
  } catch (error) {
    return {
      ok: false,
      message: publicError("Could not create the recipe.", error),
    };
  }
}

import { addRecipeEntry as addRecipeDiaryEntry } from "@/lib/db/entries";
import { listRecipeOptions } from "@/lib/db/recipes";

export async function addRecipeEntryAction(input: {
  recipeVersionId: string;
  servings: number;
  /** The diary day being viewed; omitted means today. */
  day?: string;
}): Promise<AddResult> {
  const personId = await getActivePersonId();
  if (!isId(input?.recipeVersionId)) {
    return { ok: false, message: "That recipe version no longer exists." };
  }
  const version = getVersion(input.recipeVersionId);
  if (!version) return { ok: false, message: "That recipe version no longer exists." };

  const servings = Number(input.servings);
  if (!Number.isFinite(servings) || servings <= 0) {
    return { ok: false, message: "Servings must be a positive number." };
  }
  if (servings > MAX_SERVINGS) {
    return { ok: false, message: `Servings must be ${MAX_SERVINGS} or fewer.` };
  }

  // Grams are a convenience for display (per-serving input mass).
  const snapshot = version.snapshot as unknown as { inputGrams?: number };
  const perServing = input.servings === 0 ? 1 : snapshot.inputGrams ? snapshot.inputGrams / version.servings : 0;
  const totalGrams = Number.isFinite(perServing * servings) ? perServing * servings : 0;
  const day = input.day == null ? today() : input.day;
  if (!isDay(day)) {
    return { ok: false, message: "That day is not valid." };
  }

  addRecipeDiaryEntry(personId, {
    recipeVersionId: input.recipeVersionId,
    servings,
    grams: totalGrams,
    amount: servings,
    unit: "serving",
    day,
  });

  notifyDataChanged();
  return { ok: true };
}

import { deleteVersion, getVersion as getVersionForDelete } from "@/lib/db/recipes";

export async function deleteRecipeVersionAction(input: {
  recipeId: string;
  versionId: string;
}): Promise<{ ok: boolean; message?: string }> {
  const version = getVersionForDelete(input.versionId);
  if (!version) return { ok: false, message: "That version no longer exists." };
  if (version.recipeId !== input.recipeId) {
    return { ok: false, message: "That version does not belong to this recipe." };
  }
  const result = deleteVersion(input.versionId);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true };
}

import { promoteVersion } from "@/lib/db/recipes";

export async function makeCurrentRecipeVersionAction(input: {
  recipeId: string;
  versionId: string;
}): Promise<{ ok: boolean; message?: string }> {
  const result = promoteVersion(input.recipeId, input.versionId);
  if (!result.ok) return { ok: false, message: result.message };
  notifyDataChanged();
  return { ok: true };
}

import { fillEstimatedCapturedFood } from "@/lib/db/foods";
import { listFoods } from "@/lib/db/foods";
import { getMasterPrompt, setMasterPrompt, resetMasterPrompt, getTargetRules, setTargetRules, resetTargetRules } from "@/lib/db/settings";
import { DEFAULT_TARGET_RULES, type TargetRules } from "@/lib/targets";
import { DEFAULT_MASTER_PROMPT } from "@/lib/ai/master-prompt";
import { estimateNutrients } from "@/lib/ai/estimate-food";

export async function estimateFoodNutrientsAction(
  foodId: string,
  nutrientCodes?: string[],
): Promise<{
  ok: boolean;
  filled?: number;
  missing?: number;
  total?: number;
  message?: string;
  /** The just-recorded attempt(s), so the button can show details immediately. */
  activity?: ActivityDashboard;
}> {
  const { isAiEnabled, getAiConfig } = await import("@/lib/ai/client");
  if (!isAiEnabled()) {
    return { ok: false, message: "AI is turned off in Settings." };
  }
  const { hasKey } = await import("@/lib/ai/secrets");
  const config = getAiConfig();
  if (!hasKey(config.provider)) {
    return { ok: false, message: "No AI key configured. Add one in Settings." };
  }
  const { sanitizeNutrientCodes } = await import("@/lib/ai/estimate-food");
  const codes = nutrientCodes === undefined ? undefined : sanitizeNutrientCodes(nutrientCodes);
  if (codes !== undefined && codes.length === 0) {
    return { ok: false, message: "Select at least one nutrient to estimate." };
  }

  const limited = await aiThrottle("estimate-food", 20);
  if (limited) return { ok: false, message: limited };

  const food = getFood(foodId);
  if (!food) return { ok: false, message: "That food no longer exists." };
  if (!food.source) {
    return { ok: false, message: "Built-in reference foods are not editable — capture your own copy first." };
  }

  // Refresh captured state from the DB so concurrent edits don't re-estimate.
  const fresh = listFoods().find((candidate) => candidate.id === foodId);
  const target = fresh ?? food;

  try {
    const groupId = crypto.randomUUID();
    const estimate = await estimateNutrients(target, {
      masterPrompt: getMasterPrompt(),
      codes: codes ? new Set(codes) : undefined,
      groupId,
    });
    const { activityForScope } = await import("@/lib/ai/activity");
    const activity = activityForScope([groupId], foodId);
    if (estimate.fills.length === 0) {
      return {
        ok: true,
        filled: 0,
        missing: 0,
        total: 0,
        activity,
        message: codes
          ? "Nothing you selected is missing — the known values stay as they are."
          : "Every nutrient is filled in, or the model had nothing confident to add.",
      };
    }
    const result = fillEstimatedCapturedFood(foodId, estimate.fills.map((fill) => ({
      code: fill.code,
      amount: fill.amount,
      confidence: fill.confidence,
      reason: fill.reason,
      model: estimate.model,
    })));
    notifyDataChanged();
    return {
      ok: true,
      filled: result.filled,
      total: estimate.fills.length,
      activity,
      message:
        estimate.fills.length === result.filled
          ? `Filled ${result.filled} unknown nutrient${result.filled === 1 ? "" : "s"} with AI estimates.`
          : `Filled ${result.filled} of ${estimate.fills.length} — the rest were already filled.`,
    };
  } catch (error) {
    return {
      ok: false,
      message: publicError("The estimate failed.", error),
    };
  }
}

/**
 * Preview-only AI estimate for one ingredient of an AI recipe plan.
 *
 * It returns a proposed food record; it writes no food and no recipe. The
 * values are tagged `estimated` on the way back, and `materializeRecipe`
 * keeps that provenance when the user confirms. This is the per-row fourth
 * choice next to saved food, USDA and manual entry — not a silent rewrite of
 * anything already in the library.
 */
export async function estimatePlanFoodAction(input: {
  name: string;
  aliases?: unknown;
  /** Server-issued planning group; per-row attempts join it for live activity. */
  activityGroupId?: unknown;
}): Promise<{
  ok: boolean;
  proposal?: CapturedFoodInput;
  notes?: string;
  filled?: number;
  message?: string;
}> {
  try {
    const name = typeof input?.name === "string" ? input.name.trim().slice(0, 80) : "";
    if (!name) return { ok: false, message: "Name the ingredient first." };
    const activityGroupId =
      typeof input?.activityGroupId === "string" && input.activityGroupId.length <= 200
        ? input.activityGroupId
        : undefined;
    const { boundedAliases } = await import("@/lib/ai/food-resolve");
    const aliases = boundedAliases(input?.aliases, name);

    const { isAiEnabled, getAiConfig } = await import("@/lib/ai/client");
    if (!isAiEnabled()) return { ok: false, message: "AI is turned off in Settings." };
    const { hasKey } = await import("@/lib/ai/secrets");
    const config = getAiConfig();
    if (!hasKey(config.provider)) {
      return { ok: false, message: "No AI key configured. Add one in Settings." };
    }
    const limited = await aiThrottle("estimate-plan-food", 20);
    if (limited) return { ok: false, message: limited };

    const provisional = prepareCapturedFood({ ...provisionalFoodInput(name), aliases });
    if (!provisional.ok) return { ok: false, message: provisional.message };

    // `estimateNutrients` works on the full Food shape. This is a preview
    // object only: it has a synthetic id and is never written to the library.
    const target = capturedFoodToFood({ ...provisional.food, id: "ai-plan-preview" });
    const estimate = await estimateNutrients(target, {
      masterPrompt: getMasterPrompt(),
      purpose: "ingredient-estimate-preview",
      target: { type: "preview", id: "ai-plan-preview" },
      groupId: activityGroupId,
    });
    if (estimate.fills.length === 0) {
      return {
        ok: true,
        filled: 0,
        message: "The AI had nothing confident to add for this ingredient — enter values yourself instead.",
      };
    }
    const nutrients: Partial<Record<NutrientCode, number>> = {};
    const estimatedNotes: Partial<Record<NutrientCode, string>> = {};
    for (const fill of estimate.fills) {
      nutrients[fill.code] = fill.amount;
      // Keep the model's own reason with the number. The draft is edited by
      // the user, but this note is provenance, never a source of values.
      estimatedNotes[fill.code] = `[${fill.confidence}] ${fill.reason}`.trim().slice(0, 300);
    }
    return {
      ok: true,
      filled: estimate.fills.length,
      notes: estimate.notes,
      proposal: {
        ...provisionalFoodInput(name),
        aliases,
        source: "ai-generated",
        nutrients,
        estimated: estimate.fills.map((fill) => fill.code),
        estimatedNotes,
      },
    };
  } catch (error) {
    return {
      ok: false,
      message: publicError("The estimate failed.", error, "estimatePlanFoodAction"),
    };
  }
}

export interface PlanFoodRetryRequest {
  /** Stable review row key; the save path derives it from `name` before trusting prior context. */
  key: string;
  name: string;
  note?: string;
  images?: unknown;
  activityGroupId?: string;
  prior?: {
    origin?: unknown;
    values?: unknown;
    notes?: unknown;
    groupId?: unknown;
    model?: unknown;
  };
  codes?: unknown;
}

export interface PlanFoodRetryResult {
  ok: boolean;
  key: string;
  proposal?: CapturedFoodInput;
  values?: import("@/lib/ai/estimate-food").ProposedNutrient[];
  notes?: string;
  filled?: number;
  model?: string;
  priorUsed: {
    origin: "plan-ai" | "retry-ai" | "none";
    codes: NutrientCode[];
    note: boolean;
    images: number;
  };
  activity?: ActivityDashboard;
  message?: string;
}

/**
 * Explicit, bounded retry for ONE review row.
 *
 * This is an adapter over `estimateNutrients`, not a second estimator: a
 * correction note and optional photo can reuse the earlier plan proposal as
 * context, but only when the row really came from that plan. Every retry is
 * one counted call in the planning group and returns a preview only.
 */
export async function retryPlanFoodAction(
  input: PlanFoodRetryRequest,
): Promise<PlanFoodRetryResult> {
  const key = typeof input?.key === "string" ? input.key.trim().toLowerCase().slice(0, 200) : "";
  const name = typeof input?.name === "string" ? input.name.trim().slice(0, 80) : "";
  const empty: PlanFoodRetryResult["priorUsed"] = { origin: "none", codes: [], note: false, images: 0 };
  if (!key || !name) {
    return { ok: false, key, priorUsed: empty, message: "Name the ingredient first." };
  }
  const rawNote = typeof input.note === "string" ? input.note.trim() : "";
  if (rawNote.length > 1000) {
    return { ok: false, key, priorUsed: empty, message: "Keep the correction under 1,000 characters." };
  }
  const note = cleanNote(rawNote);
  const parsed = parseImageParts(input.images, "plan");
  if (!parsed.ok) {
    return { ok: false, key, priorUsed: empty, message: parsed.message };
  }
  // A note or photo is useful context for a revision, not a toll gate: the
  // first AI estimate for a saved/blank row may be text-only, and later
  // retries may repeat with or without extra detail.
  try {
    const { isAiEnabled, getAiConfig } = await import("@/lib/ai/client");
    if (!isAiEnabled()) return { ok: false, key, priorUsed: empty, message: "AI is turned off in Settings." };
    const { hasKey } = await import("@/lib/ai/secrets");
    if (!hasKey(getAiConfig().provider)) {
      return { ok: false, key, priorUsed: empty, message: "No AI key configured. Add one in Settings." };
    }
    const limited = await aiThrottle("ingredient-revision", 20);
    if (limited) return { ok: false, key, priorUsed: empty, message: limited };

    const { sanitizeNutrientCodes, validateProposedNutrients } = await import("@/lib/ai/estimate-food");
    const codes = input.codes === undefined ? undefined : sanitizeNutrientCodes(input.codes);
    if (codes !== undefined && codes.length === 0) {
      return { ok: false, key, priorUsed: empty, message: "Select at least one nutrient to revise." };
    }

    // A client can echo any `prior` it likes. Treat it as AI-origin only when
    // its origin claim, key and name agree; otherwise the values are discarded
    // before they reach either the prompt or the durable call context.
    const prior = input.prior && typeof input.prior === "object" && !Array.isArray(input.prior)
      ? input.prior
      : undefined;
    const aiOriginClaim =
      (prior?.origin === "plan-ai" || prior?.origin === "retry-ai") &&
      key === name.toLowerCase().replace(/\s+/g, " ")
        ? (prior.origin as "plan-ai" | "retry-ai")
        : null;
    const priorValues = aiOriginClaim
      ? validateProposedNutrients(prior?.values, { requireReason: false })
      : [];
    const priorOrigin: "plan-ai" | "retry-ai" | "none" =
      priorValues.length > 0 && aiOriginClaim ? aiOriginClaim : "none";
    const priorNotes = typeof prior?.notes === "string" ? prior.notes.trim().slice(0, 500) : "";
    const activityGroupId =
      typeof input.activityGroupId === "string" && input.activityGroupId.length <= 200
        ? input.activityGroupId
        : undefined;
    const provisional = prepareCapturedFood({ ...provisionalFoodInput(name), aliases: [] });
    if (!provisional.ok) {
      return { ok: false, key, priorUsed: empty, message: provisional.message };
    }
    // Prior values are CONTEXT, not known nutrients: the target stays empty so
    // the model is free to revise them instead of being blocked from doing so.
    const target = capturedFoodToFood({ ...provisional.food, id: "ai-revision-preview" });
    const estimate = await estimateNutrients(target, {
      masterPrompt: getMasterPrompt(),
      purpose: "ingredient-revision",
      target: { type: "preview", id: "ai-revision-preview" },
      groupId: activityGroupId,
      codes: codes ? new Set(codes) : undefined,
      images: parsed.images.length ? parsed.images : undefined,
      prior: {
        origin: priorOrigin,
        values: priorValues,
        ...(priorNotes ? { notes: priorNotes } : {}),
        ...(note ? { note } : {}),
        imageCount: parsed.images.length,
      },
      context: {
        kind: "plan-revision",
        ...(note ? { note } : {}),
        priorOrigin,
        priorValues: priorValues.map((value) => ({
          code: value.code,
          amountPer100g: value.amountPer100g,
          confidence: value.confidence,
        })),
        ...(parsed.images.length ? { imageCount: parsed.images.length } : {}),
      },
    });

    const values = estimate.fills.map((fill) => ({
      code: fill.code,
      amountPer100g: fill.amount,
      confidence: fill.confidence,
      reason: fill.reason,
    }));
    const { activityForScope } = await import("@/lib/ai/activity");
    const activity = activityForScope(activityGroupId ? [activityGroupId] : []);
    const priorUsed: PlanFoodRetryResult["priorUsed"] = {
      origin: priorOrigin,
      codes: values.map((value) => value.code as NutrientCode),
      note: !!note,
      images: parsed.images.length,
    };
    if (values.length === 0) {
      return {
        ok: true,
        key,
        values,
        notes: estimate.notes,
        filled: 0,
        model: estimate.model,
        priorUsed,
        activity,
        message: "The AI had nothing confident to add — enter the values yourself instead.",
      };
    }
    const nutrients: Partial<Record<NutrientCode, number>> = {};
    const estimatedNotes: Partial<Record<NutrientCode, string>> = {};
    for (const value of values) {
      nutrients[value.code] = value.amountPer100g;
      estimatedNotes[value.code] = `[${value.confidence}] ${value.reason}`.trim().slice(0, 300);
    }
    return {
      ok: true,
      key,
      values,
      notes: estimate.notes,
      filled: values.length,
      model: estimate.model,
      priorUsed,
      activity,
      proposal: {
        ...provisionalFoodInput(name),
        source: "ai-generated",
        nutrients,
        estimated: values.map((value) => value.code),
        estimatedNotes,
      },
    };
  } catch (error) {
    return {
      ok: false,
      key,
      priorUsed: empty,
      message: publicError("The revision failed.", error, "retryPlanFoodAction"),
    };
  }
}

export async function saveMasterPromptAction(
  value: string,
): Promise<{ ok: boolean; message?: string }> {
  if (typeof value !== "string") {
    return { ok: false, message: "That prompt is not valid." };
  }
  const trimmed = value.trim();
  if (trimmed.length > 2000) {
    return { ok: false, message: "Keep it under 2,000 characters." };
  }
  setMasterPrompt(trimmed ? trimmed : DEFAULT_MASTER_PROMPT);
  // Cached reasons/factors were authored under the previous instructions.
  clearEstimateCache();
  notifyDataChanged();
  return { ok: true };
}

export async function resetMasterPromptAction(): Promise<{ ok: boolean }> {
  resetMasterPrompt();
  clearEstimateCache();
  notifyDataChanged();
  return { ok: true };
}

/**
 * Save the colour thresholds and per-nutrient overrides.
 *
 * The payload is user content, so it is parsed rather than trusted:
 * unknown nutrient codes are dropped, percentages are clamped, and red is
 * kept at or above amber. Returning the normalized rules lets the panel
 * show what was actually stored instead of what was typed.
 */
export async function saveTargetRulesAction(
  input: unknown,
  expectedPersonId?: string,
): Promise<{ ok: boolean; message?: string; rules?: TargetRules }> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, message: "Those thresholds are not valid." };
  }

  const person = await getActivePerson();
  try {
    assertExpectedPerson(expectedPersonId, person);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Review this form and submit it again.",
    };
  }

  const rules = setTargetRules(person.id, input);
  notifyDataChanged();
  return { ok: true, rules };
}

export async function resetTargetRulesAction(
  expectedPersonId?: string,
): Promise<{ ok: boolean; message?: string; rules: TargetRules }> {
  const person = await getActivePerson();
  try {
    assertExpectedPerson(expectedPersonId, person);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Review this form and submit it again.",
      rules: DEFAULT_TARGET_RULES,
    };
  }

  resetTargetRules(person.id);
  notifyDataChanged();
  return { ok: true, rules: DEFAULT_TARGET_RULES };
}

/* -------------------------------------------------------------- people */

export interface PersonActionResult {
  ok: boolean;
  message?: string;
  personId?: string;
}

/**
 * Person roster or scope changed. Bump the client store so every mounted page
 * re-reads the database; unlike the old server actions there is no path cache
 * to invalidate.
 */
function revalidatePeople(): void {
  notifyDataChanged();
}

/**
 * Switch the active person.
 *
 * The id is a roster pointer, not a credential: it is validated against the
 * active people and written to browser-local storage. The redirect/refresh is
 * the caller's job so the switcher can stay on the page it is on.
 */
export async function switchPersonAction(personId: string): Promise<PersonActionResult> {
  try {
    const person = getPerson(personId);
    if (!person || person.archivedAt) {
      return { ok: false, message: "That person is not available." };
    }
    await setActivePerson(person.id);
    revalidatePeople();
    return { ok: true, personId: person.id };
  } catch (error) {
    return fail("Could not switch people.", error, "switchPerson");
  }
}

/**
 * Add a person with their own body profile.
 *
 * The body fields are validated by the same `parseProfile` the profile page
 * uses. "Copy targets from" copies only that person's status thresholds and
 * per-nutrient overrides, never their diary, plans, profile or pinned
 * amounts. The new person becomes active so the next screen is theirs.
 */
export async function createPersonAction(formData: FormData): Promise<PersonActionResult> {
  try {
    const displayName = String(formData.get("displayName") ?? "");
    const parsed = parseProfile({
      sex: formData.get("sex"),
      ageYears: formData.get("ageYears"),
      heightCm: formData.get("heightCm"),
      weightKg: formData.get("weightKg"),
      activity: formData.get("activity"),
      goal: formData.get("goal"),
      bodyFatPercent: formData.get("bodyFatPercent"),
      pace: formData.get("pace"),
      targetWeightKg: formData.get("targetWeightKg"),
      targetEnergyKcal: formData.get("targetEnergyKcal"),
    });
    if (!parsed.ok) return { ok: false, message: parsed.message };

    const copyFromRaw = formData.get("copyTargetsFrom");
    const copyFrom =
      typeof copyFromRaw === "string" && copyFromRaw.trim() !== "" ? copyFromRaw : null;
    if (copyFrom && !getPerson(copyFrom)) {
      return { ok: false, message: "The person to copy thresholds from no longer exists." };
    }

    const person = createPerson({ displayName });
    saveProfile(person.id, parsed.profile);
    if (copyFrom) setTargetRules(person.id, getTargetRules(copyFrom));

    await setActivePerson(person.id);
    revalidatePeople();
    return { ok: true, personId: person.id };
  } catch (error) {
    return fail("Could not add that person.", error, "createPerson");
  }
}

export async function renamePersonAction(
  personId: string,
  displayName: string,
): Promise<PersonActionResult> {
  try {
    const person = updatePerson(personId, { displayName });
    revalidatePeople();
    return { ok: true, personId: person.id };
  } catch (error) {
    return fail("Could not rename that person.", error, "renamePerson");
  }
}

export async function archivePersonAction(personId: string): Promise<PersonActionResult> {
  try {
    archivePerson(personId);
    revalidatePeople();
    return { ok: true, personId };
  } catch (error) {
    return fail("Could not deactivate that person.", error, "archivePerson");
  }
}

export async function unarchivePersonAction(personId: string): Promise<PersonActionResult> {
  try {
    unarchivePerson(personId);
    revalidatePeople();
    return { ok: true, personId };
  } catch (error) {
    return fail("Could not reactivate that person.", error, "unarchivePerson");
  }
}

/** Hard delete. The panel's two-step confirmation is the guard, not a token. */
export async function deletePersonAction(personId: string): Promise<PersonActionResult> {
  try {
    deletePerson(personId);
    revalidatePeople();
    return { ok: true, personId };
  } catch (error) {
    // The last-person and last-active rules are user-facing refusals, not
    // driver failures, so they keep their sentence.
    if (error instanceof Error && /last (active )?person/i.test(error.message)) {
      return { ok: false, message: error.message };
    }
    return fail("Could not delete that person.", error, "deletePerson");
  }
}

import {
  getPurgePreview,
  purgeCategories,
  purgeData,
  type PurgeBlocker,
  type PurgeCategoryId,
  type PurgePreview,
  type PurgeScope,
} from "@/lib/db/purge";

export type PurgeActionResult =
  | {
      ok: true;
      deleted: Partial<Record<PurgeCategoryId, number>>;
      filesRemoved: number;
      warnings: string[];
      preview: PurgePreview;
    }
  | {
      ok: false;
      message: string;
      blocked?: PurgeCategoryId[];
      blockers?: PurgeBlocker[];
      preview: PurgePreview;
    };

function isPurgeScope(value: unknown): value is PurgeScope {
  return value === "person" || value === "household";
}

/**
 * A preview is always part of the reply, even when the database is locked or
 * corrupt enough that the read itself fails. The panel can then show a fixed
 * message instead of throwing while trying to render its own error. The
 * zeroed categories are scaffolding; `unavailable` is what makes them honest.
 */
function safePurgePreview(
  scope: PurgeScope,
  personId: string | null,
  personName: string | null = null,
): PurgePreview {
  try {
    return getPurgePreview(scope, personId);
  } catch {
    return {
      scope,
      personId: scope === "person" ? personId : null,
      personName: scope === "person" ? personName : null,
      categories: purgeCategories(scope).map((spec) => ({
        id: spec.id,
        label: spec.label,
        unit: spec.unit,
        description: spec.description,
        count: 0,
        blockers: [],
      })),
      unavailable: true,
      message: "Counts unavailable — try again.",
    };
  }
}

/**
 * Re-read a preview for the scope the panel is showing.
 *
 * The active person always comes from the cookie, never from the client: a
 * person is a filter, not a credential, but the action still does not accept
 * a caller-chosen id for a destructive read.
 */
export async function purgePreviewAction(scope: PurgeScope): Promise<PurgePreview> {
  if (!isPurgeScope(scope) || scope === "household") {
    return safePurgePreview("household", null);
  }
  const person = await getActivePerson();
  return safePurgePreview("person", person.id, person.displayName);
}

/**
 * Delete selected categories of user data.
 *
 * The scope decides which category ids are legal, and `purgeData` rejects an
 * unknown one instead of guessing. For a person purge the person is the
 * active person resolved from the cookie; the client never names whose data
 * to delete. Everything else the action does is containment: a shape check
 * before the database is touched, a small rate limit, a catch that turns a
 * low-level failure into a fixed sentence, and a fresh preview in every reply
 * so the panel never shows counts from before the delete.
 *
 * There is no confirmation token here. The UI's two-step flow is a guard
 * against a mis-click, not an authorisation: this app has one user, and the
 * gate in `proxy.ts` decides whether the request reaches the app at all.
 */
export async function purgeDataAction(
  scope: PurgeScope,
  categories: string[],
): Promise<PurgeActionResult> {
  if (!isPurgeScope(scope)) {
    return {
      ok: false,
      message: "That deletion scope is not recognised.",
      preview: safePurgePreview("household", null),
    };
  }

  const person = scope === "person" ? await getActivePerson() : null;
  const personId = person?.id ?? null;
  const personName = person?.displayName ?? null;
  const preview = safePurgePreview(scope, personId, personName);

  // A caller that cannot read the counts must not be able to delete anyway.
  // The UI disables the button in this state; the action is the real boundary.
  if (preview.unavailable) {
    return {
      ok: false,
      message: preview.message ?? "Counts unavailable — try again.",
      preview,
    };
  }

  // Validate before charging the bucket: a malformed request from the UI
  // should not lock the legitimate user out of their own delete button.
  if (!Array.isArray(categories) || categories.length > purgeCategories(scope).length) {
    return {
      ok: false,
      message: "That deletion request is not valid.",
      preview,
    };
  }

  const { rateLimit } = await import("@/lib/security/rate-limit");
  const budget = rateLimit("purge", 5, 60_000);
  if (!budget.ok) {
    return {
      ok: false,
      message: `Too many deletion attempts. Try again in ${budget.retryAfter ?? 60} second${
        budget.retryAfter === 1 ? "" : "s"
      }.`,
      preview,
    };
  }

  try {
    const result = purgeData(scope, personId, categories);
    if (!result.ok) {
      return {
        ...result,
        preview: safePurgePreview(scope, personId, personName),
      };
    }

    notifyDataChanged();

    return {
      ...result,
      preview: safePurgePreview(scope, personId, personName),
    };
  } catch {
    // `purgeData` already rolls back its transaction. A failure here is a
    // locked or corrupt database, not a reason to leak a driver message.
    return {
      ok: false,
      message: "The deletion could not be completed. Check the counts and try again.",
      preview: safePurgePreview(scope, personId, personName),
    };
  }
}

export async function estimateFoodsAction(input?: {
  foodIds?: string[];
  /** Restrict the fill to these nutrient codes. Omitted = every unknown nutrient. */
  nutrientCodes?: string[];
}): Promise<{
  ok: boolean;
  filled?: number;
  skipped?: number;
  failed?: string[];
  message?: string;
}> {
  const { isAiEnabled, getAiConfig } = await import("@/lib/ai/client");
  if (!isAiEnabled()) return { ok: false, message: "AI is turned off in Settings." };
  const { hasKey } = await import("@/lib/ai/secrets");
  const config = getAiConfig();
  if (!hasKey(config.provider)) {
    return { ok: false, message: "No AI key configured. Add one in Settings." };
  }

  const { fillAllWithAi, sanitizeNutrientCodes } = await import("@/lib/ai/estimate-food");
  const nutrientCodes = input?.nutrientCodes === undefined ? undefined : sanitizeNutrientCodes(input.nutrientCodes);
  if (nutrientCodes !== undefined && nutrientCodes.length === 0) {
    return { ok: false, message: "Select at least one nutrient to estimate." };
  }
  // A direct action call can send an arbitrary array inside the 16 MB body
  // limit. Bound it before the batch estimator scans it for every food.
  let foodIds: string[] | undefined;
  if (input?.foodIds !== undefined) {
    if (!Array.isArray(input.foodIds)) return { ok: false, message: "Invalid food selection." };
    foodIds = input.foodIds
      .filter((id): id is string => typeof id === "string" && id.length <= 128)
      .slice(0, 500);
  }
  try {
    const limited = await aiThrottle("estimate-batch", 5);
    if (limited) return { ok: false, message: limited };
    const result = await fillAllWithAi({ masterPrompt: getMasterPrompt(), foodIds, nutrientCodes });
    const failedNames = result.failed.length;
    notifyDataChanged();
    return {
      ok: true,
      filled: result.foodsEstimated,
      skipped: result.skipped,
      failed: result.failed.map((f) => f.name),
      message:
        failedNames === 0
          ? `Estimated ${result.nutritionEntries} values across ${result.foodsEstimated} food${result.foodsEstimated === 1 ? "" : "s"}.`
          : `Estimated ${result.nutritionEntries} values; ${failedNames} food${failedNames === 1 ? "" : "s"} failed: ${result.failed.map((f) => f.name).join(", ")}.`,
    };
  } catch (error) {
    return {
      ok: false,
      message: publicError("The batch estimate failed.", error),
    };
  }
}
