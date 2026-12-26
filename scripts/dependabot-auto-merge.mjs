#!/usr/bin/env node
/**
 * Arm or disarm GitHub auto-merge for a Dependabot pull request.
 *
 * The triage job decides whether a PR is eligible and passes the evaluated
 * head SHA. This job verifies the PR has not moved, then calls the
 * `enablePullRequestAutoMerge` or `disablePullRequestAutoMerge` GraphQL
 * mutation. It never approves, merges directly, pushes or deletes branches,
 * and never executes code from the pull request head.
 *
 * GitHub only accepts `enablePullRequestAutoMerge` while an unsatisfied
 * branch protection requirement (such as a pending required check) exists. If
 * all required checks already pass, or the PR is otherwise not in a state
 * auto-merge can wait on, GitHub replies "Pull request is in unstable status".
 * That case is a benign no-op: log it and leave the PR for the owner to merge.
 * Unknown errors still fail the job instead of falling back to a direct merge.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_API_URL = "https://api.github.com";
export const ENABLE_AUTO_MERGE_MUTATION =
  "mutation($id: ID!, $headOid: GitObjectID) { enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: SQUASH, expectedHeadOid: $headOid}) { pullRequest { id } } }";
export const DISABLE_AUTO_MERGE_MUTATION =
  "mutation($id: ID!) { disablePullRequestAutoMerge(input: {pullRequestId: $id}) { pullRequest { id } } }";

const MAX_ERROR_LENGTH = 240;

function sanitizeErrorText(value, maxLength = MAX_ERROR_LENGTH) {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength).trimEnd()}…`;
}

function apiUrlFor(apiUrl, path) {
  return `${String(apiUrl).replace(/\/$/, "")}${path}`;
}

export function graphqlUrlFor(apiUrl, graphqlUrl) {
  if (graphqlUrl) return graphqlUrl;
  const base = String(apiUrl).replace(/\/$/, "");
  return base.endsWith("/api/v3")
    ? `${base.slice(0, -"/api/v3".length)}/api/graphql`
    : `${base}/graphql`;
}

function headersFor(token, accept) {
  const headers = {
    Accept: accept,
    "User-Agent": "nutriplan-dependabot-auto-merge",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchPullRequest(fetchImpl, apiUrl, token, repo, number) {
  const path = `/repos/${repo}/pulls/${number}`;
  const response = await fetchImpl(apiUrlFor(apiUrl, path), {
    method: "GET",
    headers: headersFor(token, "application/vnd.github+json"),
  });
  if (!response.ok) {
    const error = new Error(`GitHub API GET ${path} failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function graphqlRequest(fetchImpl, url, token, query, variables) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      ...headersFor(token, "application/json"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // The status code is enough when the response body cannot be read.
  }
  if (!response.ok) {
    const detail = payload?.message ?? payload?.errors?.[0]?.message ?? "";
    const error = new Error(
      `GitHub GraphQL failed (${response.status})${detail ? `: ${sanitizeErrorText(detail)}` : ""}`,
    );
    error.status = response.status;
    throw error;
  }
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  if (errors.length > 0) {
    const message = errors
      .map((item) => (typeof item === "string" ? item : item?.message ?? ""))
      .filter(Boolean)
      .join("; ");
    const error = new Error(`GitHub GraphQL error: ${sanitizeErrorText(message)}`);
    error.graphqlErrors = errors;
    throw error;
  }
  return payload?.data;
}

export function isUnstableStatusError(error) {
  const messages = [];
  if (Array.isArray(error?.graphqlErrors)) {
    for (const item of error.graphqlErrors) {
      messages.push(typeof item === "string" ? item : item?.message ?? "");
    }
  }
  messages.push(error?.message ?? "");
  return messages.some((message) => /\bunstable\s+status\b/i.test(String(message)));
}

export async function runAutoMerge({
  repo,
  number,
  token = "",
  action,
  pullNodeId,
  expectedHeadSha,
  fetchImpl = fetch,
  apiUrl = DEFAULT_API_URL,
  graphqlUrl = "",
  log = console.log,
}) {
  if (!repo || !number) throw new Error("Both a repository (owner/name) and PR number are required.");
  if (action !== "enable" && action !== "disable") {
    log(`No auto-merge action requested for PR #${number}; nothing to do.`);
    return { outcome: "noop" };
  }
  if (!pullNodeId || !expectedHeadSha) {
    throw new Error(
      "Missing pull request node id or evaluated head SHA; refusing to change auto-merge.",
    );
  }

  const pull = await fetchPullRequest(fetchImpl, apiUrl, token, repo, number);
  const url = graphqlUrlFor(apiUrl, graphqlUrl);

  if (action === "enable") {
    if (pull?.head?.sha !== expectedHeadSha) {
      log(`PR #${number} head changed since the policy check; leaving auto-merge to the newer run.`);
      return { outcome: "head-changed" };
    }
    if (pull.auto_merge) {
      log(`Auto-merge is already armed on PR #${number}; leaving it unchanged.`);
      return { outcome: "already-armed" };
    }
    try {
      await graphqlRequest(fetchImpl, url, token, ENABLE_AUTO_MERGE_MUTATION, {
        id: pullNodeId,
        headOid: expectedHeadSha,
      });
    } catch (error) {
      if (isUnstableStatusError(error)) {
        log(
          `Auto-merge was not armed on PR #${number}: GitHub reported unstable status, so there is no pending required check for auto-merge to wait for or another non-required check is not green. Merge the PR manually once its required checks pass. (${sanitizeErrorText(error.message, 180)})`,
        );
        return { outcome: "not-armable", benign: true };
      }
      throw error;
    }
    log(
      `Auto-merge armed on PR #${number} (squash); GitHub will merge it after required checks pass.`,
    );
    return { outcome: "enabled" };
  }

  if (!pull.auto_merge) {
    log(`Auto-merge is not armed on PR #${number}; nothing to disable.`);
    return { outcome: "nothing-to-disable" };
  }
  try {
    await graphqlRequest(fetchImpl, url, token, DISABLE_AUTO_MERGE_MUTATION, {
      id: pullNodeId,
    });
  } catch (error) {
    if (/\bnot\s+(?:set\s+to|enabled)\b|\bauto[- ]merge\b.*\bnot\b/i.test(error.message ?? "")) {
      log(`Auto-merge is no longer armed on PR #${number}; nothing to disable.`);
      return { outcome: "nothing-to-disable" };
    }
    throw error;
  }
  log(`Auto-merge disarmed on PR #${number}.`);
  return { outcome: "disabled" };
}

function parseArgs(argv) {
  const args = {
    help: false,
    repo: process.env.GITHUB_REPOSITORY ?? "",
    number: Number(process.env.PR_NUMBER ?? 0),
    token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? "",
    action: process.env.AUTO_MERGE_ACTION ?? "none",
    pullNodeId: process.env.PULL_NODE_ID ?? "",
    expectedHeadSha: process.env.EVALUATED_HEAD_SHA ?? "",
    apiUrl: process.env.GITHUB_API_URL ?? DEFAULT_API_URL,
    graphqlUrl: process.env.GITHUB_GRAPHQL_URL ?? "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/dependabot-auto-merge.mjs (configured through GITHUB_REPOSITORY, PR_NUMBER, AUTO_MERGE_ACTION, PULL_NODE_ID, EVALUATED_HEAD_SHA and GITHUB_TOKEN)",
    );
    return;
  }
  if (!args.repo || !Number.isFinite(args.number) || args.number <= 0) {
    throw new Error("Set GITHUB_REPOSITORY and PR_NUMBER.");
  }
  await runAutoMerge(args);
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Dependabot auto-merge failed: ${sanitizeErrorText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
