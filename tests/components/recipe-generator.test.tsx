import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:fake";
  URL.revokeObjectURL = () => undefined;
}
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecipeGenerator } from "@/components/recipe-generator";
import type { RecipePlan } from "@/lib/ai-generate-recipe";
import type { Graph } from "@/lib/nutrition/graph";
import type { Food } from "@/lib/nutrition/types";

const push = vi.fn();
const previewRecipeFromPromptAction = vi.fn();
const createRecipeFromPlanAction = vi.fn();
const searchUsdaAction = vi.fn();
const importUsdaAction = vi.fn();
const estimatePlanFoodAction = vi.fn();
const retryPlanFoodAction = vi.fn();
const getActivityAction = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/app/actions", () => ({
  previewRecipeFromPromptAction: (input: unknown) => previewRecipeFromPromptAction(input),
  createRecipeFromPlanAction: (input: unknown) => createRecipeFromPlanAction(input),
  searchUsdaAction: (...args: unknown[]) => searchUsdaAction(...args),
  importUsdaAction: (...args: unknown[]) => importUsdaAction(...args),
  estimatePlanFoodAction: (input: unknown) => estimatePlanFoodAction(input),
  retryPlanFoodAction: (input: unknown) => retryPlanFoodAction(input),
  getActivityAction: (input: unknown) => getActivityAction(input),
}));

const PLAN: RecipePlan = {
  name: "Chicken biryani",
  servings: 4,
  instructions: "Layer and dum cook.",
  steps: [
    {
      name: "Cook rice",
      operation: "boil",
      inputs: [{ foodName: "Rice", grams: 300, note: "rinse until the water runs clear" }],
      note: "Simmer until the grains are just tender.",
    },
    {
      name: "Marinate chicken",
      operation: "marinate",
      inputs: [{ foodName: "Chicken thigh", grams: 500 }],
    },
  ],
};

const RESOLUTIONS = [
  { name: "Rice", status: "reused" as const, foodId: "rice-id", matchedName: "Rice, raw milled", score: 1 },
  { name: "Chicken thigh", status: "usda-import" as const, foodId: null, matchedName: "Chicken, thigh, meat only, raw", score: 1, fdcId: 171111 },
  { name: "Drumstick leaves", status: "provisional" as const, foodId: null, matchedName: null, score: null },
];

const REVIEWS = [
  {
    key: "chicken thigh",
    name: "Chicken thigh",
    aliases: ["chicken leg"],
    grams: 500,
    exactLocal: false,
    options: [
      {
        kind: "local" as const,
        foodId: "f-thigh",
        label: "Chicken, thigh, boneless",
        score: 0.5,
        via: "name" as const,
        proposal: { name: "Chicken, thigh, boneless", source: "manual" },
      },
      {
        kind: "usda" as const,
        candidate: {
          fdcId: 171111,
          name: "Chicken, thigh, meat only, raw",
          dataType: "Foundation",
          kcalPer100g: 120,
          publishedDate: "2026-01-02",
          nutrientCount: 12,
        },
        score: 1,
        proposal: { name: "Chicken, thigh, meat only, raw", source: "usda", sourceCode: "171111" },
      },
      {
        kind: "custom" as const,
        label: "New Food — all nutrients unknown",
        proposal: { name: "Chicken thigh", source: "ai-generated", nutrients: {} },
      },
    ],
    selected: {
      kind: "usda" as const,
      key: "chicken thigh",
      fdcId: 171111,
      proposal: { name: "Chicken, thigh, meat only, raw", source: "usda", sourceCode: "171111" },
    },
  },
];

const SAVED_FOODS = [
  { id: "f-thigh", name: "Chicken, thigh, boneless", aliases: [] } as unknown as Food,
  { id: "f-rice", name: "Rice, raw milled", aliases: [] } as unknown as Food,
];

const ACTIVITY = {
  groups: [],
  aiAttempts: 0,
  aiFailedAttempts: 0,
  promptTokens: 0,
  completionTokens: 0,
  usdaNetworkCalls: 0,
  usdaCacheHits: 0,
  generatedAt: "2026-01-01T00:00:00.000Z",
};

