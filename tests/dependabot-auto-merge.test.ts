import { describe, expect, it } from "vitest";
import {
  DISABLE_AUTO_MERGE_MUTATION,
  ENABLE_AUTO_MERGE_MUTATION,
  graphqlUrlFor,
  isUnstableStatusError,
  runAutoMerge,
} from "../scripts/dependabot-auto-merge.mjs";

const REPO = "owner/repo";
const PR = 21;
const HEAD = "evaluated-head-sha";
const NODE_ID = "PR_test_21";
const API_URL = "https://api.github.test";
const GRAPHQL_URL = "https://api.github.test/graphql";

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function makePull(overrides: Record<string, unknown> = {}) {
  return {
    number: PR,
    node_id: NODE_ID,
    head: { sha: HEAD },
    auto_merge: null as null | { merge_method?: string },
    ...overrides,
  };
}

type GraphqlResponse = {
  data?: unknown;
  errors?: Array<{ message: string }>;
  message?: string;
};

function makeFakeGitHub(
  options: {
    pull?: ReturnType<typeof makePull>;
    graphqlResponse?: GraphqlResponse;
    graphqlStatus?: number;
  } = {},
) {
  const {
    pull = makePull(),
    graphqlResponse = {
      data: { enablePullRequestAutoMerge: { pullRequest: { id: NODE_ID } } },
    },
    graphqlStatus = 200,
  } = options;
  const calls: Array<{
    url: string;
    method: string;
    authorization?: string;
    body?: { query?: string; variables?: Record<string, string> };
  }> = [];
  const fetchImpl = async (url: string, init: Record<string, unknown> = {}) => {
    const method = typeof init.method === "string" ? init.method : "GET";
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({
      url,
      method,
      authorization: headers.Authorization,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if (method === "GET" && url === `${API_URL}/repos/${REPO}/pulls/${PR}`) {
      return jsonResponse(pull);
    }
    if (method === "POST" && url === GRAPHQL_URL) {
      return jsonResponse(graphqlResponse, graphqlStatus);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };
  return { calls, fetchImpl };
}

function runOptions(fetchImpl: (url: string, init?: Record<string, unknown>) => Promise<unknown>, logs: string[]) {
  return {
    repo: REPO,
    number: PR,
    token: "test-token",
    action: "enable",
    pullNodeId: NODE_ID,
    expectedHeadSha: HEAD,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    apiUrl: API_URL,
    log: (message: string) => logs.push(message),
  };
}

function graphqlBody(calls: Array<{ url: string; method: string; body?: { query?: string; variables?: Record<string, string> } }>) {
  return calls.find((call) => call.method === "POST" && call.url === GRAPHQL_URL)?.body;
}

describe("Dependabot auto-merge job", () => {
  it("arms squash auto-merge at the evaluated head and never calls a merge endpoint", async () => {
    const { calls, fetchImpl } = makeFakeGitHub();
    const logs: string[] = [];
    const result = await runAutoMerge(runOptions(fetchImpl, logs));

    expect(result).toEqual({ outcome: "enabled" });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ url: `${API_URL}/repos/${REPO}/pulls/${PR}`, method: "GET" });
    expect(graphqlBody(calls)).toEqual({
      query: ENABLE_AUTO_MERGE_MUTATION,
      variables: { id: NODE_ID, headOid: HEAD },
    });
    expect(calls.every((call) => call.authorization === "Bearer test-token")).toBe(true);
    expect(calls.some((call) => /\/merge|approve|review/i.test(call.url))).toBe(false);
    expect(logs.join("\n")).toContain(`Auto-merge armed on PR #${PR} (squash)`);
  });

  it("skips cleanly when GitHub refuses because the PR is in unstable status", async () => {
    const { calls, fetchImpl } = makeFakeGitHub({
      graphqlResponse: {
        errors: [{ message: "Pull request Pull request is in unstable status" }],
      },
    });
    const logs: string[] = [];
    const result = await runAutoMerge(runOptions(fetchImpl, logs));

    expect(result).toEqual({ outcome: "not-armable", benign: true });
    expect(logs.join("\n")).toMatch(/unstable status/);
    expect(logs.join("\n")).toMatch(/merge the PR manually once its required checks pass/i);
    expect(calls).toHaveLength(2);
    expect(isUnstableStatusError(new Error("Pull request is in unstable status"))).toBe(true);
    expect(isUnstableStatusError({ graphqlErrors: [{ message: "unstable status" }] })).toBe(true);
    expect(isUnstableStatusError(new Error("Resource not accessible by integration"))).toBe(false);
  });

  it("fails unexpectedly when GraphQL returns an unrelated error or HTTP failure", async () => {
    const errorFixture = makeFakeGitHub({
      graphqlResponse: {
        errors: [{ message: "Resource not accessible by integration" }],
      },
    });
    await expect(runAutoMerge(runOptions(errorFixture.fetchImpl, []))).rejects.toThrow(
      /Resource not accessible by integration/,
    );

    const httpFixture = makeFakeGitHub({
      graphqlResponse: { message: "Server Error" },
      graphqlStatus: 500,
    });
    await expect(runAutoMerge(runOptions(httpFixture.fetchImpl, []))).rejects.toThrow(
      /GitHub GraphQL failed \(500\): Server Error/,
    );
  });

  it("leaves auto-merge to a newer run when the PR head moved", async () => {
    const { calls, fetchImpl } = makeFakeGitHub({
      pull: makePull({ head: { sha: "different-head-sha" } }),
    });
    const logs: string[] = [];
    const result = await runAutoMerge(runOptions(fetchImpl, logs));

    expect(result).toEqual({ outcome: "head-changed" });
    expect(calls).toHaveLength(1);
    expect(logs.join("\n")).toContain("head changed since the policy check");
  });

  it("does not re-arm or fail when auto-merge is already armed", async () => {
    const { calls, fetchImpl } = makeFakeGitHub({
      pull: makePull({ auto_merge: { merge_method: "squash" } }),
    });
    const logs: string[] = [];
    const result = await runAutoMerge(runOptions(fetchImpl, logs));

    expect(result).toEqual({ outcome: "already-armed" });
    expect(calls).toHaveLength(1);
    expect(logs.join("\n")).toContain("already armed");
  });

  it("disarms auto-merge when the policy action is disable", async () => {
    const { calls, fetchImpl } = makeFakeGitHub({
      pull: makePull({ auto_merge: { merge_method: "squash" } }),
      graphqlResponse: {
        data: { disablePullRequestAutoMerge: { pullRequest: { id: NODE_ID } } },
      },
    });
    const logs: string[] = [];
    const result = await runAutoMerge({
      ...runOptions(fetchImpl, logs),
      action: "disable",
    });

    expect(result).toEqual({ outcome: "disabled" });
    expect(graphqlBody(calls)).toEqual({
      query: DISABLE_AUTO_MERGE_MUTATION,
      variables: { id: NODE_ID },
    });
    expect(logs.join("\n")).toContain(`Auto-merge disarmed on PR #${PR}`);
  });

  it("is a no-op when disabling a PR that is not armed or when action is none", async () => {
    const { calls, fetchImpl } = makeFakeGitHub();
    const disabled = await runAutoMerge({
      ...runOptions(fetchImpl, []),
      action: "disable",
    });
    expect(disabled).toEqual({ outcome: "nothing-to-disable" });
    expect(calls).toHaveLength(1);

    const logs: string[] = [];
    const noop = await runAutoMerge({
      ...runOptions(fetchImpl, logs),
      action: "none",
    });
    expect(noop).toEqual({ outcome: "noop" });
    expect(calls).toHaveLength(1);
    expect(logs.join("\n")).toContain("No auto-merge action requested");
  });

  it("treats an already-disarmed disable race as a no-op but surfaces other errors", async () => {
    const raced = makeFakeGitHub({
      pull: makePull({ auto_merge: { merge_method: "squash" } }),
      graphqlResponse: { errors: [{ message: "Pull request is not set to auto-merge" }] },
    });
    const logs: string[] = [];
    const result = await runAutoMerge({
      ...runOptions(raced.fetchImpl, logs),
      action: "disable",
    });
    expect(result).toEqual({ outcome: "nothing-to-disable" });
    expect(logs.join("\n")).toContain("no longer armed");

    const failed = makeFakeGitHub({
      pull: makePull({ auto_merge: { merge_method: "squash" } }),
      graphqlResponse: { errors: [{ message: "Resource not accessible by integration" }] },
    });
    await expect(
      runAutoMerge({ ...runOptions(failed.fetchImpl, []), action: "disable" }),
    ).rejects.toThrow(/Resource not accessible by integration/);
  });

  it("refuses to change auto-merge without the evaluated node id and head SHA", async () => {
    const { calls, fetchImpl } = makeFakeGitHub();
    await expect(
      runAutoMerge({ ...runOptions(fetchImpl, []), pullNodeId: "" }),
    ).rejects.toThrow(/refusing to change auto-merge/i);
    await expect(
      runAutoMerge({ ...runOptions(fetchImpl, []), expectedHeadSha: "" }),
    ).rejects.toThrow(/refusing to change auto-merge/i);
    expect(calls).toHaveLength(0);
  });

  it("derives the GraphQL endpoint from the REST API base or uses an explicit URL", () => {
    expect(graphqlUrlFor("https://api.github.com", "")).toBe("https://api.github.com/graphql");
    expect(graphqlUrlFor("https://ghe.example.test/api/v3", "")).toBe(
      "https://ghe.example.test/api/graphql",
    );
    expect(graphqlUrlFor("https://api.github.test", "https://api.github.test/custom-graphql")).toBe(
      "https://api.github.test/custom-graphql",
    );
  });
});
