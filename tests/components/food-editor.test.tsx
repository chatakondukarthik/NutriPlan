import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { updateCapturedFoodAction } from "@/app/actions";
import { FoodEditor } from "@/components/food-editor";
import type { Food } from "@/lib/nutrition/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/app/actions", () => ({
  saveCapturedFoodAction: vi.fn(),
  updateCapturedFoodAction: vi.fn(),
  extractFoodAction: vi.fn(),
  lookupBarcodeAction: vi.fn(),
  searchUsdaAction: vi.fn(),
  importUsdaAction: vi.fn(),
  promoteFoodToRecipeAction: vi.fn(),
  saveFoodDefaultAction: vi.fn(),
}));

describe("food editor: unsaved draft restore", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(updateCapturedFoodAction).mockReset();
    vi.mocked(updateCapturedFoodAction).mockResolvedValue({ ok: true, foodId: "f-1" });
  });

  it("ignores malformed draft fields instead of wedging the editor", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "nutriplan-food-draft:create:new",
      JSON.stringify({
        name: "Test food",
        // A hand-edited or foreign value must not reach .map() during render.
        portions: "not-an-array",
        nutrients: "not-an-array",
        estimated: "not-an-array",
      }),
    );

    render(<FoodEditor mode="create" />);

    await user.click(await screen.findByRole("button", { name: "Restore" }));

    await waitFor(() => expect(screen.getByText("Draft restored.")).toBeInTheDocument());
    expect(screen.getByDisplayValue("Test food")).toBeInTheDocument();
  });

  it("preserves estimated flags and portion origin when a saved food is edited", async () => {
    const user = userEvent.setup();
    const initial = {
      id: "f-1",
      name: "Curd",
      category: "Dairy",
      kind: "provisional",
      state: "raw",
      basis: "per_100g",
      source: "usda",
      sourceCode: "123",
      sourceKind: "foundation",
      portions: [{ label: "1 cup", grams: 237, source: "usda" }],
      nutrients: {
        ENERC_KCAL: { amount: 61, status: "estimated" },
        PROCNT: { amount: 4, status: "known" },
      },
    } as unknown as Food;

    render(<FoodEditor mode="edit" initial={initial} ai={{ enabled: false, hasKey: false }} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateCapturedFoodAction).toHaveBeenCalledTimes(1));
    expect(updateCapturedFoodAction).toHaveBeenCalledWith("f-1", expect.objectContaining({
      source: "usda",
      sourceCode: "123",
      estimated: ["ENERC_KCAL"],
      portions: [{ label: "1 cup", grams: 237, source: "usda" }],
    }));
  });
});
