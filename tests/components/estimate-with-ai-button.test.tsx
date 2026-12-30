import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EstimateWithAiButton } from "@/components/estimate-with-ai-button";
import type { NutrientCode } from "@/lib/nutrition/types";

const CODES: NutrientCode[] = ["PROCNT", "FE", "CA"];

const push = vi.fn();
const refresh = vi.fn();
const estimateFoodNutrientsAction = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/app/actions", () => ({
  estimateFoodNutrientsAction: (...args: unknown[]) => estimateFoodNutrientsAction(...args),
}));

function renderButton(extra: Partial<Parameters<typeof EstimateWithAiButton>[0]> = {}) {
  return render(
    <EstimateWithAiButton
      foodId="x"
      foodName="Test Food"
      missingCount={3}
      missingCodes={CODES}
      aiEnabled={true}
      hasKey={true}
      {...extra}
    />,
  );
}

describe("EstimateWithAiButton", () => {
  beforeEach(() => {
    push.mockReset();
    refresh.mockReset();
    estimateFoodNutrientsAction.mockReset();
    estimateFoodNutrientsAction.mockResolvedValue({ ok: true, filled: 3, message: "Filled 3 unknown nutrients with AI estimates." });
  });

  it("renders disabled with reason when AI is off", () => {
    renderButton({ aiEnabled: false });
    const button = screen.getByRole("button", { name: /estimate.*missing with ai/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "AI is turned off in Settings.");
  });

  it("renders disabled with reason when there is no key", () => {
    renderButton({ hasKey: false });
    const button = screen.getByRole("button", { name: /estimate.*missing with ai/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Add an AI key in Settings first.");
  });

  it("renders complete state when there is nothing to fill", () => {
    renderButton({ missingCount: 0, missingCodes: [] });
    const button = screen.getByRole("button", { name: /estimate 0 missing with ai/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Every nutrient is filled in.");
  });

  it("opens a modal instead of expanding in place", async () => {
    const user = userEvent.setup();
    renderButton();

    // No estimate until the user confirms in the dialog.
    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    expect(estimateFoodNutrientsAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent(/Test Food/);
    expect(screen.getByRole("dialog")).toHaveTextContent(/every recipe, plan and diary entry/i);
  });

  it("confirms with the selected nutrients only", async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    // Deselect one nutrient, keep the rest.
    await user.click(screen.getByRole("checkbox", { name: /copper|iron/i }));
    await user.click(screen.getByRole("button", { name: /yes, estimate/i }));

    await waitFor(() => expect(estimateFoodNutrientsAction).toHaveBeenCalledWith("x", ["PROCNT", "CA"]));
    expect(refresh).toHaveBeenCalledTimes(1);
    // F-04: a completed estimate leaves a review path and a live trigger.
    expect(await screen.findByRole("status")).toHaveTextContent(/filled 3 unknown/i);
    expect(screen.getByRole("link", { name: /review food/i })).toHaveAttribute("href", "/foods/view?id=x");
    expect(screen.getByRole("button", { name: /estimate.*missing with ai/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the live attempt details returned with the estimate", async () => {
    estimateFoodNutrientsAction.mockResolvedValue({
      ok: true,
      filled: 1,
      activity: {
        aiAttempts: 1,
        aiFailedAttempts: 0,
        promptTokens: 100,
        completionTokens: 50,
        usdaNetworkCalls: 0,
        usdaCacheHits: 0,
        generatedAt: "2026-11-28T10:00:01.000Z",
        groups: [
          {
            key: "ai:g-food",
            source: "ai",
            groupId: "g-food",
            title: "Food estimate",
            purpose: "food-estimate",
            why: "You asked NutriPlan to fill missing nutrients.",
            startedAt: "2026-11-28T10:00:00.000Z",
            attempts: 1,
            failedAttempts: 0,
            tokens: 150,
            latencyMs: 25,
            networkCalls: 0,
            status: "ok",
            events: [],
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    await user.click(screen.getByRole("button", { name: /yes, estimate/i }));

    expect(await screen.findByRole("heading", { name: /this estimate/i })).toBeInTheDocument();
    expect(screen.getByText(/food estimate/i)).toBeInTheDocument();
    expect(screen.getByText(/started by your ai estimate click/i)).toBeInTheDocument();
  });

  it("cancelling the modal makes no call", async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(estimateFoodNutrientsAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tells a USDA-sourced food that its measured values stay untouched", async () => {
    const user = userEvent.setup();
    renderButton({ source: "usda" });

    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/USDA never measured/i);
  });

  it("surfaces failures instead of swallowing them", async () => {
    estimateFoodNutrientsAction.mockResolvedValue({ ok: false, message: "The model returned no values array." });
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole("button", { name: /estimate.*missing with ai/i }));
    await user.click(screen.getByRole("button", { name: /yes, estimate/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/no values array/i);
  });
});
