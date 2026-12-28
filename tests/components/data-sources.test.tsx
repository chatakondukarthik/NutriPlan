import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataSourcesPanel } from "@/components/data-sources";

beforeEach(() => {
  localStorage.clear();
});

describe("DataSourcesPanel", () => {
  it("saves a USDA key in browser storage and removes it", async () => {
    const user = userEvent.setup();
    render(<DataSourcesPanel />);

    expect(screen.getByText(/No USDA key saved/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("USDA FoodData Central key"), "test-usda-key");
    await user.click(screen.getByRole("button", { name: "Save key" }));

    expect(localStorage.getItem("nutriplan.usdaKey")).toBe("test-usda-key");
    expect(screen.getByText(/Key saved in this browser/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Live USDA search will use this key/);

    await user.click(screen.getByRole("button", { name: "Remove key" }));
    expect(localStorage.getItem("nutriplan.usdaKey")).toBeNull();
    expect(screen.getByText(/No USDA key saved/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/will ask for a key again/);
  });

  it("shows an existing key as saved without putting it back in the field", () => {
    localStorage.setItem("nutriplan.usdaKey", "already-saved");
    render(<DataSourcesPanel />);

    expect(screen.getByText(/Key saved in this browser/)).toBeInTheDocument();
    expect(screen.getByLabelText("USDA FoodData Central key")).toHaveValue("");
  });

  it("rejects an empty key instead of clearing the saved one", async () => {
    const user = userEvent.setup();
    localStorage.setItem("nutriplan.usdaKey", "already-saved");
    render(<DataSourcesPanel />);

    await user.click(screen.getByRole("button", { name: "Save key" }));

    expect(screen.getByRole("status")).toHaveTextContent("Paste a key first.");
    expect(localStorage.getItem("nutriplan.usdaKey")).toBe("already-saved");
  });

  it("saves on Enter without submitting anything else", async () => {
    const user = userEvent.setup();
    render(<DataSourcesPanel />);

    await user.type(screen.getByLabelText("USDA FoodData Central key"), "enter-key{Enter}");

    expect(localStorage.getItem("nutriplan.usdaKey")).toBe("enter-key");
    expect(screen.getByText(/Key saved in this browser/)).toBeInTheDocument();
  });

  it("offers the DEMO_KEY path with USDA limits and fills the field", async () => {
    const user = userEvent.setup();
    render(<DataSourcesPanel />);

    const opener = screen.getByRole("button", { name: "Try DEMO_KEY (no signup)" });
    expect(opener).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(opener);

    const dialog = screen.getByRole("dialog", {
      name: "Try live USDA search without signing up",
    });
    expect(dialog).toHaveTextContent("30 requests per IP address per hour");
    expect(dialog).toHaveTextContent("50 requests per IP address per day");
    const guide = screen.getByRole("link", { name: /USDA API guide/ });
    expect(guide).toHaveAttribute("href", "https://fdc.nal.usda.gov/api-guide.html");
    expect(guide).toHaveAttribute("target", "_blank");
    expect(guide).toHaveAttribute("rel", "noreferrer");

    await user.click(screen.getByRole("button", { name: "Use DEMO_KEY in key field" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("USDA FoodData Central key")).toHaveValue("DEMO_KEY");
    expect(localStorage.getItem("nutriplan.usdaKey")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Press Save key");

    await user.click(screen.getByRole("button", { name: "Save key" }));
    expect(localStorage.getItem("nutriplan.usdaKey")).toBe("DEMO_KEY");
  });

  it("offers the free personal key path and closes on Escape back to the opener", async () => {
    const user = userEvent.setup();
    render(<DataSourcesPanel />);

    const opener = screen.getByRole("button", { name: "Get a personal key" });
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Get a free personal USDA key" });
    expect(dialog).toHaveTextContent("1,000 requests per IP address per hour");
    const signup = screen.getByRole("link", { name: /API key signup/ });
    expect(signup).toHaveAttribute("href", "https://fdc.nal.usda.gov/api-key-signup.html");
    expect(signup).toHaveAttribute("target", "_blank");
    expect(signup).toHaveAttribute("rel", "noreferrer");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
