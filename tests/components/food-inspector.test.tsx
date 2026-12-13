import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { FoodInspector } from "@/components/food-inspector";
import { SEED_FOODS } from "@/lib/data/foods";

vi.mock("@/app/actions", () => ({
  searchFoodsAction: vi.fn(async () => ({ ok: true, foods: [], total: 0 })),
}));

function node(overrides: Record<string, unknown> = {}): Node {
  return {
    id: "f1",
    type: "food",
    position: { x: 0, y: 0 },
    data: {
      foodId: "paneer",
      foodName: "Paneer",
      label: "Paneer",
      grams: 100,
      amount: 100,
      unit: "g",
      unknownCount: 0,
      note: null,
      ...overrides,
    },
  };
}

function setup(overrides: Record<string, unknown> = {}, foods = SEED_FOODS) {
  const user = userEvent.setup();
  const onPatch = vi.fn();
  const onRemove = vi.fn();
  const onReplaceFood = vi.fn();
  render(
    <FoodInspector
      node={node(overrides)}
      foods={foods}
      onPatch={onPatch}
      onRemove={onRemove}
      onReplaceFood={onReplaceFood}
    />,
  );
  return { user, onPatch, onRemove, onReplaceFood };
}

describe("ingredient inspector", () => {
  it("shows the linked food even when the recipe name is custom", () => {
    setup({ label: "Amma's paneer" });
    expect(screen.getByRole("heading", { name: "Amma's paneer" })).toBeInTheDocument();
    expect(screen.getByText("Paneer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /change food/i })).toBeInTheDocument();
  });

  it("names where an imported food came from", () => {
    const paneer = SEED_FOODS.find((food) => food.id === "paneer")!;
    setup({}, [{ ...paneer, source: "usda" }]);
    expect(screen.getByText(/USDA FoodData Central/)).toBeInTheDocument();
  });

  it("writes the ingredient name as a recipe-owned label", async () => {
    const { user, onPatch } = setup();
    const input = screen.getByRole("textbox", { name: /ingredient name/i });
    expect(input).toHaveValue("Paneer");

    await user.clear(input);
    await user.type(input, "Amma's paneer");

    expect(onPatch).toHaveBeenLastCalledWith("f1", { label: "Amma's paneer" });
  });

  it("lets the name be cleared back to the linked food", async () => {
    const { user, onPatch } = setup({ label: "Amma's paneer" });
    const input = screen.getByRole("textbox", { name: /ingredient name/i });
    await user.clear(input);
    expect(onPatch).toHaveBeenLastCalledWith("f1", { label: "" });
  });

  it("replaces the linked food from the clicked panel", async () => {
    const { user, onReplaceFood } = setup();
    await user.click(screen.getByRole("button", { name: /change food/i }));
    const search = screen.getByRole("textbox", { name: /search foods to replace/i });
    await user.type(search, "tomato");
    await user.click(screen.getByRole("button", { name: /^Tomato/ }));

    expect(onReplaceFood).toHaveBeenCalledTimes(1);
    expect(onReplaceFood).toHaveBeenCalledWith("f1", expect.objectContaining({ id: "tomato" }));
  });
});
