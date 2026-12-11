import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActivityPanel } from "@/components/activity-panel";
import type { ActivityDashboard } from "@/lib/ai/activity";

vi.mock("@/app/actions", () => ({
  setActivityRetentionAction: vi.fn().mockResolvedValue({ ok: true }),
}));

const ACTIVITY: ActivityDashboard = {
  groups: [
    {
      key: "ai:plan-1",
      source: "ai",
      groupId: "plan-1",
      title: "Recipe plan (text)",
      purpose: "recipe-plan",
      why: "You asked NutriPlan to plan a recipe.",
      startedAt: "2026-01-01T10:00:00.000Z",
      attempts: 2,
      failedAttempts: 1,
      tokens: 1200,
      latencyMs: 900,
      networkCalls: 2,
      status: "failed",
      events: [
        {
          id: "call-1",
          source: "ai",
          groupId: "plan-1",
          purpose: "recipe-plan",
          title: "Recipe plan (text)",
          detail: "gemini:gemini-flash · text",
          why: "You asked NutriPlan to plan a recipe.",
          status: "failed",
          createdAt: "2026-01-01T10:00:00.000Z",
          latencyMs: 400,
          tokens: 0,
          attempt: 0,
          cache: null,
          network: true,
          counted: true,
          provider: "gemini",
          model: "gemini-flash",
          error: "HTTP 503",
          contextSummary: "Prompt: “spicy paneer bowl”",
        },
        {
          id: "call-2",
          prompt: "1. Dice the onion\n2. Heat the oil",
          source: "ai",
          groupId: "plan-1",
          purpose: "recipe-plan",
          title: "Recipe plan (text)",
          detail: "gemini:gemini-flash · text",
          why: "You asked NutriPlan to plan a recipe.",
          status: "ok",
          createdAt: "2026-01-01T10:00:01.000Z",
          latencyMs: 500,
          tokens: 1200,
          attempt: 1,
          cache: null,
          network: true,
          counted: true,
          provider: "gemini",
          model: "gemini-flash",
          error: null,
          contextSummary: "Prompt: “spicy paneer bowl”",
        },
      ],
    },
    {
      key: "usda:usda-1",
      source: "usda",
      groupId: "usda-1",
      title: "Manual USDA search",
      purpose: "manual-review-search",
      why: "You typed a search in the review row.",
      startedAt: "2026-01-01T10:00:02.000Z",
      attempts: 1,
      failedAttempts: 0,
      tokens: 0,
      latencyMs: 120,
      networkCalls: 1,
      status: "ok",
      events: [],
    },
  ],
  aiAttempts: 2,
  aiFailedAttempts: 1,
  promptTokens: 1000,
  completionTokens: 200,
  usdaNetworkCalls: 1,
  usdaCacheHits: 0,
  generatedAt: "2026-01-01T10:00:03.000Z",
};

describe("ActivityPanel", () => {
  it("summarises spend and explains a group when expanded", async () => {
    const user = userEvent.setup();
    render(<ActivityPanel activity={ACTIVITY} />);
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(screen.getAllByText(/2026-01-01 · 10:00 UTC/).length).toBeGreaterThan(0);
    expect(screen.getByText("Recipe plan (text)")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Recipe plan \(text\)/i }));
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
    expect(screen.getByText(/try 2/i)).toBeInTheDocument();
  });

  it("shows the exact prompt with its line breaks for each AI attempt", async () => {
    const user = userEvent.setup();
    const { container } = render(<ActivityPanel activity={ACTIVITY} />);

    await user.click(screen.getByRole("button", { name: /Recipe plan \(text\)/i }));

    const prompt = container.querySelector("pre");
    expect(prompt?.textContent).toBe("1. Dice the onion\n2. Heat the oil");
  });

  it("shows an explicit unavailable state instead of zero counters", () => {
    render(
      <ActivityPanel
        activity={{
          unavailable: true,
          message: "Activity is temporarily unavailable.",
          groups: [],
          generatedAt: "2026-01-01T10:00:03.000Z",
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Activity unavailable — Activity is temporarily unavailable.",
    );
    expect(screen.queryByText(/No external calls are in the retained log/)).not.toBeInTheDocument();
    expect(screen.queryByText("AI attempts")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter activity" })).not.toBeInTheDocument();
  });

  it("filters to USDA activity only", async () => {
    const user = userEvent.setup();
    render(<ActivityPanel activity={ACTIVITY} />);
    await user.click(screen.getByRole("button", { name: "USDA" }));
    expect(screen.getByText("Manual USDA search")).toBeInTheDocument();
    expect(screen.queryByText("Recipe plan (text)")).not.toBeInTheDocument();
  });

  it("explains an empty AI filter instead of implying the log is broken", async () => {
    const user = userEvent.setup();
    render(
      <ActivityPanel
        activity={{
          ...ACTIVITY,
          groups: ACTIVITY.groups.filter((group) => group.source === "usda"),
          aiAttempts: 0,
          aiFailedAttempts: 0,
          promptTokens: 0,
          completionTokens: 0,
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "AI calls" }));
    expect(screen.getByText(/No AI calls are in the retained log/)).toBeInTheDocument();
  });

  it("keeps the Settings log in a bounded, keyboard-scrollable region", () => {
    render(<ActivityPanel activity={ACTIVITY} scrollable />);

    const log = screen.getByRole("region", { name: "External call activity log" });
    expect(log).toHaveAttribute("tabindex", "0");
    expect(log).toHaveClass("max-h-[24rem]", "overflow-y-auto", "overscroll-contain");
    expect(log).toContainElement(screen.getByRole("button", { name: /Recipe plan \(text\)/i }));
  });

  it("marks the active filter with an accent-bordered, full-contrast state", async () => {
    const user = userEvent.setup();
    render(<ActivityPanel activity={ACTIVITY} />);

    const everything = screen.getByRole("button", { name: "Everything" });
    expect(everything).toHaveAttribute("aria-pressed", "true");
    // text-ink on an accent tint clears 4.5:1 in both themes; text-accent-ink
    // on a solid accent chip does not in dark mode.
    expect(everything).toHaveClass("border-accent", "bg-accent/15", "text-ink");

    await user.click(screen.getByRole("button", { name: "USDA" }));
    expect(everything).toHaveAttribute("aria-pressed", "false");
    expect(everything).not.toHaveClass("bg-accent/15");
    expect(everything).toHaveClass("border-line", "text-muted");
    const usda = screen.getByRole("button", { name: "USDA" });
    expect(usda).toHaveAttribute("aria-pressed", "true");
    expect(usda).toHaveClass("border-accent", "bg-accent/15", "text-ink");
  });

  it("places the retention switch inside the Settings activity panel", () => {
    render(<ActivityPanel activity={ACTIVITY} scrollable retentionEnabled={true} />);

    const panel = screen.getByRole("region", { name: "External call activity" });
    const toggle = screen.getByRole("switch", { name: "Limit call log retention" });
    expect(panel).toContainElement(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/newest 100 AI calls and 100 USDA lookups/i)).toBeInTheDocument();
  });

  it("does not add retention controls to recipe or dialog activity panels", () => {
    render(<ActivityPanel activity={ACTIVITY} />);
    expect(screen.queryByRole("switch", { name: "Limit call log retention" })).not.toBeInTheDocument();
  });
});
