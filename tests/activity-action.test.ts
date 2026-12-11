import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The activity refresh is a local read behind a public action boundary.
 * A read failure must be an explicit unavailable state, never a plausible
 * zero ledger, and a caller cannot ask for thousands of SQL placeholders.
 */

const activityForScope = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/activity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/activity")>();
  return {
    ...actual,
    activityForScope: (groupIds: string[], entityId?: string) =>
      activityForScope(groupIds, entityId),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));

let dir: string;
let actions: typeof import("@/app/actions");

const DASHBOARD = {
  groups: [],
  aiAttempts: 3,
  aiFailedAttempts: 1,
  promptTokens: 10,
  completionTokens: 20,
  usdaNetworkCalls: 1,
  usdaCacheHits: 2,
  generatedAt: "2026-01-01T00:00:00.000Z",
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "nutriplan-activity-action-"));
  vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
  vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
  actions = await import("@/app/actions");
});

beforeEach(() => {
  activityForScope.mockReset();
  activityForScope.mockReturnValue(DASHBOARD);
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("getActivityAction", () => {
  it("returns the real dashboard for a bounded request", async () => {
    const result = await actions.getActivityAction({
      groupIds: ["plan-1", "plan-2"],
      entityId: "recipe-1",
    });

    expect(activityForScope).toHaveBeenCalledWith(["plan-1", "plan-2"], "recipe-1");
    expect(result).toEqual(DASHBOARD);
    expect(result).not.toHaveProperty("unavailable");
  });

  it.each([
    ["too many ids", { groupIds: Array.from({ length: 101 }, (_, i) => `g-${i}`) }],
    ["an over-long id", { groupIds: ["x".repeat(201)] }],
    ["an over-long entity", { entityId: "x".repeat(201) }],
  ])("rejects %s before touching the ledger", async (_label, input) => {
    const result = await actions.getActivityAction(input);

    expect(activityForScope).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      unavailable: true,
      message: "That activity request is too large.",
      groups: [],
    });
    expect(result).not.toHaveProperty("aiAttempts");
  });

  it("surfaces a failed ledger read without inventing zero counters", async () => {
    activityForScope.mockImplementationOnce(() => {
      throw new Error("database is locked");
    });

    const result = await actions.getActivityAction({ groupIds: ["plan-1"] });

    expect(result).toMatchObject({
      unavailable: true,
      message: "Activity is temporarily unavailable.",
      groups: [],
    });
    expect(result).not.toHaveProperty("aiAttempts");
    expect(result).not.toHaveProperty("promptTokens");
  });
});
