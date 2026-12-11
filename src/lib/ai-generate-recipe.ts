/**
 * Build a recipe graph from a free-text prompt. Two phases so the user
 * always sees what will be created before anything is saved:
 *
 *   planRecipeFromPrompt(prompt) -> RecipePlan   (LLM, read-only)
 *   materializeRecipe(plan, note?) -> recipeId   (creates foods, writes graph)
 *
 * The model proposes the *structure*; nothing here trusts a number it cannot
 * back. Unknown foods are created as provisional (all-unknown nutrition) and
 * are fully editable afterwards.
 */

import { randomUUID } from "@/lib/random";
import { complete } from "@/lib/ai/client";
import { getAiConfig } from "@/lib/ai/client";
import { hasKey } from "@/lib/ai/secrets";
import { isAiEnabled } from "@/lib/ai/client";
import { getFood, listFoods, saveCapturedFood } from "@/lib/db/foods";
import {
  addFoodAliases,
  boundedAliases,
  planFoodAliases,
  planUniqueFoodNames,
  withDeadline,
} from "@/lib/ai/food-resolve";
import {
  exactLocalFood,
  normalizeSelections,
  type PlanFoodSelection,
} from "@/lib/ai/plan-food-options";
import {
  validateProposedNutrients,
  type ProposedNutrient,
} from "@/lib/ai/estimate-food";
import { prepareCapturedFood, type CapturedFoodInput } from "@/lib/captured-food";
import { getUsdaFood, usdaToInput } from "@/lib/food-sources/usda";
import { readUsdaReceipt } from "@/lib/food-sources/usda-receipt";
import { UserFacingError } from "@/lib/security/errors";
import { saveGraphDraft } from "@/lib/recipes-v2";
import { getRecipe, getVersion } from "@/lib/db/recipes";
import { cleanNote, cleanOriginalPrompt } from "@/lib/notes";
import { normalizeInstructions } from "@/lib/text";
import { layoutGraph } from "@/lib/graph-layout";
import { asData, withMaster, DATA_PREAMBLE, PROMPT_LIMITS } from "@/lib/ai/prompt";
import type { Graph } from "@/lib/nutrition/graph";
import type { ImagePart } from "@/lib/ai/types";

export interface RecipePlanStepInput {
  /** Standard English ingredient name. */
  foodName: string;
  grams: number;
  /**
   * Regional or alternate names ("haldi" for "turmeric powder"). Matching
   * aids only; a reused food is never renamed or rewritten.
   */
  aliases?: string[];
  preparation?: string;
  /** Optional prep/handling hint for this ingredient (not a step). */
  note?: string;
}

export interface RecipePlanStep {
  name: string;
  operation: string;
  inputs: RecipePlanStepInput[];
  /**
   * Indices of earlier steps whose output this step consumes. [] means the
   * step starts fresh (its inputs are just the listed foods); omitted on
   * legacy plans, which fall back to a plain chain.
   */
  consumes?: Array<
    | number
    | {
        /** 0-based index of the earlier step whose output is consumed. */
        step: number;
        /** Fraction of that step's output; siblings without one split the rest. */
        share?: number;
        /** Which of that step's outputs is consumed (legacy graphs use 0). */
        fromOutput?: number;
      }
  >;
  /** Optional technique/consistency/doneness hint — not a step of its own. */
  note?: string;
}

export interface ProposedFood {
  /** Lowercased planned name; identical to `PlanFoodReview.key`. */
  key: string;
  /** Name as the model wrote it, for display only. */
  name: string;
  values: ProposedNutrient[];
  notes?: string;
}

export interface RecipePlan {
  name: string;
  servings: number;
  instructions: string;
  steps: RecipePlanStep[];
  /** Ledger group for the model call that produced this plan (UI only). */
  activityGroupId?: string;
  /** New-food suggestions produced by the SAME planning call, never a second call. */
  foodProposals?: ProposedFood[];
  /** "<provider>:<model>" of that planning call, for row provenance. */
  proposalModel?: string;
}

export interface ExistingRecipeContext {
  name: string;
  servings: number;
  instructions: string;
  /** Plain-JSON copy of the current graph (nodes + edges). */
  graph: unknown;
}

/**
 * Bounds every plan must satisfy, wherever it came from.
 *
 * Two callers feed `materializeRecipe`: the model (after `JSON.parse`, which
 * used to be followed only by a `steps.length` check) and
 * `createRecipeFromPlanAction`, which accepted a plan straight from the
 * client. An unvalidated `operation` landed in the graph as an arbitrary
 * string, and a non-numeric `grams` became `NaN` via `Math.max(1, NaN)`.
 */
