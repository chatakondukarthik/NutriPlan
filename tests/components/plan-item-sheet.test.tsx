import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanItemSheet } from "@/components/plan-item-sheet";
import { rollup } from "@/lib/nutrition/engine";

/** An unresolved pin is named in the item list instead of looking like zero. */

describe("PlanItemSheet", () => {
  it("shows why a pinned recipe has no numbers", () => {
    const result = {
      ...rollup([]),
      unresolved: ["Pinned recipe version gone unavailable — snapshot missing"],
    };

    render(
      <PlanItemSheet
        items={[
          {
            id: "e1",
            name: "Missing dish",
            qty: "1 serving",
            slot: "lunch",
            slotLabel: "Lunch",
            rollup: result,
          },
        ]}
        period="day"
        dayLabel="Monday 9"
      />,
    );

    expect(screen.getByText(/snapshot missing/i)).toBeTruthy();
  });
});
