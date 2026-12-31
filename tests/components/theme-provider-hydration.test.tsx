import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, useMotionEnabled } from "@/components/theme-provider";
import { DEFAULT_THEME } from "@/lib/theme";

const originalMatchMedia = window.matchMedia;
const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = undefined;
});

function MotionProbe() {
  return (
    <p data-testid="motion-probe">{useMotionEnabled() ? "motion" : "still"}</p>
  );
}

function mockReducedMotion(): void {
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
}

/**
 * The static export prerenders with Motion on. A visitor whose OS asks for
 * reduced motion must hydrate that same markup first and then switch to the
 * still version; reading matchMedia during render makes React log a hydration
 * error and discards the tree.
 */
describe("theme provider reduced motion hydration", () => {
  it("hydrates the server markup before applying the OS preference", async () => {
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    mockReducedMotion();
    const tree = (
      <ThemeProvider initial={DEFAULT_THEME}>
        <MotionProbe />
      </ThemeProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    document.body.append(container);
    expect(container.firstElementChild).toHaveTextContent("motion");

    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, tree);
    });
    expect(container.firstElementChild).toHaveTextContent("still");

    await act(async () => root?.unmount());
    container.remove();
  });
});