const OPERATIONS = new Set([
  "assemble", "mix", "boil", "pressure-cook", "steam", "sauté", "fry",
  "deep-fry", "roast", "bake", "grill", "blend", "strain", "reduce",
  "cool", "refrigerate", "freeze", "marinate", "ferment", "wash", "soak",
  "grate", "dice", "slice", "chop",
]);

const MAX_PLAN_STEPS = 30;
const MAX_PLAN_INPUTS = 60;
/** Across the whole plan: each unique name can cost a USDA search. */
const MAX_UNIQUE_INGREDIENTS = 60;
/** Mirrors the recipe validator's servings ceiling. */
const MAX_PLAN_SERVINGS = 100;
const MAX_GRAMS_PER_INPUT = 100_000;
const MAX_PLAN_NAME = 200;
const MAX_STEP_NAME = 120;
const MAX_FOOD_NAME = 200;
const MAX_PLAN_INSTRUCTIONS = 20_000;
const MAX_FOOD_PROPOSALS = MAX_UNIQUE_INGREDIENTS;
const MAX_PROPOSAL_NOTES = 500;

/**
 * The model is told to write English every time, but a model can still obey
 * the speaker's vocabulary. For the small set of regional names this app has
 * already seen as primary names, move the regional spelling into `aliases`
 * instead of losing it or silently pinning a differently named food. This is
 * a bounded repair, not a translation service: an unknown name stays as the
 * model wrote it and is still reviewed before anything is stored.
 */
const REGIONAL_FOOD_NAMES: Record<string, string> = {
  haldi: "turmeric powder",
  "haldi powder": "turmeric powder",
  "lal mirch": "red chilli powder",
  "lal mirchi": "red chilli powder",
  "lal mirch powder": "red chilli powder",
  "lal mirchi powder": "red chilli powder",
  "hari mirch": "green chilli",
  "hari mirchi": "green chilli",
  pyaz: "onion",
  tamatar: "tomato",
  namak: "salt",
  pani: "water",
  tel: "oil",
  ande: "egg",
  andey: "egg",
  aloo: "potato",
  gajar: "carrot",
};

function canonicalFoodName(raw: string): { name: string; alias?: string } {
  const original = raw.trim();
  const key = original.toLowerCase().replace(/\s+/g, " ");
  const english = REGIONAL_FOOD_NAMES[key];
  if (!english || english === key) return { name: original };
  return { name: english, alias: original };
}

/**
 * Keep aliases useful and bounded. Malformed entries are dropped rather than
 * failing the whole plan: a legacy or client-sent plan without aliases still
 * works, and an alias can never become a second name field.
 */
function normalizeAliases(name: string, rawAliases: unknown): string[] {
  return boundedAliases(rawAliases, name);
}

/**
 * Proposal rows are suggestions attached to ingredients already in the plan.
 * A key that does not match a planned ingredient is a hallucinated suggestion,
 * so it is dropped rather than allowed to create a food the user never asked
 * for. Later duplicates win; the plan itself remains valid either way.
 */
function normalizeFoodProposals(raw: unknown, allowed: ReadonlySet<string>): ProposedFood[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, ProposedFood>();
  for (const entry of raw.slice(0, MAX_FOOD_PROPOSALS)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.foodName === "string" ? canonicalFoodName(record.foodName).name : "";
    const key = (typeof record.key === "string" ? record.key : name).trim().toLowerCase().replace(/\s+/g, " ");
    if (!key || !name || !allowed.has(key)) continue;
    const values = validateProposedNutrients(record.values ?? record.nutrients, { requireReason: true });
    if (values.length === 0) continue;
    const notes = typeof record.notes === "string" ? record.notes.trim().slice(0, MAX_PROPOSAL_NOTES) : "";
    byKey.set(key, { key, name, values, ...(notes ? { notes } : {}) });
  }
  return [...byKey.values()];
}

