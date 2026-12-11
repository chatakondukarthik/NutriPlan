import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RecipeSummary } from "@/components/recipe-summary";
import type { Graph } from "@/lib/nutrition/graph";

/**
 * The two icon actions in the summary rewrite canvas content, so they must
 * not be offered on an empty canvas (the floating bar is the create path)
 * and must not be clickable while AI is off.
 */

const EMPTY_GRAPH: Graph = { nodes: [], edges: [] };

function renderSummary({
  aiEnabled = true,
  foodCount = 0,
  processCount = 0,
}: {
  aiEnabled?: boolean;
  foodCount?: number;
  processCount?: number;
} = {}) {
  const onAskAi = vi.fn();
  render(
    <RecipeSummary
      name="Test recipe"
      versionNo={null}
      servings="2"
      foodCount={foodCount}
      processCount={processCount}
      kcalPerServing={null}
      proteinPerServing={null}
      graph={EMPTY_GRAPH}
      instructions=""
      onInstructionsChange={vi.fn()}
      onAskAi={onAskAi}
      aiEnabled={aiEnabled}
    />,
  );
  return {
    onAskAi,
    rework: screen.getByRole("button", { name: "Rework the steps with AI" }),
    summary: screen.getByRole("button", { name: "Write the summary with AI" }),
  };
}

describe("RecipeSummary AI actions", () => {
  it("disables both actions on an empty canvas", () => {
    const { rework, summary, onAskAi } = renderSummary();
    expect(rework).toBeDisabled();
    expect(summary).toBeDisabled();
    expect(rework).toHaveAttribute("title", expect.stringContaining("no steps to rework"));
    expect(summary).toHaveAttribute("title", expect.stringContaining("nothing to summarise"));
    expect(onAskAi).not.toHaveBeenCalled();
  });

  it("enables only the summary action once ingredients exist but there are no steps", () => {
    const { rework, summary } = renderSummary({ foodCount: 2 });
    expect(rework).toBeDisabled();
    expect(summary).toBeEnabled();
  });

  it("enables both actions once the canvas has a process step", () => {
    const { rework, summary } = renderSummary({ foodCount: 2, processCount: 1 });
    expect(rework).toBeEnabled();
    expect(summary).toBeEnabled();
  });

  it("disables both actions when AI is off, even with a full canvas", () => {
    const { rework, summary } = renderSummary({
      aiEnabled: false,
      foodCount: 2,
      processCount: 1,
    });
    expect(rework).toBeDisabled();
    expect(summary).toBeDisabled();
    expect(rework).toHaveAttribute("title", expect.stringContaining("AI is off"));
    expect(summary).toHaveAttribute("title", expect.stringContaining("AI is off"));
  });
});
