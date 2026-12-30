import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReleaseNotesProvider } from "@/components/release-notes";
import { ReleaseVersionButton } from "@/components/release-version-button";
import { APP_VERSION, LATEST_RELEASE } from "@/lib/release";
import { RELEASE_SEEN_KEY } from "@/lib/release-storage";

/**
 * The release note is a courtesy, not a gate.
 *
 * A new browser sees the newest note once; dismissing it records the
 * version. The footer mark reopens the same note on demand, and a reload in
 * a browser that has already read this version stays quiet.
 */

function Harness() {
  return (
    <ReleaseNotesProvider>
      <ReleaseVersionButton />
    </ReleaseNotesProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("release notes", () => {
  it("opens once for a version this browser has not seen", async () => {
    render(<Harness />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleName(`What's new in v${APP_VERSION}`);
    expect(screen.getByText(LATEST_RELEASE.summary)).toBeInTheDocument();
    expect(screen.getByText(LATEST_RELEASE.details[0]!)).toBeInTheDocument();
    for (const link of LATEST_RELEASE.links ?? []) {
      expect(screen.getByRole("link", { name: link.label })).toHaveAttribute("href", link.href);
    }
    expect(screen.getByRole("link", { name: "Release history" })).toHaveAttribute(
      "href",
      "/about#release-notes",
    );

    await userEvent.click(screen.getByRole("button", { name: "Got it" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(RELEASE_SEEN_KEY)).toBe(APP_VERSION);
  });

  it("stays quiet in a browser that already read this version", async () => {
    vi.useFakeTimers();
    localStorage.setItem(RELEASE_SEEN_KEY, APP_VERSION);
    render(<Harness />);

    // The dialog is scheduled on the next frame. Advance a frame so a bug
    // that ignores the seen marker has a deterministic chance to appear.
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reopens from the footer mark after it has been dismissed", async () => {
    localStorage.setItem(RELEASE_SEEN_KEY, APP_VERSION);
    render(<Harness />);

    await userEvent.click(
      screen.getByRole("button", { name: new RegExp(`NutriPlan version ${APP_VERSION}`) }),
    );

    expect(await screen.findByRole("dialog")).toHaveAccessibleName(
      `What's new in v${APP_VERSION}`,
    );

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