export function validateRecipePlan(
  raw: unknown,
): { ok: true; plan: RecipePlan } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "The recipe plan was not a valid object." };
  }
  const plan = raw as Partial<RecipePlan>;

  if (typeof plan.name !== "string" || !plan.name.trim()) {
    return { ok: false, message: "The plan needs a recipe name." };
  }
  if (plan.name.length > MAX_PLAN_NAME) {
    return { ok: false, message: "That recipe name is too long." };
  }
  const servings = Number(plan.servings);
  if (!Number.isFinite(servings) || servings <= 0 || servings > MAX_PLAN_SERVINGS) {
    return { ok: false, message: `Servings must be between 1 and ${MAX_PLAN_SERVINGS}.` };
  }
  if (plan.instructions !== undefined && typeof plan.instructions !== "string") {
    return { ok: false, message: "The plan's instructions were malformed." };
  }
  const instructions = normalizeInstructions(plan.instructions);
  if (instructions.length > MAX_PLAN_INSTRUCTIONS) {
    return { ok: false, message: "The plan's instructions are too long." };
  }
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
    return { ok: false, message: "The plan did not contain any steps." };
  }
  if (plan.steps.length > MAX_PLAN_STEPS) {
    return { ok: false, message: `That plan has too many steps (limit ${MAX_PLAN_STEPS}).` };
  }

  const uniqueIngredients = new Set<string>();

  for (const [index, step] of plan.steps.entries()) {
    if (!step || typeof step !== "object") {
      return { ok: false, message: `Step ${index + 1} was malformed.` };
    }
    if (typeof step.name !== "string" || !step.name.trim()) {
      return { ok: false, message: `Step ${index + 1} needs a name.` };
    }
    if (step.name.length > MAX_STEP_NAME) {
      return { ok: false, message: `Step ${index + 1} has too long a name.` };
    }
    if (typeof step.operation !== "string" || !OPERATIONS.has(step.operation)) {
      return { ok: false, message: `Step ${index + 1} uses an unknown operation.` };
    }
    if (!Array.isArray(step.inputs) || step.inputs.length > MAX_PLAN_INPUTS) {
      return { ok: false, message: `Step ${index + 1} has too many ingredients.` };
    }
    for (const input of step.inputs) {
      if (!input || typeof input !== "object") {
        return { ok: false, message: `An ingredient in step ${index + 1} was malformed.` };
      }
      if (typeof input.foodName !== "string" || !input.foodName.trim()) {
        return { ok: false, message: `An ingredient in step ${index + 1} has no name.` };
      }
      if (input.foodName.length > MAX_FOOD_NAME) {
        return { ok: false, message: `An ingredient name in step ${index + 1} is too long.` };
      }
      const canonical = canonicalFoodName(input.foodName);
      const rawAliases = Array.isArray(input.aliases) ? input.aliases : [];
      const aliases = normalizeAliases(canonical.name, [
        ...rawAliases,
        ...(canonical.alias ? [canonical.alias] : []),
      ]);
      input.foodName = canonical.name;
      if (aliases.length > 0) input.aliases = aliases;
      else delete input.aliases;
      uniqueIngredients.add(canonical.name.toLowerCase());
      const grams = Number(input.grams);
      if (!Number.isFinite(grams) || grams <= 0 || grams > MAX_GRAMS_PER_INPUT) {
        return {
          ok: false,
          message: `"${canonical.name.slice(0, 40)}" needs a positive weight.`,
        };
      }
    }
    if (step.consumes !== undefined) {
      if (!Array.isArray(step.consumes)) {
        return { ok: false, message: `Step ${index + 1} declares its dependencies malformedly.` };
      }
      // Impossible indices (forward, self, fractional, negative) are DROPPED,
      // not rejected — materializeRecipe has always filtered them so the
      // graph stays acyclic by construction, and the editor relies on that.
      // Normalising here means the client-fabricated path gets the same
      // guarantee the model path already had.
      step.consumes = step.consumes.filter((d) => {
        if (Number.isInteger(d)) return (d as number) >= 0 && (d as number) < index;
        if (!d || typeof d !== "object" || Array.isArray(d)) return false;
        const ref = d as { step?: unknown; share?: unknown; fromOutput?: unknown };
        if (!Number.isInteger(ref.step) || (ref.step as number) < 0 || (ref.step as number) >= index) {
          return false;
        }
        if (
          ref.share != null &&
          (typeof ref.share !== "number" || !Number.isFinite(ref.share) || ref.share < 0 || ref.share > 1)
        ) {
          return false;
        }
        if (
          ref.fromOutput != null &&
          (!Number.isInteger(ref.fromOutput) || (ref.fromOutput as number) < 0)
        ) {
          return false;
        }
        return true;
      });
    }
  }

  if (uniqueIngredients.size > MAX_UNIQUE_INGREDIENTS) {
    return {
      ok: false,
      message: `That plan has too many different ingredients (limit ${MAX_UNIQUE_INGREDIENTS}).`,
    };
  }

  const foodProposals = normalizeFoodProposals(plan.foodProposals, uniqueIngredients);
  const config = foodProposals.length > 0 ? getAiConfig() : null;
  return {
    ok: true,
    plan: {
      name: plan.name.trim(),
      servings,
      instructions,
      ...(foodProposals.length > 0 ? { foodProposals } : {}),
      ...(config ? { proposalModel: `${config.provider}:${config.model}` } : {}),
      // Normalise grams here. Checking `Number(input.grams)` without writing
      // it back let a client-supplied "250" pass validation and then become
      // 100 g in the graph while preview showed 0 g.
      steps: plan.steps.map((step) => ({
        ...step,
        inputs: step.inputs.map((input) => {
          const aliases = normalizeAliases(input.foodName, input.aliases);
          const normalized = { ...input, grams: Number(input.grams) };
          if (aliases.length > 0) normalized.aliases = aliases;
          else delete normalized.aliases;
          return normalized;
        }),
      })),
    },
  };
}

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    servings: { type: "number" },
    instructions: { type: "string" },
    foodProposals: {
      type: "array",
      description:
        "One entry per ingredient you can justify estimating. These are suggestions shown for confirmation, never facts.",
      items: {
        type: "object",
        properties: {
          foodName: { type: "string", description: "Exactly an ingredient name used in a step input." },
          values: {
            type: "array",
            items: {
              type: "object",
              properties: {
                nutrient: { type: "string" },
                amountPer100g: { type: "number" },
                reason: { type: "string" },
                confidence: { type: "string", enum: ["low", "medium", "high"] },
              },
              required: ["nutrient", "amountPer100g", "reason", "confidence"],
            },
          },
          notes: { type: "string" },
        },
        required: ["foodName", "values"],
      },
    },
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Imperative step name, e.g. 'Sauté aromatics'" },
          operation: {
            type: "string",
            enum: [
              "assemble", "mix", "boil", "pressure-cook", "steam", "sauté", "fry",
              "deep-fry", "roast", "bake", "grill", "blend", "strain", "reduce",
              "cool", "refrigerate", "freeze", "marinate", "ferment", "wash", "soak",
              "grate", "dice", "slice", "chop",
            ],
          },
          inputs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                foodName: {
                  type: "string",
                  description:
                    "Standard English ingredient name (e.g. 'turmeric powder'). Never a regional-language name.",
                },
                aliases: {
                  type: "array",
                  items: { type: "string" },
                  description:
                    "Up to 5 regional or alternate names a cook might search for (e.g. 'haldi'). English names stay in foodName.",
                },
                grams: { type: "number" },
                preparation: { type: "string" },
                note: {
                  type: "string",
                  description:
                    "Optional prep/handling note for this ingredient (e.g. 'pat dry', 'slice 1 cm thick'). Omit when there is nothing useful.",
                },
              },
              required: ["foodName", "grams"],
            },
          },
          consumes: {
            type: "array",
            items: {
              anyOf: [
                { type: "number" },
                {
                  type: "object",
                  properties: {
                    step: { type: "number" },
                    share: {
                      type: "number",
                      description: "Fraction of that step's output, between 0 and 1.",
                    },
                    fromOutput: { type: "number" },
                  },
                  required: ["step"],
                },
              ],
            },
            description:
              "Earlier steps whose OUTPUT this step uses. Use a plain 0-based index normally, or {step, share} when one output is deliberately divided between two later steps (shares across siblings must total 1 or less). Empty if this step uses no upstream output.",
          },
          note: {
            type: "string",
            description:
              "Optional technique/consistency/doneness hint for this step (e.g. 'Whip until the batter falls in a ribbon.'). Omit when there is nothing useful.",
          },
        },
        required: ["name", "operation", "inputs", "consumes"],
      },
    },
  },
  required: ["name", "servings", "steps"],
} as const;