const EMPTY_CANVAS = {
  name: "",
  instructions: "",
  servings: "2",
  graph: { nodes: [], edges: [] } as Graph,
};

const BIRYANI_CANVAS = {
  name: "Biryani",
  instructions: "",
  servings: "2",
  graph: {
    nodes: [
      {
        id: "n1",
        type: "process" as const,
        operation: "assemble",
        name: "Build it",
        outputs: [{ label: "out", tag: "consumed" as const, split: {} }],
      },
    ],
    edges: [],
  } as Graph,
};

beforeEach(() => {
  push.mockReset();
  previewRecipeFromPromptAction.mockReset();
  createRecipeFromPlanAction.mockReset();
  searchUsdaAction.mockReset();
  importUsdaAction.mockReset();
  estimatePlanFoodAction.mockReset();
  retryPlanFoodAction.mockReset();
  getActivityAction.mockReset();
  getActivityAction.mockResolvedValue(ACTIVITY);
  const proposal = {
    name: "Chicken thigh",
    aliases: ["chicken leg"],
    source: "ai-generated" as const,
    nutrients: { ENERC_KCAL: 120 },
    estimated: ["ENERC_KCAL"],
    estimatedNotes: { ENERC_KCAL: "[low] Typical cooked thigh" },
  };
  estimatePlanFoodAction.mockResolvedValue({ ok: true, filled: 1, proposal });
  retryPlanFoodAction.mockResolvedValue({
    ok: true,
    key: "chicken thigh",
    filled: 1,
    proposal,
    values: [{ code: "ENERC_KCAL", amountPer100g: 120, confidence: "low", reason: "Typical cooked thigh" }],
    model: "fake:test",
    priorUsed: { origin: "none", codes: [], note: false, images: 0 },
    activity: ACTIVITY,
  });
  previewRecipeFromPromptAction.mockResolvedValue({
    ok: true, plan: PLAN, resolutions: RESOLUTIONS, reviews: REVIEWS, savedFoods: SAVED_FOODS,
  });
  createRecipeFromPlanAction.mockResolvedValue({ ok: true, recipeId: "recipe-1" });
  searchUsdaAction.mockResolvedValue({ ok: true, results: [] });
  importUsdaAction.mockResolvedValue({
    ok: true,
    proposal: { name: "Chicken thigh, skinless, raw", source: "usda", sourceCode: "999", nutrients: { ENERC_KCAL: 110 } },
    receipt: "signed-manual-receipt",
  });
});

/** The bar now only pre-fills the dialog; planning is a separate click. */
async function plan(user = userEvent.setup()) {
  await user.click(await screen.findByRole("button", { name: /^Plan it$/i }));
}

