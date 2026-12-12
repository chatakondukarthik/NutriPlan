import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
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
});