const SYSTEM = `You are a recipe architect for Indian home cooking.
Return ONLY a JSON object matching the schema. Rules:
- Decompose the dish into preparation steps (3–7 steps for most dishes), in a natural work order.
- Each step takes the quantities of its inputs in grams.
- Only include food inputs added IN that step — do not repeat an upstream step's ingredients in later steps unless they are added again.
- Declare real dependencies with "consumes": the 0-based indices of earlier steps whose OUTPUT this step uses. Example: ["Assemble wraps"] consumes the pan-fry step AND the garlic-sauce step; the sauce step itself consumes nothing ([]) and runs independently of the marinade. When two later steps share one output, use {\"step\": index, \"share\": fraction} for each so the shares total 1 (or less if some is discarded). A step with consumes: [] starts fresh from its own listed inputs — list everything it needs.
- Do NOT chain steps just because they appear in order: only set consumes when the earlier step's output is genuinely an ingredient of the later step (a sauce, a cooked component, a strained liquid).
- Every step and every ingredient may carry one optional "note": a single sentence (≤ 200 characters) of technique, consistency, doneness or sensory guidance that is NOT a step of its own. Good: "Whip until the batter falls in a ribbon." / "Do not let the garlic brown — it turns bitter." / "Marinate at least 30 minutes." / "Pat dry so it sears, not steams." Bad: restating the step name, listing ingredients, or hiding a quantity or a food-safety step. Omit the note when there is nothing genuinely useful.
- When editing an existing recipe, keep its existing notes for steps and ingredients that stay unchanged; only change a note when the step itself changed.
- If the prompt is vague, keep quantities modest (serves ~2) and say so in instructions.
- For ingredients you can justify, add one "foodProposals" entry with per-100 g values. These are SUGGESTIONS, not facts: omit any nutrient you cannot justify, say where each number came from in "reason", mark confidence honestly, and use an ingredient name that appears in the steps. Every value is shown to the person for explicit confirmation before it is stored; do not repeat a nutrient across proposal rows.
- Write EVERY "foodName" in standard English, whatever language the request uses: "turmeric powder", "green chilli", "onion", "clarified butter". Never use a Hindglish or regional name as foodName.
- Put regional, local-language or alternate names in the ingredient's "aliases" array (up to 5 short strings), e.g. foodName "turmeric powder" with aliases ["haldi", "haldi powder"]; foodName "green chilli" with aliases ["hari mirch"]. Aliases are search hints, not extra ingredients.`;

