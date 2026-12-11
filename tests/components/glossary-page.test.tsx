import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import GlossaryPage from "@/app/glossary/page";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_THEME } from "@/lib/theme";
import { NUTRIENT_CODES } from "@/lib/nutrition/types";

describe("glossary page", () => {
  it("derives its nutrient count from the canonical vocabulary", () => {
    render(
      <ThemeProvider initial={{ ...DEFAULT_THEME, motion: false }}>
        <GlossaryPage />
      </ThemeProvider>,
    );

    expect(
      screen.getByText(`${NUTRIENT_CODES.length} nutrients · plain language`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `Plain-language notes on the ${NUTRIENT_CODES.length} nutrients NutriPlan tracks. No nutrition degree required.`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Energy (calories)" })).toBeInTheDocument();
  });
});
