import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Reveal, Rise, Stagger } from "@/components/motion/reveal";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_THEME } from "@/lib/theme";

/**
 * Settings → Motion off must stop the entrance animations too, not just CSS
 * keyframes. The shared primitives render a plain box in that state.
 */
function renderRise(motion: boolean) {
  return render(
    <ThemeProvider initial={{ ...DEFAULT_THEME, motion }}>
      <Rise className="rise">content</Rise>
    </ThemeProvider>,
  );
}

describe("shared reveal primitives", () => {
  it("renders a plain, unstyled box when Motion is off", () => {
    const { container } = renderRise(false);
    const el = container.querySelector(".rise");
    expect(el?.tagName).toBe("DIV");
    expect(el).not.toHaveAttribute("style");
  });

  it("keeps the mount rise when Motion is on", () => {
    const { container } = renderRise(true);
    expect(container.querySelector(".rise")).toHaveAttribute("style");
  });

  it("applies the same gate to scroll and stagger reveals", () => {
    const { container } = render(
      <ThemeProvider initial={{ ...DEFAULT_THEME, motion: false }}>
        <Reveal className="scroll-reveal">content</Reveal>
        <Stagger className="stagger">
          <span>child</span>
        </Stagger>
      </ThemeProvider>,
    );
    expect(container.querySelector(".scroll-reveal")).not.toHaveAttribute("style");
    expect(container.querySelector(".stagger")).not.toHaveAttribute("style");
  });
});