/**
 * Untrusted text goes into the prompt wrapped in explicit delimiters with
 * a "treat as data" preface. Recipe names, instructions and any pasted
 * text are second-order input — a stored name can carry instructions that
 * would otherwise read as system rules (BYO_LLM §9: injection is treated
 * as data corruption, so the framing has to be unambiguous).
 */
const MAX_PROMPT_CHARS = PROMPT_LIMITS.request;

export async function planRecipeFromPrompt(
  prompt: string,
  existing?: ExistingRecipeContext,
  images?: ImagePart[],
): Promise<RecipePlan> {
  const cleanPrompt = String(prompt ?? "").trim();
  const hasImages = Array.isArray(images) && images.length > 0;
  if (!cleanPrompt && !hasImages) {
    throw new UserFacingError("Ask me something first — a dish, a mood, a fridge list.");
  }
  if (cleanPrompt.length > MAX_PROMPT_CHARS) {
    throw new UserFacingError(`Keep the request under ${MAX_PROMPT_CHARS.toLocaleString()} characters.`);
  }

  const config = getAiConfig();
  if (!isAiEnabled()) throw new UserFacingError("AI is turned off in Settings.");
  if (!hasKey(config.provider)) {
    throw new UserFacingError("No AI key configured. Add one in Settings.");
  }

  const existingSection = existing
    ? `\nExisting recipe (modify this, do not start over):\n${asData(
        "existing-recipe",
        `Name: ${existing.name}\nServings: ${existing.servings}\nInstructions: ${existing.instructions}\nGraph (nodes and edges):\n${JSON.stringify(existing.graph)}`,
        PROMPT_LIMITS.request * 1.5,
      )}\nApply the user's request to this recipe.`
    : "";

  const { getMasterPrompt } = await import("@/lib/db/settings");
  // One home for the master prompt: the end of the system turn, as a
  // delimited block — the same place it goes in every other call.
  const system = withMaster(SYSTEM, getMasterPrompt());

  const activityGroupId = randomUUID();
  const response = await complete({
    // A photo changes what the model can see; route it as vision.
    capability: hasImages ? "vision" : "text",
    call: {
      purpose: hasImages ? "recipe-plan-vision" : "recipe-plan",
      groupId: activityGroupId,
      target: { type: "preview" },
      context: {
        kind: "plan",
        ...(cleanOriginalPrompt(cleanPrompt) ? { originalPrompt: cleanOriginalPrompt(cleanPrompt) } : {}),
        ...(hasImages ? { imageCount: images?.length ?? 0 } : {}),
        ...(existing
          ? {
              existingRecipe: {
                name: existing.name.slice(0, 200),
                servings: existing.servings,
                nodes: Array.isArray((existing.graph as { nodes?: unknown })?.nodes)
                  ? (existing.graph as { nodes: unknown[] }).nodes.length
                  : 0,
              },
            }
          : {}),
      },
    },
    system,
    prompt: hasImages
      ? `${DATA_PREAMBLE}\n${
          cleanPrompt
            ? asData("request", cleanPrompt, PROMPT_LIMITS.request)
            : asData(
                "request",
                "Read the recipe in the attached photo and plan it. Transcribe it faithfully, then adjust only what the user asked for.",
                PROMPT_LIMITS.request,
              )
        }${existingSection}`
      : `${DATA_PREAMBLE}\n${asData("request", cleanPrompt, PROMPT_LIMITS.request)}${existingSection}`,
    images: hasImages ? images : undefined,
    jsonSchema: PLAN_SCHEMA as unknown as Record<string, unknown>,
    temperature: 0,
    // Notes and bounded food proposals add output tokens; leave headroom so a
    // 7-step plan with several suggestions never truncates mid-JSON.
    maxTokens: 4096,
  });

  const raw = response.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The model did not return a recipe plan.");
  }
  const valid = validateRecipePlan(parsed);
  if (!valid.ok) throw new Error(valid.message);
  return { ...valid.plan, activityGroupId };
}

