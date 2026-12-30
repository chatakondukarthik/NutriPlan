import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ReleaseHistory } from "@/components/release-history";
import { RELEASES, type ReleaseNote } from "@/lib/release";

const DEFAULT_VISIBLE = Math.min(3, RELEASES.length);

function matchesRelease(release: ReleaseNote) {
  return (name: string) => name.includes(`v${release.version}`);
}

function releaseButton(release: ReleaseNote): HTMLElement {
  return screen.getByRole("button", { name: matchesRelease(release) });
}

function queryReleaseButton(release: ReleaseNote): HTMLElement | null {
  return screen.queryByRole("button", { name: matchesRelease(release) });
}

describe("release history", () => {
  it("keeps the newest release open and older releases as summaries in a scroll area", () => {
    render(<ReleaseHistory />);
    const list = screen.getByRole("list", { name: "Releases" });
    expect(list).toHaveClass(
      "scroll-stable",
      "max-h-[32rem]",
      "overflow-y-auto",
      "overscroll-contain",
    );
    expect(list.children).toHaveLength(DEFAULT_VISIBLE);

    const latest = RELEASES[0]!;
    const latestButton = releaseButton(latest);
    expect(latestButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Current")).toBeInTheDocument();
    expect(screen.getByText(latest.details[0]!)).toBeInTheDocument();

    const panel = document.getElementById(latestButton.getAttribute("aria-controls")!);
    expect(panel).not.toBeNull();
    expect(panel).toContainElement(screen.getByText(latest.details[0]!));

    for (const release of RELEASES.slice(1, DEFAULT_VISIBLE)) {
      const button = releaseButton(release);
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByText(release.summary)).toBeInTheDocument();
      expect(screen.queryByText(release.details[0]!)).not.toBeInTheDocument();
    }

    for (const release of RELEASES.slice(DEFAULT_VISIBLE)) {
      expect(queryReleaseButton(release)).not.toBeInTheDocument();
    }
  });

  it("limits the visible releases and reveals the rest on demand", async () => {
    render(<ReleaseHistory />);
    const list = screen.getByRole("list", { name: "Releases" });
    const picker = screen.getByRole("group", { name: "Releases to show" });

    expect(screen.getByText(/Showing .* of .* public/i)).toBeInTheDocument();
    expect(
      within(picker).getByRole("button", { name: String(DEFAULT_VISIBLE) }),
    ).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(picker).getByRole("button", { name: "2" }));

    expect(within(picker).getByRole("button", { name: "2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(list.children).toHaveLength(2);
    expect(queryReleaseButton(RELEASES[2]!)).not.toBeInTheDocument();

    await userEvent.click(within(picker).getByRole("button", { name: "All" }));

    expect(within(picker).getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(list.children).toHaveLength(RELEASES.length);
    for (const release of RELEASES.slice(1)) {
      expect(releaseButton(release)).toHaveAttribute("aria-expanded", "false");
    }
  });

  it("expands an older release into the full explanation, changes, and action links", async () => {
    render(<ReleaseHistory />);
    const older = RELEASES[1]!;
    const button = releaseButton(older);

    await userEvent.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(older.details[0]!)).toBeInTheDocument();
    for (const change of older.changes) {
      expect(screen.getByText(change)).toBeInTheDocument();
    }
    for (const link of older.links ?? []) {
      const action = screen.getByRole("link", { name: link.label });
      expect(action).toHaveAttribute("href", link.href);
      expect(action).toHaveClass("rounded-lg", "border");
    }
    expect(screen.queryByRole("button", { name: "Open recipes" })).not.toBeInTheDocument();

    await userEvent.click(button);

    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(older.details[0]!)).not.toBeInTheDocument();
  });

  it("expands and collapses every release at once", async () => {
    render(<ReleaseHistory />);

    await userEvent.click(screen.getByRole("button", { name: "Expand all" }));

    expect(screen.getByRole("button", { name: "Collapse all" })).toBeInTheDocument();
    for (const release of RELEASES.slice(0, DEFAULT_VISIBLE)) {
      expect(releaseButton(release)).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText(release.details[0]!)).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(screen.getByRole("button", { name: "Expand all" })).toBeInTheDocument();
    for (const release of RELEASES.slice(0, DEFAULT_VISIBLE)) {
      expect(releaseButton(release)).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText(release.details[0]!)).not.toBeInTheDocument();
    }
  });
});
