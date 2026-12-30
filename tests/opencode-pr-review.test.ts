import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPENCODE_MODEL,
  DEFAULT_RETRY_DELAYS_MS,
  PROVIDER_API_KEY_ENV,
  apiKeyEnvForModel,
  buildOpenCodeConfig,
  buildReviewPrompt,
  parseOpenCodeError,
  parseOpenCodeOutput,
  providerForModel,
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
    const impact = [
      {
        name: "jsdom",
        bump: "minor",
        scope: "development",
        typePackage: false,
        scripts: [],
        references: [
          {
            path: "vitest.config.ts",
            line: 1,
            area: "project config",
            snippet: 'import react from "@acme/plugin";',
          },
        ],
        referenceCount: 1,
        areas: [{ area: "project config", count: 1 }],
        appSourceCount: 0,
      },
      {
        name: "next",
        bump: "patch",
        scope: "production",
        typePackage: false,
        scripts: [{ name: "build", command: "next build" }],
        references: [
          {
            path: "src/app/page.tsx",
            line: 1,
            area: "app source",
            snippet: 'import Link from "@acme/link";',
          },
        ],
        referenceCount: 1,
        areas: [{ area: "app source", count: 1 }],
        appSourceCount: 1,
      },
    ];
    const prompt = buildReviewPrompt({
      pull: { ...fixture.pull, body: "x".repeat(10_000) },
      files: fixture.files,
      result: fixture.result,
      impact,
    });
    expect(prompt).toContain("untrusted data");
    expect(prompt).toContain("You have no tools");
    expect(prompt).toContain("Do not ask questions or request more context");
    expect(prompt).toContain("Deterministic policy risk tier: medium (routine)");
    expect(prompt).toContain("cannot change the risk tier, labels or auto-merge action");
    expect(prompt).toContain("Dependency updates:");
    expect(prompt).toContain("- jsdom: 31.1.0 -> 31.3.0 (minor, development)");
    expect(prompt).toContain(
      "Repository usage evidence (static scan of the trusted base checkout):",
    );
    expect(prompt).toContain(
      '- jsdom (minor, development): referenced by 1 file in project config (1): vitest.config.ts:1 (import react from "@acme/plugin"); no app-source references.',
    );
    expect(prompt).toContain(
      '- next (patch, production): npm scripts: build (next build); referenced by 1 file in app source (1): src/app/page.tsx:1 (import Link from "@acme/link")',
    );
    expect(prompt).toContain("**Affected areas**, **Review focus**, **Verification**");
    expect(prompt).toContain("[truncated]");
    expect(prompt.length).toBeLessThan(12000);
  });

  it("denies every tool permission in the ephemeral agent config", () => {
    const config = buildOpenCodeConfig("opencode/test-model");
    expect(config.model).toBe("opencode/test-model");
    expect(config.agents["dependency-review"].permissions).toEqual([
      { action: "*", resource: "*", effect: "deny" },
    ]);
    expect(config.agents["dependency-review"].steps).toBe(1);
    expect(config.agents["dependency-review"].system).toContain("Affected areas");
    expect(config.agents["dependency-review"].system).toContain("Do not ask questions");
  });

  it("selects the provider API key variable from the provider/model selector", () => {
    expect(providerForModel("google/gemini-3.8-flash")).toBe("google");
    expect(apiKeyEnvForModel("google/gemini-3.8-flash")).toBe("GEMINI_API_KEY");
    expect(providerForModel("openrouter/anthropic/claude-sonnet-5.5#high")).toBe(
      "openrouter",
    );
    expect(apiKeyEnvForModel("openrouter/anthropic/claude-sonnet-5.5")).toBe(
      "OPENROUTER_API_KEY",
    );
    expect(apiKeyEnvForModel(DEFAULT_OPENCODE_MODEL)).toBe("OPENCODE_API_KEY");
    expect(apiKeyEnvForModel("google/")).toBe("");
    expect(apiKeyEnvForModel("no-slash")).toBe("");
    expect(apiKeyEnvForModel("unknown/model")).toBe("");
    expect(apiKeyEnvForModel("google/gemini 3")).toBe("");
  });

  it("keeps the workflow provider secret allowlist in sync with supported providers", () => {
    const workflow = readFileSync(".github/workflows/dependabot-triage.yml", "utf8");
    for (const secret of Object.values(PROVIDER_API_KEY_ENV)) {
      expect(workflow).toContain(secret + ": ${{ secrets." + secret + " }}");
    }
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
    expect(
      parseOpenCodeError(
        JSON.stringify({
          type: "error",
          error: { name: "APIError", data: { statusCode: 503, message: "Overloaded" } },
        }),
      ),
    ).toBe("APIError (HTTP 503): Overloaded");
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

  it("passes only the selected provider key and model to OpenCode", () => {
    const previousOpenCode = process.env.OPENCODE_API_KEY;
    const previousGemini = process.env.GEMINI_API_KEY;
    process.env.OPENCODE_API_KEY = "should-not-leak";
    process.env.GEMINI_API_KEY = "should-not-leak";
    let capturedEnv: Record<string, string | undefined> | undefined;
    let configModel = "";
    try {
      const review = runOpenCodeReview({
        prompt: "Review safely.",
        apiKey: "gemini-test-key",
        model: "google/gemini-3.8-flash",
        binary: "opencode",
        spawn: spawnStub((_binary, _args, options) => {
          capturedEnv = options.env;
          const config = JSON.parse(readFileSync(join(options.cwd, "opencode.json"), "utf8"));
          configModel = config.model;
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: "text", part: { text: "Gemini review." } })}\n`,
          };
        }),
        timeoutMs: 5000,
      });
      expect(review).toEqual({ ok: true, text: "Gemini review." });
      expect(capturedEnv?.GEMINI_API_KEY).toBe("gemini-test-key");
      expect(capturedEnv?.OPENCODE_API_KEY).toBeUndefined();
      expect(capturedEnv?.GITHUB_TOKEN).toBeUndefined();
      expect(configModel).toBe("google/gemini-3.8-flash");
    } finally {
      if (previousOpenCode === undefined) delete process.env.OPENCODE_API_KEY;
      else process.env.OPENCODE_API_KEY = previousOpenCode;
      if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousGemini;
    }
  });

  it("skips unsupported or keyless models with a clear reason", () => {
    expect(
      runOpenCodeReview({ prompt: "x", apiKey: "test-key", model: "unknown/model" }),
    ).toEqual({
      ok: false,
      skipped: true,
      reason: 'unsupported provider "unknown" in model unknown/model',
    });
    expect(
      runOpenCodeReview({ prompt: "x", apiKey: "test-key", model: "not-a-model" }),
    ).toEqual({
      ok: false,
      skipped: true,
      reason: 'invalid model "not-a-model"; expected provider/model',
    });
    expect(
      runOpenCodeReview({
        prompt: "x",
        apiKey: "",
        model: "google/gemini-3.8-flash",
      }),
    ).toEqual({
      ok: false,
      skipped: true,
      reason: 'API key for provider "google" is not configured',
    });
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
      retryDelaysMs: [],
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
        retryDelaysMs: [],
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
        retryDelaysMs: [],
      }),
    ).toEqual({
      ok: false,
      reason:
        "OpenCode returned no advisory text: provider.free-limit (HTTP 429): Free usage limit reached.",
    });
  });

  it("retries rate-limit and transient failures with backoff, then succeeds", () => {
    const responses = [
      {
        status: 1,
        stdout: `${JSON.stringify({
          type: "error",
          error: { type: "provider.rate-limit", status: 429, message: "Resource exhausted." },
        })}\n`,
      },
      {
        status: 1,
        stdout: `${JSON.stringify({
          type: "error",
          error: { type: "provider.unavailable", status: 503, message: "Service unavailable." },
        })}\n`,
      },
      {
        status: 0,
        stdout: `${JSON.stringify({ type: "text", part: { text: "Recovered." } })}\n`,
      },
    ];
    let calls = 0;
    const delays: number[] = [];
    const logs: string[] = [];
    const review = runOpenCodeReview({
      prompt: "Review safely.",
      apiKey: "test-key",
      model: "google/gemini-flash-lite-latest",
      spawn: spawnStub(() => responses[calls++]),
      retryDelaysMs: [1000, 2000],
      sleep: (ms: number) => {
        delays.push(ms);
      },
      log: (line: string) => {
        logs.push(line);
      },
    });

    expect(review).toEqual({ ok: true, text: "Recovered." });
    expect(calls).toBe(3);
    expect(delays).toEqual([1000, 2000]);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("attempt 1/3");
    expect(logs[0]).toContain("provider.rate-limit (HTTP 429)");
    expect(logs[0]).toContain("retrying in 1s");
    expect(logs[1]).toContain("attempt 2/3");
    expect(logs[1]).toContain("provider.unavailable (HTTP 503)");
    expect(logs[1]).toContain("retrying in 2s");
  });

  it("stops after the configured retry limit with the final sanitized reason", () => {
    const errorEvent = `${JSON.stringify({
      type: "error",
      error: { type: "provider.free-limit", status: 429, message: "Free usage limit reached." },
    })}\n`;
    let calls = 0;
    const delays: number[] = [];
    const logs: string[] = [];
    const review = runOpenCodeReview({
      prompt: "Review safely.",
      apiKey: "test-key",
      spawn: spawnStub(() => {
        calls += 1;
        return { status: 1, stdout: errorEvent };
      }),
      sleep: (ms: number) => {
        delays.push(ms);
      },
      log: (line: string) => {
        logs.push(line);
      },
    });

    expect(review).toEqual({
      ok: false,
      reason:
        "OpenCode exited with status 1: provider.free-limit (HTTP 429): Free usage limit reached.",
    });
    expect(calls).toBe(DEFAULT_RETRY_DELAYS_MS.length + 1);
    expect(delays).toEqual([...DEFAULT_RETRY_DELAYS_MS]);
    expect(logs).toHaveLength(DEFAULT_RETRY_DELAYS_MS.length);
    expect(logs[0]).toContain("retrying in 15s");
    expect(logs[1]).toContain("retrying in 45s");
  });

  it("does not retry authentication or invalid-model failures", () => {
    let calls = 0;
    const delays: number[] = [];
    const logs: string[] = [];
    const review = runOpenCodeReview({
      prompt: "Review safely.",
      apiKey: "test-key",
      model: "google/gemini-flash-lite-latest",
      spawn: spawnStub(() => {
        calls += 1;
        return {
          status: 1,
          stdout: `${JSON.stringify({
            type: "error",
            error: { type: "provider.auth", status: 401, message: "Invalid API key." },
          })}\n`,
        };
      }),
      retryDelaysMs: [1000, 2000],
      sleep: (ms: number) => {
        delays.push(ms);
      },
      log: (line: string) => {
        logs.push(line);
      },
    });

    expect(calls).toBe(1);
    expect(delays).toEqual([]);
    expect(logs).toEqual([]);
    expect(review).toEqual({
      ok: false,
      reason: "OpenCode exited with status 1: provider.auth (HTTP 401): Invalid API key.",
    });
  });

  it("retries a timed-out model call before succeeding", () => {
    let calls = 0;
    const delays: number[] = [];
    const review = runOpenCodeReview({
      prompt: "Review safely.",
      apiKey: "test-key",
      spawn: spawnStub(() => {
        calls += 1;
        if (calls === 1) return { status: null, stdout: "", error: { code: "ETIMEDOUT" } };
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: "text", part: { text: "After timeout." } })}\n`,
        };
      }),
      retryDelaysMs: [500],
      sleep: (ms: number) => {
        delays.push(ms);
      },
    });

    expect(review).toEqual({ ok: true, text: "After timeout." });
    expect(calls).toBe(2);
    expect(delays).toEqual([500]);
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

  it("reads the selected provider key from the environment", async () => {
    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "env-gemini-key";
    let capturedEnv: Record<string, string | undefined> | undefined;
    try {
      const review = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        model: "google/gemini-3.8-flash",
        fetchImpl: makeTriageFetch(),
        apiUrl: "https://api.github.test",
        binary: "opencode",
        spawn: spawnStub((_binary, _args, options) => {
          capturedEnv = options.env;
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: "text", part: { text: "Gemini advisory." } })}\n`,
          };
        }),
        log: () => {},
      });
      expect(review).toEqual({ ok: true, text: "Gemini advisory." });
      expect(capturedEnv?.GEMINI_API_KEY).toBe("env-gemini-key");
    } finally {
      if (previous === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
    }
  });

  it("passes repository usage evidence from the base checkout into the prompt", async () => {
    const root = mkdtempSync(join(tmpdir(), "nutriplan-opencode-impact-"));
    mkdirSync(join(root, "src"), { recursive: true });
    const importLine = ["import", "Link", "from", '"next/link";'].join(" ");
    writeFileSync(join(root, "src", "page.tsx"), `${importLine}\n`);
    let capturedPrompt = "";
    try {
      const review = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        fetchImpl: makeTriageFetch(),
        apiUrl: "https://api.github.test",
        repositoryRoot: root,
        apiKey: "test-key",
        model: "opencode/test-model",
        binary: "opencode",
        spawn: spawnStub((_binary, args) => {
          capturedPrompt = args[args.length - 1];
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: "text", part: { text: "Impact ready." } })}\n`,
          };
        }),
        log: () => {},
      });
      expect(review).toEqual({ ok: true, text: "Impact ready." });
      expect(capturedPrompt).toContain(
        "Repository usage evidence (static scan of the trusted base checkout):",
      );
      expect(capturedPrompt).toContain("src/page.tsx:1");
      expect(capturedPrompt).toContain("next");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a missing or unsupported model provider without calling GitHub", async () => {
    const previousGemini = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const fetchImpl = (() => {
      throw new Error("should not fetch");
    }) as unknown as typeof fetch;
    const logs: string[] = [];
    try {
      const missing = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        model: "google/gemini-3.8-flash",
        apiKey: "",
        fetchImpl,
        log: (line: string) => logs.push(line),
      });
      expect(missing).toEqual({
        ok: false,
        skipped: true,
        reason:
          'API key for provider "google" is not configured for model google/gemini-3.8-flash',
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("OpenCode advisory review not available");
      expect(logs[0]).toContain('API key for provider "google" is not configured');
      expect(logs[0]).not.toContain("test-token");

      const unsupportedLogs: string[] = [];
      const unsupported = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        model: "unknown/model",
        apiKey: "test-key",
        fetchImpl,
        log: (line: string) => unsupportedLogs.push(line),
      });
      expect(unsupported).toMatchObject({ ok: false, skipped: true });
      expect(unsupported.reason).toMatch(/unsupported OpenCode provider "unknown"/);
      expect(unsupportedLogs.join("\n")).toMatch(/supported: /);
    } finally {
      if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousGemini;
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
        retryDelaysMs: [],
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

  it("retries an advisory run and logs rate-limit recovery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nutriplan-opencode-test-"));
    const output = join(dir, "review.md");
    const logs: string[] = [];
    const delays: number[] = [];
    let calls = 0;

    try {
      const review = await runAdvisoryReview({
        repo: "owner/repo",
        number: 42,
        token: "test-token",
        outputPath: output,
        fetchImpl: makeTriageFetch(),
        apiUrl: "https://api.github.test",
        apiKey: "test-key",
        model: "google/gemini-flash-lite-latest",
        binary: "opencode",
        spawn: spawnStub(() => {
          calls += 1;
          if (calls === 1) {
            return {
              status: 1,
              stdout: `${JSON.stringify({
                type: "error",
                error: { type: "provider.rate-limit", status: 429, message: "Too many requests." },
              })}\n`,
            };
          }
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: "text", part: { text: "Recovered advisory." } })}\n`,
          };
        }),
        retryDelaysMs: [1000],
        sleep: (ms: number) => {
          delays.push(ms);
        },
        log: (line: string) => {
          logs.push(line);
        },
      });

      expect(review).toEqual({ ok: true, text: "Recovered advisory." });
      expect(calls).toBe(2);
      expect(delays).toEqual([1000]);
      expect(logs).toHaveLength(2);
      expect(logs[0]).toContain("attempt 1/2");
      expect(logs[0]).toContain("provider.rate-limit (HTTP 429)");
      expect(logs[1]).toContain("OpenCode advisory review ready");
      expect(readFileSync(output, "utf8")).toBe("Recovered advisory.\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
