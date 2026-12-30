import { afterEach, describe, expect, it, vi } from "vitest";

// Reaching the config guard must not touch the network or the database. The
// point of this test is the message the household sees when AI is not ready.
vi.mock("@/lib/ai/client", () => ({
  getAiConfig: () => ({ provider: "google" }),
  isAiEnabled: () => true,
  complete: vi.fn(),
}));
vi.mock("@/lib/ai/secrets", () => ({
  hasKey: () => false,
  getKey: () => null,
  getKeyForHost: () => null,
}));

import { planRecipeFromPrompt } from "@/lib/ai-generate-recipe";
import { publicError } from "@/lib/security/errors";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AI planning failures (R-02)", () => {
  it("surfaces the actionable no-key message through publicError", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = await planRecipeFromPrompt("simple paneer bhurji").catch((cause) => cause);
    expect(error).toBeInstanceOf(Error);
    expect(publicError("Could not plan that recipe.", error)).toBe(
      "No AI key configured. Add one in Settings.",
    );
    expect(log).toHaveBeenCalledWith("No AI key configured. Add one in Settings.");
  });

  it("surfaces the empty-prompt guidance instead of a generic failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = await planRecipeFromPrompt("   ").catch((cause) => cause);
    expect(publicError("Could not plan that recipe.", error)).toMatch(/ask me something first/i);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/ask me something first/i),
    );
  });
});