/** Case/whitespace-insensitive key used to match steps and ingredients. */
function noteKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

interface PreservedNotes {
  steps: Map<string, string>;
  ingredients: Map<string, string>;
}

/**
 * Notes a human wrote on the current version, keyed so a regenerated plan
 * can carry them forward even when the model omits them. Best-effort only:
 * any failure means "no preservation", never a failed save.
 */
function loadPreservedNotes(recipeId?: string): PreservedNotes {
  const preserved: PreservedNotes = { steps: new Map(), ingredients: new Map() };
  if (!recipeId) return preserved;
  try {
    const recipe = getRecipe(recipeId);
    const versionId = recipe?.summary.currentVersionId;
    if (!versionId) return preserved;
    const version = getVersion(versionId);
    const graph = (version?.snapshot as { graph?: Graph } | undefined)?.graph;
    if (!graph) return preserved;

    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const node of graph.nodes) {
      const note = cleanNote((node as { note?: unknown }).note);
      if (note && node.type === "process") {
        const key = noteKey(node.name);
        if (key && !preserved.steps.has(key)) preserved.steps.set(key, note);
      }
    }
    for (const edge of graph.edges) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (from?.type !== "food" || to?.type !== "process") continue;
      const note = cleanNote(from.note);
      if (!note) continue;
      const key = `${noteKey(to.name)}::${from.foodId}`;
      if (!preserved.ingredients.has(key)) preserved.ingredients.set(key, note);
    }
  } catch {
    // Losing preservation is acceptable; losing the save is not.
  }
  return preserved;
}

/**
 * A "custom" row is user-authored data from the browser. It may keep an
 * origin code as provenance, but it must never claim USDA/OFF authority for
 * values the browser supplied. AI-origin rows also keep every supplied value
 * estimated, even if the client sends a partial estimated list.
 */
function authoredCustomInput(proposal: CapturedFoodInput): CapturedFoodInput {
  const source = proposal.source === "ai-generated" ? "ai-generated" : "manual";
  const supplied = Object.keys(proposal.nutrients ?? {});
  const estimated =
    source === "ai-generated"
      ? [...new Set([...(proposal.estimated ?? []), ...supplied])]
      : (proposal.estimated ?? []);
  return { ...proposal, source, estimated: estimated as CapturedFoodInput["estimated"] };
}

