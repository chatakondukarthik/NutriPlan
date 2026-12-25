import { describe, expect, it } from "vitest";
import {
  COMMENT_MARKER,
  analyzeDependencyChanges,
  classifyBump,
  evaluatePullRequest,
  isDependabotPullRequest,
  parseSemver,
  runTriage,
  sanitizeReviewText,
} from "../scripts/dependabot-triage.mjs";

const REPO = "chatakondukarthik/NutriPlan";

type PackageLike = {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  [key: string]: unknown;
};

type LockLike = {
  lockfileVersion: number;
  packages: Record<
    string,
    { version?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  >;
};

function makeLock(pkg: PackageLike, versions: Record<string, string>, lockfileVersion = 3): LockLike {
  const packages: LockLike["packages"] = {
    "": {
      ...(pkg.dependencies ? { dependencies: pkg.dependencies } : {}),
      ...(pkg.devDependencies ? { devDependencies: pkg.devDependencies } : {}),
    },
  };
  for (const [name, version] of Object.entries(versions)) {
    packages[`node_modules/${name}`] = { version };
  }
  return { lockfileVersion, packages };
}

function makePull(overrides: Record<string, unknown> = {}) {
  return {
    number: 42,
    title: "Bump the minor-and-patch group with 3 updates",
    body: "",
    user: { login: "dependabot[bot]" },
    head: { repo: { full_name: REPO }, sha: "head-sha" },
    base: { sha: "base-sha" },
    labels: [],
    ...overrides,
  };
}

function makeFixture() {
  const basePackage: PackageLike = {
    name: "nutriplan",
    version: "0.3.0",
    scripts: { test: "vitest run" },
    dependencies: { motion: "^15.0.2", next: "16.5.1" },
    devDependencies: { jsdom: "^31.1.0" },
  };
  const headPackage: PackageLike = {
    ...basePackage,
    dependencies: { motion: "^15.0.3", next: "16.5.3" },
    devDependencies: { jsdom: "^31.3.0" },
  };
  const baseVersions = { motion: "15.0.2", next: "16.5.1", jsdom: "31.1.0" };
  const headVersions = { motion: "15.0.3", next: "16.5.3", jsdom: "31.3.0" };
  return {
    pull: makePull(),
    files: [{ filename: "package.json" }, { filename: "package-lock.json" }],
    basePackage,
    headPackage,
    baseLock: makeLock(basePackage, baseVersions),
    headLock: makeLock(headPackage, headVersions),
  };
}

function evaluate(overrides: Record<string, unknown> = {}) {
  return evaluatePullRequest({ ...makeFixture(), ...overrides });
}

describe("Dependabot dependency analysis", () => {
  it("classifies semver bumps and rejects ambiguous changes", () => {
    expect(parseSemver("31.3.0")).toEqual({ major: 31, minor: 3, patch: 0, prerelease: "" });
    expect(parseSemver("v1.2.3-beta.1")).not.toBeNull();
    expect(parseSemver("latest")).toBeNull();
    expect(classifyBump("1.2.3", "1.2.4")).toBe("patch");
    expect(classifyBump("1.2.3", "1.3.0")).toBe("minor");
    expect(classifyBump("1.2.3", "2.0.0")).toBe("major");
    expect(classifyBump("2.0.0", "1.9.9")).toBe("downgrade");
    expect(classifyBump("1.2.3", "1.2.4-beta.1")).toBe("prerelease");
    expect(classifyBump("1.2.3", "unknown")).toBe("unknown");
    expect(classifyBump("1.2.3", "1.2.3")).toBe("unchanged");
  });

  it("reads resolved versions from the lockfile and flags major updates", () => {
    const basePackage = {
      dependencies: { motion: "^15.0.2", next: "16.5.1" },
      devDependencies: { jsdom: "^31.1.0" },
    };
    const headPackage = {
      dependencies: { motion: "^15.0.3", next: "17.0.0" },
      devDependencies: { jsdom: "^31.3.0" },
    };
    const result = analyzeDependencyChanges({
      basePackage,
      headPackage,
      baseLock: makeLock(basePackage, { motion: "15.0.2", next: "16.5.1", jsdom: "31.1.0" }),
      headLock: makeLock(headPackage, { motion: "15.0.3", next: "17.0.0", jsdom: "31.3.0" }),
    });
    expect(result.updates).toEqual([
      {
        name: "jsdom",
        from: "31.1.0",
        to: "31.3.0",
        fromSpec: "^31.1.0",
        toSpec: "^31.3.0",
        bump: "minor",
        scope: "development",
      },
      {
        name: "motion",
        from: "15.0.2",
        to: "15.0.3",
        fromSpec: "^15.0.2",
        toSpec: "^15.0.3",
        bump: "patch",
        scope: "production",
      },
      {
        name: "next",
        from: "16.5.1",
        to: "17.0.0",
        fromSpec: "16.5.1",
        toSpec: "17.0.0",
        bump: "major",
        scope: "production",
      },
    ]);
    expect(result.flags.join("\n")).toMatch(/Major update: `next` 16\.5\.1 → 17\.0\.0/);
  });

  it("flags added and removed direct dependencies", () => {
    const before = { dependencies: { clsx: "^2.1.1", motion: "^15.0.2" } };
    const after = { dependencies: { motion: "^15.0.3", "sql.js": "^1.17.0" } };
    const result = analyzeDependencyChanges({
      basePackage: before,
      headPackage: after,
      baseLock: makeLock(before, { clsx: "2.1.1", motion: "15.0.2" }),
      headLock: makeLock(after, { motion: "15.0.3", "sql.js": "1.17.0" }),
    });
    expect(result.updates.map((update: { bump: string }) => update.bump)).toContain("added");
    expect(result.updates.map((update: { bump: string }) => update.bump)).toContain("removed");
    expect(result.flags.join("\n")).toMatch(/Added dependency `sql\.js`/);
    expect(result.flags.join("\n")).toMatch(/Removed dependency `clsx`/);
  });
});

describe("Dependabot policy evaluation", () => {
  it("accepts only same-repository Dependabot pull requests", () => {
    expect(isDependabotPullRequest(makePull(), REPO)).toBe(true);
    expect(isDependabotPullRequest(makePull({ user: { login: "someone" } }), REPO)).toBe(false);
    expect(
      isDependabotPullRequest(
        makePull({ head: { repo: { full_name: "fork/NutriPlan" }, sha: "head-sha" } }),
        REPO,
      ),
    ).toBe(false);
  });

  it("marks a clean minor/patch group as routine and renders one maintained comment", () => {
    const result = evaluate();
    expect(result.verdict).toBe("routine");
    expect(result.flags).toEqual([]);
    expect(result.labels).toEqual(["dependencies"]);
    expect(result.updates).toHaveLength(3);
    expect(result.comment).toContain(COMMENT_MARKER);
    expect(result.comment).toContain("**Verdict:** Routine minor/patch batch");
    expect(result.comment).toContain("| `jsdom` | `31.1.0` | `31.3.0` | minor | development |");
    expect(result.comment).toContain("Framework pin changed: `next` `16.5.1` → `16.5.3`");
    expect(result.comment).toContain("never approves, merges, enables auto-merge or pushes");
  });

  it("notes security mentions without turning a clean patch group into a policy failure", () => {
    const result = evaluate({ pull: makePull({ body: "This release contains security fixes." }) });
    expect(result.verdict).toBe("routine");
    expect(result.notes.join("\n")).toMatch(/security fixes/);
    expect(result.comment).toContain("security fixes");
  });

  it("requires manual review for major versions", () => {
    const fixture = makeFixture();
    fixture.headPackage.dependencies = { ...fixture.headPackage.dependencies, next: "17.0.0" };
    fixture.headLock = makeLock(fixture.headPackage, {
      motion: "15.0.3",
      next: "17.0.0",
      jsdom: "31.3.0",
    });
    const result = evaluatePullRequest(fixture);
    expect(result.verdict).toBe("manual");
    expect(result.flags.join("\n")).toMatch(/Major update: `next`/);
    expect(result.comment).toContain("**Verdict:** Manual review required");
    expect(result.comment).toContain("Major update: `next` 16.5.1 → 17.0.0.");
  });

  it("flags a manifest range edit that leaves the resolved version unchanged", () => {
    const fixture = makeFixture();
    fixture.headPackage.dependencies = {
      motion: "^15.0.3",
      next: "16.5.3",
    };
    fixture.headLock = makeLock(fixture.headPackage, {
      motion: "15.0.2",
      next: "16.5.3",
      jsdom: "31.3.0",
    });
    const result = evaluatePullRequest(fixture);
    expect(result.verdict).toBe("manual");
    expect(result.flags.join("\n")).toMatch(
      /Manifest range changed without a resolved version change: `motion` `\^15\.0\.2` → `\^15\.0\.3` \(15\.0\.2\)/,
    );
  });

  it("flags manifest metadata changes, lockfile mismatches and missing resolved versions", () => {
    const metadataFixture = makeFixture();
    metadataFixture.headPackage.scripts = { test: "echo changed" };
    expect(evaluatePullRequest(metadataFixture).flags.join("\n")).toMatch(
      /changed outside `dependencies`/,
    );

    const mismatchFixture = makeFixture();
    mismatchFixture.headLock = {
      lockfileVersion: 3,
      packages: {
        "": { dependencies: mismatchFixture.headPackage.dependencies },
        ...Object.fromEntries(
          Object.entries(mismatchFixture.headLock.packages).filter(([key]) => key !== ""),
        ),
      },
    };
    expect(evaluatePullRequest(mismatchFixture).flags.join("\n")).toMatch(
      /root devDependencies do not match/,
    );

    const missingLockFixture = makeFixture();
    delete missingLockFixture.headLock.packages["node_modules/jsdom"];
    expect(evaluatePullRequest(missingLockFixture).flags.join("\n")).toMatch(
      /no resolved version for `jsdom`/,
    );
  });

  it("flags unexpected files, split manifest/lockfile changes and mixed ecosystems", () => {
    const unexpected = evaluate({
      files: [
        { filename: "package.json" },
        { filename: "package-lock.json" },
        { filename: "src/app/page.tsx" },
      ],
    });
    expect(unexpected.verdict).toBe("manual");
    expect(unexpected.flags.join("\n")).toMatch(/Unexpected file changed: `src\/app\/page\.tsx`/);

    const split = evaluate({ files: [{ filename: "package.json" }] });
    expect(split.flags.join("\n")).toMatch(/must change together/);

    const mixed = evaluate({
      files: [
        { filename: "package.json" },
        { filename: "package-lock.json" },
        { filename: ".github/workflows/ci.yml" },
      ],
    });
    expect(mixed.verdict).toBe("manual");
    expect(mixed.labels).toEqual(["dependencies", "github-actions"]);
    expect(mixed.flags.join("\n")).toMatch(/mixes npm dependency changes and GitHub Actions/);
  });

  it("sends GitHub Actions updates to manual review with the actions label", () => {
    const fixture = makeFixture();
    const result = evaluatePullRequest({
      ...fixture,
      pull: makePull({ title: "Bump actions/checkout from 6 to 7" }),
      files: [{ filename: ".github/workflows/ci.yml" }],
      headPackage: fixture.basePackage,
      headLock: fixture.baseLock,
    });
    expect(result.verdict).toBe("manual");
    expect(result.labels).toEqual(["dependencies", "github-actions"]);
    expect(result.flags.join("\n")).toMatch(/GitHub Actions workflow files changed/);
    expect(result.comment).not.toContain("| Package |");
  });

  it("renders optional OpenCode text as escaped, bounded, untrusted advisory", () => {
    const review = `<!-- ${COMMENT_MARKER} -->\n<script>alert(1)</script>\nCheck the release notes.`;
    const result = evaluate({
      pull: makePull({ title: "Fix <b>title</b> *markup* `here` | pipe" }),
      openCodeReview: review,
    });
    expect(result.comment).toContain("Fix &lt;b&gt;title&lt;/b&gt; &#42;markup&#42; &#96;here&#96; &#124; pipe");
    expect(result.comment).not.toContain("<b>title</b>");
    expect(result.openCodeReviewIncluded).toBe(true);
    expect(result.comment).toContain("OpenCode advisory review (untrusted, AI-generated)");
    expect(result.comment).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(result.comment).not.toContain("<script>");
    expect(result.comment.split(COMMENT_MARKER)).toHaveLength(2);
    expect(sanitizeReviewText("")).toBe("");
    expect(sanitizeReviewText("a".repeat(100), 10)).toContain("truncated");
  });
});

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function rawResponse(text: string, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

describe("Dependabot triage API flow", () => {
  function pullForApi(fixture: ReturnType<typeof makeFixture>) {
    return {
      ...fixture.pull,
      head: { ...fixture.pull.head, repo: { full_name: "owner/repo" } },
    };
  }

  it("updates one bot comment, creates missing labels and never calls merge endpoints", async () => {
    const fixture = makeFixture();
    const calls: Array<{ url: string; method: string; body?: string; auth?: string }> = [];
    const fakeFetch = async (url: string, init: Record<string, unknown> = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method: typeof init.method === "string" ? init.method : "GET",
        body: typeof init.body === "string" ? init.body : undefined,
        auth: headers.Authorization,
      });
      const path = url.replace("https://api.github.test", "");
      if (path === "/repos/owner/repo/pulls/42") return jsonResponse(pullForApi(fixture));
      if (path.startsWith("/repos/owner/repo/pulls/42/files"))
        return jsonResponse(fixture.files);
      if (path.startsWith("/repos/owner/repo/contents/package.json?ref=base-sha"))
        return rawResponse(JSON.stringify(fixture.basePackage));
      if (path.startsWith("/repos/owner/repo/contents/package.json?ref=head-sha"))
        return rawResponse(JSON.stringify(fixture.headPackage));
      if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=base-sha"))
        return rawResponse(JSON.stringify(fixture.baseLock));
      if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=head-sha"))
        return rawResponse(JSON.stringify(fixture.headLock));
      if (path.startsWith("/repos/owner/repo/issues/42/comments"))
        return jsonResponse([
          {
            id: 7,
            user: { login: "github-actions[bot]" },
            body: `${COMMENT_MARKER}\nold`,
          },
        ]);
      if (path === "/repos/owner/repo/issues/comments/7" && init.method === "PATCH")
        return jsonResponse({ id: 7 });
      if (path === "/repos/owner/repo/labels/dependencies" && init.method === "GET")
        return jsonResponse({ message: "Not Found" }, 404);
      if (path === "/repos/owner/repo/labels" && init.method === "POST")
        return jsonResponse({ name: "dependencies" }, 201);
      if (path === "/repos/owner/repo/issues/42/labels" && init.method === "POST")
        return jsonResponse([{ name: "dependencies" }]);
      throw new Error(`Unexpected request: ${init.method ?? "GET"} ${path}`);
    };

    const logs: string[] = [];
    const result = (await runTriage({
      repo: "owner/repo",
      number: 42,
      token: "test-token",
      fetchImpl: fakeFetch as unknown as typeof fetch,
      apiUrl: "https://api.github.test",
      log: (message: string) => logs.push(message),
    })) as {
      verdict: string;
      commentAction: string;
      labelsApplied: string[];
    };

    expect(result.verdict).toBe("routine");
    expect(result.commentAction).toBe("updated");
    expect(result.labelsApplied).toEqual(["dependencies"]);
    expect(calls.some((call) => call.method === "PATCH" && call.url.endsWith("/issues/comments/7"))).toBe(true);
    const createdLabel = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/repos/owner/repo/labels"),
    );
    expect(createdLabel?.body).toContain('"name":"dependencies"');
    expect(calls.every((call) => call.auth === "Bearer test-token")).toBe(true);
    expect(calls.some((call) => /merge|auto.?merge/i.test(call.url))).toBe(false);
    expect(logs.join("\n")).toMatch(/verdict=routine/);
  });

  it("dry-run prints the comment and performs no writes", async () => {
    const fixture = makeFixture();
    const methods: string[] = [];
    const fakeFetch = async (url: string, init: Record<string, unknown> = {}) => {
      methods.push(String(init.method ?? "GET"));
      if (init.method && init.method !== "GET") throw new Error(`Write attempted: ${url}`);
      const path = url.replace("https://api.github.test", "");
      if (path === "/repos/owner/repo/pulls/42") return jsonResponse(pullForApi(fixture));
      if (path.startsWith("/repos/owner/repo/pulls/42/files"))
        return jsonResponse(fixture.files);
      if (path.startsWith("/repos/owner/repo/contents/package.json?ref=base-sha"))
        return rawResponse(JSON.stringify(fixture.basePackage));
      if (path.startsWith("/repos/owner/repo/contents/package.json?ref=head-sha"))
        return rawResponse(JSON.stringify(fixture.headPackage));
      if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=base-sha"))
        return rawResponse(JSON.stringify(fixture.baseLock));
      if (path.startsWith("/repos/owner/repo/contents/package-lock.json?ref=head-sha"))
        return rawResponse(JSON.stringify(fixture.headLock));
      throw new Error(`Unexpected request: ${path}`);
    };
    const logs: string[] = [];
    const result = (await runTriage({
      repo: "owner/repo",
      number: 42,
      token: "test-token",
      dryRun: true,
      fetchImpl: fakeFetch as unknown as typeof fetch,
      apiUrl: "https://api.github.test",
      log: (message: string) => logs.push(message),
    })) as { dryRun?: boolean; verdict: string };
    expect(result.dryRun).toBe(true);
    expect(logs.join("\n")).toContain(COMMENT_MARKER);
    expect(methods.every((method) => method === "GET")).toBe(true);
  });

  it("skips non-Dependabot pull requests before reading files or writing", async () => {
    const calls: string[] = [];
    const fakeFetch = async (url: string) => {
      calls.push(url);
      if (url.endsWith("/pulls/42")) return jsonResponse(makePull({ user: { login: "octocat" } }));
      throw new Error(`Unexpected request: ${url}`);
    };
    const logs: string[] = [];
    const result = await runTriage({
      repo: "owner/repo",
      number: 42,
      token: "test-token",
      fetchImpl: fakeFetch as unknown as typeof fetch,
      apiUrl: "https://api.github.test",
      log: (message: string) => logs.push(message),
    });
    expect(result).toMatchObject({ skipped: true, verdict: "skipped" });
    expect(calls).toHaveLength(1);
    expect(logs.join("\n")).toMatch(/Skipping PR #42/);
  });
});
