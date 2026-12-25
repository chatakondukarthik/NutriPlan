import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOpenCodeConfig,
  buildReviewPrompt,
  parseOpenCodeError,
  parseOpenCodeOutput,
  runAdvisoryReview,
  runOpenCodeReview,
} from "../scripts/opencode-pr-review.mjs";

const fixture = {
  pull: {
    title: "Bump the minor-and-patch group with 2 updates",
    body: "Updates next from 16.5.1 to 16.5.3 and jsdom from 31.1.0 to 31.3.0. Security fixes included.",
  },
  files: [{ filename: "package.json" }, { filename: "package-lock.json" }],
  result: {
    verdict: "routine",
    risk: "medium",
    updates: [
      { name: "jsdom", from: "31.1.0", to: "31.3.0", bump: "minor", scope: "development" },
      { name: "next", from: "16.5.1", to: "16.5.3", bump: "patch", scope: "production" },
    ],
    flags: [],
    notes: ["Framework pin changed: `next` `16.5.1` → `16.5.3`."],
  },
};

const spawnStub = (
  impl: (
    binary: string,
    args: string[],
    options: { cwd: string; env: Record<string, string | undefined> },
  ) => unknown,
) => impl as unknown as typeof spawnSync;

function makeTriageFetch() {
  const basePackage = { name: "nutriplan", version: "0.3.0", dependencies: { next: "16.5.1" } };
  const headPackage = { ...basePackage, dependencies: { next: "16.5.3" } };
  const baseLock = {
    lockfileVersion: 3,
    packages: {
      "": { dependencies: basePackage.dependencies },
      "node_modules/next": { version: "16.5.1" },
    },
  };
  const headLock = {
    lockfileVersion: 3,
    packages: {
      "": { dependencies: headPackage.dependencies },
      "node_modules/next": { version: "16.5.3" },
    },
  };
  const pull = {
    number: 42,
    title: "Bump next from 16.5.1 to 16.5.3",
    body: "",
    user: { login: "dependabot[bot]" },
    head: { repo: { full_name: "owner/repo" }, sha: "head-sha" },
    base: { sha: "base-sha" },
    labels: [],
  };
  const fakeFetch = async (url: string) => {
    const path = url.replace("https://api.github.test", "");
    const ok = (data: unknown, raw = false) => ({
      ok: true,
      status: 200,
      text: async () => (raw ? String(data) : JSON.stringify(data)),
      json: async () => data,
    });
    if (path === "/repos/owner/repo/pulls/42") return ok(pull);
    if (path.startsWith("/repos/owner/repo/pulls/42/files"))
      return ok([{ filename: "package.json" }, { filename: "package-lock.json" }]);
    if (path.startsWith("/repos/owner/repo/contents/package.json?ref=base-sha"))
      return ok(JSON.stringify(basePackage), true);
    if (path.startsWith("/repos/owner/repo/contents/package.json?ref=head-sha"))
      return ok(JSON.stringify(headPackage), true);
    if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=base-sha"))
      return ok(JSON.stringify(baseLock), true);
    if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=head-sha"))
      return ok(JSON.stringify(headLock), true);
    throw new Error(`Unexpected request: ${path}`);
  };
  return fakeFetch as unknown as typeof fetch;
}