describe("the AI recipe dialog", () => {
  it("renders nothing when AI is off", () => {
    const { container } = render(<RecipeGenerator aiEnabled={false} canvas={EMPTY_CANVAS} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps keyboard focus inside the dialog after it opens", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    const dialog = await screen.findByRole("dialog");

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let step = 0; step < 4; step += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it("opens on a bar command and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lets a photo be attached after the bar prompt before planning starts", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    const promptBox = screen.getByPlaceholderText(/palak sprouts bhurji/i);
    expect(promptBox).toHaveValue("chicken biryani");
    expect(screen.getByRole("button", { name: /Photos \(optional\): drop photos, paste, or click to choose/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Plan it$/i })).toBeEnabled();
    expect(previewRecipeFromPromptAction).not.toHaveBeenCalled();

    const file = new File([new Uint8Array(32)], "recipe-card.png", { type: "image/png" });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { files: [file], getData: () => "" },
    });
    promptBox.dispatchEvent(paste);
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Attached photos" })).toBeInTheDocument(),
    );
    expect(previewRecipeFromPromptAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^Plan it$/i }));
    await waitFor(() => expect(previewRecipeFromPromptAction).toHaveBeenCalledTimes(1));
    expect(previewRecipeFromPromptAction).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "chicken biryani",
      images: [expect.objectContaining({ mimeType: "image/png", data: expect.any(String) })],
    }));
  });

  it("shows where each ingredient comes from before anything is saved", async () => {
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    expect(await screen.findByText(/review 1 ingredient before saving/i)).toBeInTheDocument();
    expect(screen.getByText("Chicken, thigh, meat only, raw")).toBeInTheDocument();
    expect(screen.getByText(/Foundation · 120 kcal\/100 g · pub 2026-01-02 · fdc 171111/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /New Food/i })).toBeInTheDocument();

    expect(previewRecipeFromPromptAction).toHaveBeenCalledWith({
      prompt: "chicken biryani",
      recipeId: null,
      context: null,
      images: undefined,
    });
  });

  it("shows the four fill choices for every review row", async () => {
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    expect(await screen.findByText(/Four ways to fill every ingredient/i)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Chicken thigh: Chicken, thigh, boneless/i })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Chicken thigh: Chicken, thigh, meat only, raw/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /✨ AI estimate for Chicken thigh/i })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Chicken thigh: New Food/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Saved food for Chicken thigh/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Manual entry for Chicken thigh/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /USDA search for Chicken thigh/i })).toBeInTheDocument();
  });

  it("renders plan instructions as separate numbered steps", async () => {
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: { ...PLAN, instructions: "1. Dice the onion\n2. Heat the oil" },
      resolutions: RESOLUTIONS,
      reviews: REVIEWS,
      savedFoods: SAVED_FOODS,
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    const firstStep = screen.getByText("Dice the onion");
    const list = firstStep.closest("ol");
    expect(list).toHaveClass("list-decimal");
    expect(list).toHaveTextContent("Dice the onion");
    expect(list).toHaveTextContent("Heat the oil");
  });

  it("opens a searchable saved-food pane and selects without any external call", async () => {
    const user = userEvent.setup();
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      savedFoods: SAVED_FOODS,
      reviews: [{
        ...REVIEWS[0],
        options: REVIEWS[0].options.filter((option) => option.kind !== "local"),
        selected: {
          kind: "custom",
          key: "chicken thigh",
          proposal: { name: "Chicken thigh", source: "ai-generated", nutrients: {} },
        },
      }],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("button", { name: /Saved food for Chicken thigh/i }));
    expect(await screen.findByRole("region", { name: /Working on: Chicken thigh · Saved foods/i })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Choose a saved food/i })).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: /Search saved foods/i }), "rice");
    expect(screen.getByRole("button", { name: /Use Rice, raw milled/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Use Chicken, thigh, boneless/i })).not.toBeInTheDocument();
    expect(searchUsdaAction).not.toHaveBeenCalled();
    expect(retryPlanFoodAction).not.toHaveBeenCalled();
    expect(importUsdaAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Use Rice, raw milled/i }));
    expect(await screen.findByRole("radio", { name: /Chicken thigh: Saved food: Rice, raw milled/i })).toBeChecked();
    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));
    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0]).toMatchObject({
      kind: "local",
      foodId: "f-rice",
    });
  });

  it("states that the preview made no USDA lookup", async () => {
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      reviews: REVIEWS,
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    expect(await screen.findByTestId("usda-preview-budget")).toHaveTextContent("No USDA lookup has been made");
    expect(screen.getByText(/Search in the workbench is opt-in/i)).toBeInTheDocument();
  });

  it("puts the after-save AI fill card above the long ingredient review list", async () => {
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    const fillCard = await screen.findByText(/After-save AI fill/i);
    const reviewTitle = screen.getByText(/Review 1 ingredient before saving/i);
    expect(fillCard.compareDocumentPosition(reviewTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    expect(screen.getByText(/Fill the 1 newly saved ingredient/i)).toBeInTheDocument();
    expect(screen.getByText(/Reused saved foods are never rewritten/i)).toBeInTheDocument();
  });

  it("estimates one ingredient in the workbench and sends its marked proposal on save", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("button", { name: /✨ AI estimate for Chicken thigh/i }));
    const workbench = await screen.findByRole("region", { name: /Working on: Chicken thigh · AI revision/i });
    expect(workbench).toBeInTheDocument();
    expect(screen.getByText(/No prior AI context/i)).toBeInTheDocument();
    expect(estimatePlanFoodAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^Estimate with AI$/i }));
    await waitFor(() => expect(retryPlanFoodAction).toHaveBeenCalledTimes(1));
    expect(retryPlanFoodAction).toHaveBeenCalledWith(expect.objectContaining({
      key: "chicken thigh",
      name: "Chicken thigh",
      prior: expect.objectContaining({ origin: "none" }),
    }));
    expect(await screen.findByRole("radio", { name: /Chicken thigh: AI revision — every value marked estimated/i })).toBeChecked();
    expect(screen.getByText(/AI estimate · 1 nutrient marked estimated/i)).toBeInTheDocument();
    expect(screen.getByText(/ENERC_KCAL: \[low\] Typical cooked thigh/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));
    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0]).toMatchObject({
      kind: "custom",
      key: "chicken thigh",
      proposal: {
        source: "ai-generated",
        nutrients: { ENERC_KCAL: 120 },
        estimated: ["ENERC_KCAL"],
      },
      aiOrigin: { origin: "retry-ai", model: "fake:test" },
    });
  });

  it("draws the workbench connector from the button that opened it", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    expect(document.querySelector(".workbench-connector")).toBeNull();
    const opener = await screen.findByRole("button", { name: /✨ AI estimate for Chicken thigh/i });

    await user.click(opener);
    await screen.findByRole("region", { name: /Working on: Chicken thigh · AI revision/i });

    expect(opener).toHaveAttribute("aria-expanded", "true");
    expect(opener).toHaveAttribute("data-workbench-opener", "chicken thigh:ai");
    expect(opener.className).toContain("aria-expanded:border-accent");
    const shell = document.querySelector(".workbench-shell") as HTMLElement | null;
    expect(shell).not.toBeNull();
    expect(shell!.style.getPropertyValue("--wb-connector-y")).not.toBe("");
    expect(document.querySelector(".workbench-connector")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close ingredient workbench" }));
    expect(document.querySelector(".workbench-connector")).toBeNull();
    expect(opener).toHaveAttribute("aria-expanded", "false");
  });

  it("shows step and ingredient notes in the preview before anything is saved", async () => {
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    expect(await screen.findByText(/Simmer until the grains are just tender/i)).toBeInTheDocument();
    expect(screen.getByText(/rinse until the water runs clear/i)).toBeInTheDocument();
  });

  it("an occupied canvas sends the live graph, not the saved snapshot", async () => {
    render(
      <RecipeGenerator
        aiEnabled={true}
        canvas={BIRYANI_CANVAS}
        command={{ seq: 1, prompt: "make it spicier" }}
      />,
    );
    await plan();

    await screen.findByText(/review 1 ingredient before saving/i);
    expect(previewRecipeFromPromptAction).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "make it spicier",
        recipeId: null,
        context: {
          name: "Biryani",
          instructions: "",
          servings: 2,
          graph: BIRYANI_CANVAS.graph,
        },
      }),
    );
  });

  it("saves with Add recipe only after confirmation, then opens the canvas", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    const confirm = await screen.findByRole("button", { name: /^add recipe$/i });
    await user.click(confirm);

    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0]).toMatchObject({
      name: "Chicken biryani",
      recipeId: null,
      mode: "new-version",
      reviewed: [{ kind: "usda", key: "chicken thigh", fdcId: 171111 }],
    });
    expect(push).toHaveBeenCalledWith("/recipes/edit?id=recipe-1");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("edit mode: confirm says Save as new version and saves against the recipe", async () => {
    const user = userEvent.setup();
    createRecipeFromPlanAction.mockResolvedValue({ ok: true, recipeId: "r-9" });
    render(
      <RecipeGenerator
        aiEnabled={true}
        canvas={BIRYANI_CANVAS}
        command={{ seq: 1, prompt: "make it spicier" }}
        recipeId="r-9"
        versionId="v-3"
        versionNo={3}
        saveMode="new-version"
      />,
    );
    await plan(user);

    const confirm = await screen.findByRole("button", { name: /save as new version/i });
    await user.click(confirm);

    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0]).toMatchObject({
      recipeId: "r-9",
      mode: "new-version",
      replaceVersionId: null,
    });
    expect(push).toHaveBeenCalledWith("/recipes/edit?id=r-9");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("sends a New Food choice with the user's edited values", async () => {
    const user = userEvent.setup();
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("radio", { name: /New Food/i }));
    const nameInput = await screen.findByDisplayValue("Chicken thigh");
    await user.clear(nameInput);
    await user.type(nameInput, "Chicken thigh, reviewed");

    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));
    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0]).toMatchObject({
      kind: "custom",
      key: "chicken thigh",
      proposal: { name: "Chicken thigh, reviewed" },
    });
  });

  it("turns a prefilled AI row manual on its first nutrient edit", async () => {
    const user = userEvent.setup();
    const proposal = {
      name: "Chicken thigh",
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 100 },
      estimated: ["ENERC_KCAL"],
      estimatedNotes: { ENERC_KCAL: "[low] Old AI reason" },
    };
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      reviews: [{
        key: "chicken thigh",
        name: "Chicken thigh",
        grams: 500,
        exactLocal: false,
        options: [{ kind: "custom" as const, label: "New Food — all nutrients unknown", proposal }],
        selected: { kind: "custom" as const, key: "chicken thigh", proposal },
      }],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("button", { name: /Edit food values for Chicken thigh/i }));
    const energy = screen.getByRole("textbox", { name: "Energy kcal" });
    await user.clear(energy);
    await user.type(energy, "150");
    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));

    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0].proposal).toMatchObject({
      name: "Chicken thigh",
      source: "manual",
      nutrients: { ENERC_KCAL: 150 },
      estimated: ["ENERC_KCAL"],
    });
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0].proposal.estimatedNotes)
      .toBeUndefined();
  });

  it("keeps AI provenance when a prefilled row is only renamed", async () => {
    const user = userEvent.setup();
    const proposal = {
      name: "Chicken thigh",
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 100 },
      estimated: ["ENERC_KCAL"],
    };
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      reviews: [{
        key: "chicken thigh",
        name: "Chicken thigh",
        grams: 500,
        exactLocal: false,
        options: [{ kind: "custom" as const, label: "New Food — all nutrients unknown", proposal }],
        selected: { kind: "custom" as const, key: "chicken thigh", proposal },
      }],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("button", { name: /Edit food values for Chicken thigh/i }));
    const name = screen.getByDisplayValue("Chicken thigh");
    await user.clear(name);
    await user.type(name, "Chicken thigh, reviewed");
    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));

    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0].proposal).toMatchObject({
      name: "Chicken thigh, reviewed",
      source: "ai-generated",
      nutrients: { ENERC_KCAL: 100 },
    });
  });

  it("keeps edits in one review row isolated from the other rows", async () => {
    const user = userEvent.setup();
    const riceReview = {
      key: "rice",
      name: "Rice",
      grams: 300,
      exactLocal: false,
      options: [{
        kind: "custom" as const,
        label: "New Food — all nutrients unknown",
        proposal: { name: "Rice", source: "ai-generated", nutrients: {} },
      }],
      selected: {
        kind: "custom" as const,
        key: "rice",
        proposal: { name: "Rice", source: "ai-generated", nutrients: {} },
      },
    };
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      reviews: [REVIEWS[0], riceReview],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("radio", { name: /Chicken thigh: New Food/i }));
    const nameInput = await screen.findByDisplayValue("Chicken thigh");
    await user.clear(nameInput);
    await user.type(nameInput, "Chicken thigh, reviewed");

    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));
    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    const choices = createRecipeFromPlanAction.mock.calls[0][0].reviewed;
    expect(choices).toHaveLength(2);
    expect(choices[0]).toMatchObject({ kind: "custom", key: "chicken thigh", proposal: { name: "Chicken thigh, reviewed" } });
    expect(choices[1]).toMatchObject({ kind: "custom", key: "rice", proposal: { name: "Rice" } });
  });

  it("searches USDA in the workbench and uses an imported record", async () => {
    const user = userEvent.setup();
    searchUsdaAction.mockResolvedValue({
      ok: true,
      results: [{
        fdcId: 999,
        name: "Chicken thigh, skinless, raw",
        dataType: "SR Legacy",
        kcalPer100g: 110,
        publishedDate: "2026-02-03",
        nutrientCount: 14,
      }],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await user.click(await screen.findByRole("button", { name: /USDA search for Chicken thigh/i }));
    await screen.findByRole("region", { name: /Working on: Chicken thigh · USDA lookup/i });
    const search = screen.getByRole("textbox", { name: /Exact USDA query/i });
    expect(search).toHaveValue("Chicken thigh");
    await user.clear(search);
    await user.type(search, "skinless chicken");
    expect(search).toHaveValue("skinless chicken");
    await user.selectOptions(screen.getByRole("combobox", { name: /Data type/i }), "SR Legacy");
    expect(search).toHaveValue("skinless chicken");
    await user.click(screen.getByRole("button", { name: /Search USDA — one counted call/i }));

    expect(searchUsdaAction).toHaveBeenCalledWith("skinless chicken", {
      dataType: "SR Legacy",
      sortBy: "score",
      purpose: "manual-review-search",
      entityType: "recipe",
      entityId: "recipe-preview",
      requestGroupId: undefined,
    });
    expect(await screen.findByText(/Exact query: “skinless chicken” · SR Legacy · Best match/i)).toBeInTheDocument();
    expect(screen.getByText("SR Legacy", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/110 kcal\/100 g/)).toBeInTheDocument();
    expect(screen.getByText(/2026-02-03/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Use this Chicken thigh, skinless, raw for Chicken thigh/i }));
    expect(importUsdaAction).toHaveBeenCalledWith(999, {
      purpose: "manual-review-import",
      entityType: "recipe",
      entityId: "recipe-preview",
      requestGroupId: undefined,
    });
    await waitFor(() => expect(getActivityAction).toHaveBeenCalled());
    expect(getActivityAction.mock.calls[0][0]).toMatchObject({ entityId: "recipe-preview" });

    await user.click(screen.getByRole("button", { name: /^add recipe$/i }));
    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0].reviewed[0]).toMatchObject({
      kind: "usda",
      fdcId: 999,
      receipt: "signed-manual-receipt",
    });
  });

  it("keeps Add recipe disabled until every row has a valid choice", async () => {
    const user = userEvent.setup();
    previewRecipeFromPromptAction.mockResolvedValue({
      ok: true,
      plan: PLAN,
      resolutions: RESOLUTIONS,
      reviews: [{
        ...REVIEWS[0],
        selected: {
          kind: "custom",
          key: "chicken thigh",
          proposal: { name: "", source: "ai-generated", nutrients: {} },
        },
      }],
    });
    render(<RecipeGenerator aiEnabled={true} canvas={EMPTY_CANVAS} command={{ seq: 1, prompt: "chicken biryani" }} />);
    await plan();

    await screen.findByText(/review 1 ingredient before saving/i);
    const confirm = await screen.findByRole("button", { name: /^add recipe$/i });
    expect(confirm).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: /New Food/i }));
    expect(confirm).toBeEnabled();
  });

  it("edit mode with replace armed: confirm says Replace v3 and passes replaceVersionId", async () => {
    const user = userEvent.setup();
    render(
      <RecipeGenerator
        aiEnabled={true}
        canvas={BIRYANI_CANVAS}
        command={{ seq: 1, prompt: "less salt" }}
        recipeId="r-9"
        versionId="v-3"
        versionNo={3}
        saveMode="replace-current"
      />,
    );
    await plan(user);

    // Both the segmented control and the footer confirm read "Replace v3" —
    // wait for the plan to land (two matches), then click the footer one.
    await waitFor(() => expect(screen.getAllByRole("button", { name: /replace v3/i })).toHaveLength(2));
    await user.click(screen.getAllByRole("button", { name: /replace v3/i })[1]);

    await waitFor(() => expect(createRecipeFromPlanAction).toHaveBeenCalledTimes(1));
    expect(createRecipeFromPlanAction.mock.calls[0][0]).toMatchObject({
      mode: "replace-current",
      replaceVersionId: "v-3",
    });
  });
});