export async function materializeRecipe(
  plan: RecipePlan,
  recipeId: string | undefined,
  opts: {
    mode?: "new-version" | "replace-current";
    replaceVersionId?: string | null;
    /**
     * The reviewed choices from the preview dialog are authoritative. An
     * empty array is valid when every ingredient is an exact saved-food
     * match; omitting it is not, because that used to reach a legacy branch
     * which searched USDA without the user asking.
     */
    reviewed: PlanFoodSelection[];
    /** Provenance for foods created during this save. */
    createdBy?: string;
    /** Ledger group from the preview, for any save-time USDA detail read. */
    activityGroupId?: string;
  },
): Promise<{
  recipeId: string;
  resolutions: import("@/lib/ai/food-resolve").PlanFoodResolution[];
  /**
   * Resolved food ids that still have unknown nutrients. The caller fills
   * them AFTER the response (see createRecipeFromPlanAction) — saving the
   * recipe itself never waits on the LLM.
   */
  fillTargets: string[];
}> {
  // Re-validated here regardless of caller: this is the function that
  // writes the graph, so the plan that reaches it must be well-formed
  // even when it did not come from `planRecipeFromPrompt`.
  const valid = validateRecipePlan(plan);
  if (!valid.ok) throw new UserFacingError(valid.message);
  plan = valid.plan;

  const foods = listFoods();
  const names = planUniqueFoodNames(plan);
  const foodIndex = new Map<string, string>();
  const resolutions: import("@/lib/ai/food-resolve").PlanFoodResolution[] = [];
  const confirmedAiFoodIds = new Set<string>();

  if (opts?.reviewed !== undefined) {
    const reviewed = normalizeSelections(opts.reviewed);
    if (!reviewed) throw new UserFacingError("Those ingredient choices are not valid.");
    const byKey = new Map(reviewed.map((choice) => [choice.key, choice]));
    const aliasesByKey = planFoodAliases(plan);
    // One deadline for every USDA detail re-read in this save, mirroring the
    // preview option collector. The fetch itself is not cancelled, but the
    // action cannot be held open by a long sequence of records.
    const usdaDeadline = AbortSignal.timeout(30_000);

    for (const name of names) {
      const key = name.toLowerCase();
      const choice = byKey.get(key);
      // Exact saved-food matches never appeared in review. An explicit choice
      // still wins: a food saved between preview and confirm must not silently
      // replace the ingredient the user reviewed.
      const exact = exactLocalFood(name, foods, aliasesByKey.get(key) ?? []);
      if (!choice && exact) {
        foodIndex.set(key, exact.id);
        resolutions.push({
          name,
          status: "reused",
          foodId: exact.id,
          matchedName: exact.name,
          score: 1,
        });
        continue;
      }

      if (!choice) throw new UserFacingError(`Choose a food for "${name}" before saving.`);

      if (choice.kind === "local") {
        const local = getFood(choice.foodId);
        if (!local || !foods.some((food) => food.id === local.id)) {
          throw new UserFacingError(`The saved food chosen for "${name}" no longer exists.`);
        }
        foodIndex.set(key, local.id);
        resolutions.push({
          name,
          status: "reused",
          foodId: local.id,
          matchedName: local.name,
          score: null,
        });
        continue;
      }

      // USDA values always come from an authoritative server read: either
      // the signed receipt created when preview fetched the detail, or the
      // bounded detail cache/network fallback. A browser cannot hand us
      // numbers for a USDA record.
      if (choice.kind === "usda") {
        let detail = choice.receipt ? readUsdaReceipt(choice.receipt, choice.fdcId) : null;
        if (!detail) {
          try {
            detail = await withDeadline(
              getUsdaFood(choice.fdcId, {
                purpose: "save-usda-import",
                requestGroupId: opts.activityGroupId,
                entityType: recipeId ? "recipe" : undefined,
                entityId: recipeId,
              }),
              usdaDeadline,
            );
          } catch {
            detail = null;
          }
        }
        if (!detail) {
          throw new UserFacingError(`USDA food #${choice.fdcId} for "${name}" could not be loaded. Choose another food.`);
        }
        // The numbers are re-read from the authoritative cache/detail path,
        // never from the browser. Only a NEWLY created food receives the
        // plan's regional aliases; an existing record is left untouched.
        const prepared = prepareCapturedFood(
          addFoodAliases(usdaToInput(detail), aliasesByKey.get(key) ?? []),
        );
        if (!prepared.ok) throw new UserFacingError(`${name}: ${prepared.message}`);
        const saved = saveCapturedFood(prepared.food, { allowDuplicate: false, createdBy: opts.createdBy });
        if (!saved.ok && !saved.duplicateOf) throw new UserFacingError(`${name}: ${saved.message}`);
        const foodId = saved.ok ? saved.food.id : saved.duplicateOf!;
        foodIndex.set(key, foodId);
        resolutions.push({
          name,
          status: saved.ok ? "usda-import" : "reused",
          foodId,
          matchedName: saved.ok ? detail.name : `${detail.name} (already in your foods)`,
          score: null,
          fdcId: detail.fdcId,
        });
        continue;
      }

      const prepared = prepareCapturedFood(
        addFoodAliases(authoredCustomInput(choice.proposal), aliasesByKey.get(key) ?? []),
      );
      if (!prepared.ok) throw new UserFacingError(`${name}: ${prepared.message}`);
      const saved = saveCapturedFood(prepared.food, { allowDuplicate: false, createdBy: opts.createdBy });
      if (!saved.ok && !saved.duplicateOf) throw new UserFacingError(`${name}: ${saved.message}`);
      const foodId = saved.ok ? saved.food.id : saved.duplicateOf!;
      // A confirmed AI proposal already has reviewed estimated values. It must
      // not join the background fill queue or those values would be rewritten
      // behind the person's back after the response.
      if (
        choice.aiOrigin &&
        choice.proposal.source === "ai-generated" &&
        (choice.proposal.estimated?.length ?? 0) > 0
      ) {
        confirmedAiFoodIds.add(foodId);
      }
      foodIndex.set(key, foodId);
      resolutions.push({
        name,
        status: saved.ok ? "provisional" : "reused",
        foodId,
        matchedName: saved.ok ? null : `${prepared.food.name} (already in your foods)`,
        score: null,
      });
    }
  } else {
    // A missing selection set used to fall back to `resolvePlanFoods`, which
    // searched FoodData Central and persisted imports on the caller's behalf.
    // Saving must never make that decision: review (or an empty set for exact
    // local matches) is the only authority for ingredients in a saved graph.
    throw new UserFacingError("Ingredient choices are required before saving.");
  }

  // Best-effort: carry notes written by hand on the current version into the
  // regenerated plan when the model did not restate them.
  const preserved = loadPreservedNotes(recipeId);

  const idBase = `gen-${Date.now().toString(36)}`;
  const nodes: Graph["nodes"] = [];
  const edges: Graph["edges"] = [];

  let prevProcessId: string | null = null;
  const processIds: string[] = [];
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    const stepKey = noteKey(step.name);
    const processId = `${idBase}-p${i}`;
    processIds.push(processId);
    nodes.push({
      id: processId,
      type: "process",
      operation: step.operation,
      name: step.name,
      outputs: [{ label: step.name, tag: "consumed", split: {} }],
      measuredOutputs: [null],
      factorEstimates: {},
      factorOverrides: {},
      note: cleanNote(step.note) ?? preserved.steps.get(stepKey) ?? null,
    });

    for (const input of step.inputs) {
      const foodId = foodIndex.get(input.foodName.trim().toLowerCase());
      if (!foodId) {
        throw new UserFacingError(`"${input.foodName}" was not resolved to a food. Review it and try again.`);
      }
      const inputNodeId = `${idBase}-i${i}-${foodId.slice(0, 8)}`;
      // Defensive: validation already rejects non-finite weights, but a
      // `NaN` here would silently roll up as NaN nutrition downstream.
      const grams = Number.isFinite(input.grams) ? Math.max(1, input.grams) : 100;
      nodes.push({
        id: inputNodeId,
        type: "food",
        foodId,
        grams,
        note: cleanNote(input.note) ?? preserved.ingredients.get(`${stepKey}::${foodId}`) ?? null,
      });
      edges.push({
        id: `${inputNodeId}-${processId}`,
        from: inputNodeId,
        to: processId,
      });
    }

    // Real dependencies: which earlier steps' outputs this step uses.
    // Only strictly-earlier indices are honoured, so the graph is acyclic
    // by construction (the engine rejects cycles loudly anyway). A plan
    // without `consumes` (legacy) keeps the old straight chain.
    const rawDeps = Array.isArray(step.consumes)
      ? step.consumes
      : prevProcessId
        ? [i - 1]
        : [];
    const deps = new Map<
      number,
      { step: number; share?: number; fromOutput?: number }
    >();
    for (const raw of rawDeps) {
      const dep =
        typeof raw === "number"
          ? { step: raw }
          : raw && typeof raw === "object" && Number.isInteger(raw.step)
            ? raw
            : null;
      if (!dep || dep.step < 0 || dep.step >= i || deps.has(dep.step)) continue;
      deps.set(dep.step, dep);
    }
    for (const dep of deps.values()) {
      edges.push({
        id: `${processIds[dep.step]}-${processId}`,
        from: processIds[dep.step],
        to: processId,
        ...(dep.share != null ? { share: dep.share } : {}),
        ...(dep.fromOutput != null ? { fromOutput: dep.fromOutput } : {}),
      });
    }
    prevProcessId = processId;
  }

  // The same dagre layout the editor's Auto-layout button uses, so a recipe
  // born here opens already arranged instead of in a naive two-column pile.
  const layout = layoutGraph(
    nodes.map((node) => ({ id: node.id, type: node.type, note: node.note })),
    edges.map((edge) => ({ from: edge.from, to: edge.to })),
  );

  const saved = saveGraphDraft({
    recipeId: recipeId ?? null,
    name: plan.name,
    instructions: plan.instructions,
    servings: plan.servings,
    versionLabel: "AI",
    layout,
    graph: { nodes, edges },
    mode: opts?.mode,
    replaceVersionId: opts?.replaceVersionId ?? null,
  });

  if (!saved.ok || !saved.recipeId) {
    throw new UserFacingError(saved.message ?? "Could not save the generated recipe.");
  }
  // Only foods created by this save may be filled. A reused saved food can
  // be pinned by a plan, diary entry or older recipe version; the post-save
  // fill must never rewrite it behind the cook's back.
  const fillTargets = [
    ...new Set(
      resolutions
        .filter((resolution) =>
          (resolution.status === "usda-import" || resolution.status === "provisional") &&
          !!resolution.foodId &&
          !confirmedAiFoodIds.has(resolution.foodId),
        )
        .map((resolution) => resolution.foodId as string),
    ),
  ];
  return { recipeId: saved.recipeId, resolutions, fillTargets };
}