describe("OpenCode advisory review", () => {
  it("builds a bounded prompt that treats PR text as untrusted data", () => {
    const prompt = buildReviewPrompt({
      pull: { ...fixture.pull, body: "x".repeat(10_000) },
      files: fixture.files,
      result: fixture.result,
    });
    expect(prompt).toContain("untrusted data");
    expect(prompt).toContain("You have no tools");
    expect(prompt).toContain("Deterministic policy risk tier: medium (routine)");
    expect(prompt).toContain("cannot change the risk tier, labels or auto-merge action");
    expect(prompt).toContain("Dependency updates:");
    expect(prompt).toContain("- jsdom: 31.1.0 -> 31.3.0 (minor, development)");
    expect(prompt).toContain("[truncated]");
    expect(prompt.length).toBeLessThan(8000);
  });

  it("denies every tool permission in the ephemeral agent config", () => {
    const config = buildOpenCodeConfig("opencode/test-model");
    expect(config.model).toBe("opencode/test-model");
    expect(config.agents["dependency-review"].permissions).toEqual([
      { action: "*", resource: "*", effect: "deny" },
    ]);
    expect(config.agents["dependency-review"].steps).toBe(1);
  });

  it("parses text events from OpenCode JSON lines and ignores other events", () => {
    const stdout = [
      JSON.stringify({ type: "step_start" }),
      JSON.stringify({ type: "text", part: { text: "First part." } }),
      "not json",
      JSON.stringify({ type: "text", part: { text: "Second part." } }),
      JSON.stringify({ type: "error", error: { message: "ignored" } }),
      JSON.stringify({ type: "step_finish" }),
    ].join("\n");
    expect(parseOpenCodeOutput(stdout)).toBe("First part.\n\nSecond part.");
    expect(parseOpenCodeOutput("")).toBe("");
  });

  it("extracts a bounded sanitized reason from structured OpenCode error events", () => {
    const stdout = [
      "not json",
      JSON.stringify({
        type: "error",
        error: {
          type: "provider.free-limit",
          status: 429,
          message: `Free usage limit reached.\nRetry\u0007 later ${"x".repeat(400)}`,
        },
      }),
      JSON.stringify({ type: "error", error: { type: "later", message: "ignored" } }),
    ].join("\n");
    const reason = parseOpenCodeError(stdout);
    expect(reason).toMatch(/^provider\.free-limit \(HTTP 429\): Free usage limit reached\. Retry later/);
    expect(reason).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(reason.length).toBeLessThanOrEqual(80 + " (HTTP 429): ".length + 200);
    expect(reason).not.toContain("ignored");
    expect(parseOpenCodeError(JSON.stringify({ type: "text", part: { text: "ok" } }))).toBe("");
    expect(parseOpenCodeError(JSON.stringify({ type: "error", error: { status: 99 } }))).toBe(
      "error",
    );
  });

  it("runs the model in an isolated temp directory with no GitHub token and cleans up", () => {
    let captured:
      | { binary: string; args: string[]; cwd: string; env: Record<string, string | undefined> }
      | undefined;
    const fakeSpawn = (
      binary: string,
      args: string[],
      options: { cwd: string; env: Record<string, string | undefined> },
    ) => {
      captured = { binary, args, cwd: options.cwd, env: options.env };
      const config = JSON.parse(readFileSync(join(options.cwd, "opencode.json"), "utf8"));
      expect(config.agents["dependency-review"].permissions[0].effect).toBe("deny");
      expect(options.env.OPENCODE_API_KEY).toBe("test-opencode-key");
      expect(options.env.GITHUB_TOKEN).toBeUndefined();
      expect(options.env.GH_TOKEN).toBeUndefined();
      return {
        status: 0,
        stdout: `${JSON.stringify({ type: "text", part: { text: "Looks routine." } })}\n`,
      };
    };
    const review = runOpenCodeReview({
      prompt: "Review this safely.",
      apiKey: "test-opencode-key",
      model: "opencode/test-model",
      binary: "opencode",
      spawn: spawnStub(fakeSpawn),
      timeoutMs: 5000,
    });

    expect(review).toEqual({ ok: true, text: "Looks routine." });
    expect(captured?.binary).toBe("opencode");
    expect(captured?.args).toEqual([
      "run",
      "--standalone",
      "--agent",
      "dependency-review",
      "--format",
      "json",
      "Review this safely.",
    ]);
    expect(existsSync(captured!.cwd)).toBe(false);
  });

  it("skips cleanly without an API key and reports failed runs without throwing", () => {
    expect(runOpenCodeReview({ prompt: "x", apiKey: "" })).toMatchObject({
      ok: false,
      skipped: true,
    });
    const failed = runOpenCodeReview({
      prompt: "x",
      apiKey: "test-key",
      spawn: spawnStub(() => ({ status: 1, stdout: "" })),
    });
    expect(failed.ok).toBe(false);
    expect(failed.reason).toMatch(/status 1/);
    const timeout = runOpenCodeReview({
      prompt: "x",
      apiKey: "test-key",
      spawn: spawnStub(() => ({ status: null, stdout: "", error: { code: "ETIMEDOUT" } })),
    });
    expect(timeout.reason).toMatch(/timed out/);
  });

  it("reports structured error details when OpenCode fails or returns no text", () => {
    const errorEvent = `${JSON.stringify({
      type: "error",
      error: { type: "provider.free-limit", status: 429, message: "Free usage limit reached." },
    })}\n`;
    expect(
      runOpenCodeReview({
        prompt: "x",
        apiKey: "test-key",
        spawn: spawnStub(() => ({ status: 1, stdout: errorEvent })),
      }),
    ).toEqual({
      ok: false,
      reason:
        "OpenCode exited with status 1: provider.free-limit (HTTP 429): Free usage limit reached.",
    });
    expect(
      runOpenCodeReview({
        prompt: "x",
        apiKey: "test-key",
        spawn: spawnStub(() => ({ status: 0, stdout: errorEvent })),
      }),
    ).toEqual({
      ok: false,
      reason:
        "OpenCode returned no advisory text: provider.free-limit (HTTP 429): Free usage limit reached.",
    });
  });

  it("writes the advisory file only after a successful review", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nutriplan-opencode-test-"));
    const output = join(dir, "nested", "review.md");

    try {
      const review = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        outputPath: output,
        fetchImpl: makeTriageFetch(),
        apiUrl: "https://api.github.test",
        apiKey: "test-key",
        model: "opencode/test-model",
        binary: "opencode",
        spawn: spawnStub(() => ({
          status: 0,
          stdout: `${JSON.stringify({ type: "text", part: { text: "Advisory review text." } })}\n`,
        })),
        log: () => {},
      });
      expect(review).toEqual({ ok: true, text: "Advisory review text." });
      expect(readFileSync(output, "utf8")).toBe("Advisory review text.\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("logs a sanitized unavailable reason and writes no file when the advisory fails", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nutriplan-opencode-test-"));
    const output = join(dir, "review.md");
    const logs: string[] = [];

    try {
      const review = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        outputPath: output,
        fetchImpl: makeTriageFetch(),
        apiUrl: "https://api.github.test",
        apiKey: "test-key",
        model: "opencode/test-model",
        binary: "opencode",
        spawn: spawnStub(() => ({
          status: 1,
          stdout: `${JSON.stringify({
            type: "error",
            error: {
              type: "provider.free-limit",
              status: 429,
              message: "Free usage limit reached.",
            },
          })}\n`,
        })),
        log: (line: string) => {
          logs.push(line);
        },
      });
      expect(review).toEqual({
        ok: false,
        reason:
          "OpenCode exited with status 1: provider.free-limit (HTTP 429): Free usage limit reached.",
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("OpenCode advisory review not available");
      expect(logs[0]).toContain("provider.free-limit (HTTP 429): Free usage limit reached.");
      expect(existsSync(output)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
