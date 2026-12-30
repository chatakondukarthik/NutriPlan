import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeSettingsPanel } from "@/components/theme-settings";
import { ThemeProvider } from "@/components/theme-provider";
import { FontProvider } from "@/components/font-provider";
import { DEFAULT_THEME } from "@/lib/theme";

const originalMatchMedia = window.matchMedia;

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

/**
 * The OS preference is a second gate on the preview specimens. The motion
 * library reads it through matchMedia on mount, so this test owns a fresh
 * module graph and installs the preference before the first render.
 */
describe("theme preview reduced motion", () => {
  it("renders transform-free specimens when the OS asks for reduced motion", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    const { container } = render(
      <ThemeProvider initial={DEFAULT_THEME}>
        <FontProvider>
          <ThemeSettingsPanel />
        </FontProvider>
      </ThemeProvider>,
    );

    const samples = container.querySelectorAll("[data-motion-sample]");
    expect(samples).toHaveLength(4);
    for (const sample of samples) expect(sample).not.toHaveAttribute("style");
    expect(
      container.querySelector('[data-motion-sample="stagger"]')?.querySelectorAll("[style]"),
    ).toHaveLength(0);

    await userEvent.setup().click(screen.getByRole("button", { name: "Replay Rise motion" }));
    expect(screen.getByRole("status")).toHaveTextContent("Motion is paused");
    expect(container.querySelector('[data-motion-sample="rise"]')).not.toHaveAttribute("style");
  });
});
