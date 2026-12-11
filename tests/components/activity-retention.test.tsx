import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityRetentionControl } from "@/components/activity-retention";

const setActivityRetentionAction = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions", () => ({ setActivityRetentionAction }));

beforeEach(() => {
  setActivityRetentionAction.mockReset();
  setActivityRetentionAction.mockResolvedValue({ ok: true, aiDeleted: 2, usdaDeleted: 1 });
});

describe("ActivityRetentionControl", () => {
  it("ships with the bounded, 30-day setting selected", () => {
    render(<ActivityRetentionControl initial={true} />);
    const toggle = screen.getByRole("switch", { name: "Limit call log retention" });

    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/newest 100 AI calls and 100 USDA lookups/i)).toBeInTheDocument();
    expect(screen.getByText(/older than 30 days/i)).toBeInTheDocument();
    expect(screen.getByText(/On · 100 per log · 30 days/i)).toBeInTheDocument();
  });

  it("can turn retention off and reports what was pruned when it is on", async () => {
    const user = userEvent.setup();
    render(<ActivityRetentionControl initial={true} />);
    const toggle = screen.getByRole("switch", { name: "Limit call log retention" });

    await user.click(toggle);
    await waitFor(() => expect(setActivityRetentionAction).toHaveBeenCalledWith(false));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
    expect(screen.getByText(/all rows kept until you clear them/i)).toBeInTheDocument();

    await user.click(toggle);
    await waitFor(() => expect(setActivityRetentionAction).toHaveBeenCalledWith(true));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(await screen.findByText("Saved. Removed 3 old log rows.")).toBeInTheDocument();
  });

  it("rolls the switch back when saving fails", async () => {
    const user = userEvent.setup();
    setActivityRetentionAction.mockResolvedValueOnce({ ok: false, message: "Could not save." });
    render(<ActivityRetentionControl initial={true} />);
    const toggle = screen.getByRole("switch", { name: "Limit call log retention" });

    await user.click(toggle);

    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("Could not save.")).toBeInTheDocument();
  });
});
