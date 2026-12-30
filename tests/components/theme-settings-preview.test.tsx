import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeSettingsPanel } from "@/components/theme-settings";
import { ThemeProvider } from "@/components/theme-provider";
import { FontProvider } from "@/components/font-provider";
import {
  ACCENTS,
  ACCENT_LABELS,
  DEFAULT_THEME,
  THEME_MODES,
  MODE_LABELS,
  type ThemeSettings,
} from "@/lib/theme";

const originalClipboard = navigator.clipboard;

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: originalClipboard,
  });
});

function renderPanel(overrides: Partial<ThemeSettings> = {}) {
  return render(
    <ThemeProvider initial={{ ...DEFAULT_THEME, ...overrides }}>
      <FontProvider>
        <ThemeSettingsPanel />
      </FontProvider>
    </ThemeProvider>,
  );
}

describe("theme preview card", () => {
  it("shows the whole design-system vocabulary in labelled zones", () => {
    const { container } = renderPanel();

    expect(screen.getByRole("heading", { name: "Preview" })).toBeInTheDocument();
    for (const zone of ["Modes", "Accents", "Colour roles", "Type", "Controls", "Row + progress", "Motion"]) {
      expect(screen.getByRole("heading", { name: zone })).toBeInTheDocument();
    }

    for (const mode of THEME_MODES) {
      expect(container.querySelector(`[data-preview-mode="${mode}"]`)).toHaveTextContent(
        MODE_LABELS[mode],
      );
    }
    for (const accent of ACCENTS) {
      expect(container.querySelector(`[data-preview-accent="${accent}"]`)).toHaveTextContent(
        ACCENT_LABELS[accent],
      );
    }
    const zone = (label: string) =>
      within(screen.getByRole("heading", { name: label }).parentElement!);

    for (const role of ["Surface", "BG", "Line", "Accent", "Success", "Warn", "Danger"]) {
      expect(zone("Colour roles").getByText(role)).toBeInTheDocument();
    }
    for (const sample of ["Display", "Body", "Ledger", "Mono"]) {
      expect(zone("Type").getByText(sample)).toBeInTheDocument();
    }
    for (const control of ["Primary", "Secondary", "Ghost", "Toggle", "All", "AI", "USDA"]) {
      expect(zone("Controls").getByText(control)).toBeInTheDocument();
    }
    for (const label of ["Rise", "Pop", "Drop", "Stagger"]) {
      expect(zone("Motion").getByText(label)).toBeInTheDocument();
    }
    expect(zone("Controls").getByText(/Demo only/)).toBeInTheDocument();
    expect(zone("Motion").getByRole("button", { name: "Replay all" })).toBeInTheDocument();
    expect(zone("Row + progress").getByText("Paneer bhurji")).toBeInTheDocument();
    expect(zone("Row + progress").getByText("338 kcal · 62%")).toBeInTheDocument();
    expect(zone("Row + progress").getByText("On target")).toBeInTheDocument();
    expect(screen.getByText("Saved in this browser. No account, no sync.")).toBeInTheDocument();
  });

  it("marks the active mode and accent from the current settings", () => {
    const { container } = renderPanel({ mode: "dark", accent: "plum" });

    expect(container.querySelector('[data-preview-mode="dark"]')).toHaveAttribute(
      "data-active",
      "true",
    );
    for (const mode of THEME_MODES.filter((mode) => mode !== "dark")) {
      expect(container.querySelector(`[data-preview-mode="${mode}"]`)).toHaveAttribute(
        "data-active",
        "false",
      );
    }
    expect(container.querySelector('[data-preview-accent="plum"]')).toHaveAttribute(
      "data-active",
      "true",
    );
    for (const accent of ACCENTS.filter((accent) => accent !== "plum")) {
      expect(container.querySelector(`[data-preview-accent="${accent}"]`)).toHaveAttribute(
        "data-active",
        "false",
      );
    }
  });

  it("replays a motion specimen only when it is pressed", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ motion: true });

    // The first paint is deliberately static; waiting for a replay makes the
    // card a lab instead of a one-shot intro animation.
    for (const name of ["rise", "pop", "drop"]) {
      expect(container.querySelector(`[data-motion-sample="${name}"]`)).not.toHaveAttribute("style");
    }

    await user.click(screen.getByRole("button", { name: "Replay Rise motion" }));

    expect(screen.getByRole("status")).toHaveTextContent("Replaying Rise");
  });

  it("lets the controls and chips respond without changing real settings", async () => {
    const user = userEvent.setup();
    renderPanel();

    const toggle = screen.getByRole("switch", { name: "Demo toggle" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.motion).toBe("on");

    const ghost = screen.getByRole("button", { name: "Ghost preview button" });
    await user.click(ghost);
    expect(ghost).toHaveAttribute("aria-pressed", "true");

    const usda = screen.getByRole("button", { name: "USDA chip" });
    await user.click(usda);
    expect(usda).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All chip" })).toHaveAttribute("aria-pressed", "false");
  });

  it("copies a token when its swatch is pressed", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderPanel();

    await user.click(screen.getByRole("button", { name: "Copy Accent token --color-accent" }));

    expect(writeText).toHaveBeenCalledWith("--color-accent");
    expect(screen.getByRole("status")).toHaveTextContent("Copied --color-accent");
  });

  it("renders plain specimens when Motion is off in Settings", () => {
    const { container } = renderPanel({ motion: false });

    expect(document.documentElement.dataset.motion).toBe("off");
    const samples = container.querySelectorAll("[data-motion-sample]");
    expect(samples).toHaveLength(4);
    for (const sample of samples) expect(sample).not.toHaveAttribute("style");
    expect(
      container.querySelector('[data-motion-sample="stagger"]')?.querySelectorAll("[style]"),
    ).toHaveLength(0);
  });
});
