#!/usr/bin/env node
/**
 * Deterministic policy check for Dependabot pull requests.
 *
 * Reads PR metadata, changed files and the base/head manifest and lockfile
 * through the GitHub API, then posts one maintained policy comment and adds
 * dependency labels. It never approves, merges, enables auto-merge or pushes.
 *
 * The workflow that invokes this script runs on `pull_request_target` for
 * Dependabot PRs only, checks out the trusted base commit and never executes
 * anything from the pull request head. Keep it that way.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const COMMENT_MARKER = "<!-- nutriplan-dependabot-triage:v1 -->";
export const DEFAULT_API_URL = "https://api.github.com";
export const DEPENDABOT_LOGIN = "dependabot[bot]";
export const REVIEW_MAX_LENGTH = 3500;

const FRAMEWORK_PACKAGES = new Set(["next", "react", "react-dom"]);
const PACKAGE_FILES = new Set(["package.json", "package-lock.json"]);
const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const SECURITY_MENTION =
  /\b(?:security|vulnerab\w*)\b|\b(?:GHSA|CVE)-\d|\bsecurity[- ](?:fix|update|advisory|patch)/i;

const LABEL_DEFINITIONS = {
  dependencies: {
    color: "0366d6",
    description: "Dependency updates",
  },
  "github-actions": {
    color: "2b67a5",
    description: "GitHub Actions updates",
  },
};

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function compareSemver(a, b) {
  for (const part of ["major", "minor", "patch"]) {
    if (a[part] !== b[part]) return a[part] < b[part] ? -1 : 1;
  }
  if (a.prerelease === b.prerelease) return 0;
  return a.prerelease ? -1 : 1;
}

export function parseSemver(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(version ?? "").trim(),
  );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  };
}

export function classifyBump(from, to) {
  if (from === to) return "unchanged";
  const before = parseSemver(from);
  const after = parseSemver(to);
  if (!before || !after) return "unknown";
  if (compareSemver(before, after) > 0) return "downgrade";
  if (before.major !== after.major) return "major";
  if (before.prerelease || after.prerelease) return "prerelease";
  if (before.minor !== after.minor) return "minor";
  if (before.patch !== after.patch) return "patch";
  return "unknown";
}

function directDependencies(pkg) {
  const result = new Map();
  for (const [field, scope] of [
    ["dependencies", "production"],
    ["devDependencies", "development"],
  ]) {
    for (const [name, spec] of Object.entries(pkg?.[field] ?? {})) {
      result.set(name, { spec: String(spec), scope });
    }
  }
  return result;
}

function lockedVersion(lock, name) {
  const version = lock?.packages?.[`node_modules/${name}`]?.version;
  return typeof version === "string" ? version : null;
}

function lockRootField(lock, field) {
  return lock?.packages?.[""]?.[field] ?? {};
}

function withoutDependencyFields(pkg) {
  const copy = { ...(pkg ?? {}) };
  delete copy.dependencies;
  delete copy.devDependencies;
  return copy;
}

/**
 * Compare direct dependency declarations and resolved lockfile versions.
 * Exported for tests; pure and network-free.
 */
export function analyzeDependencyChanges({ basePackage, headPackage, baseLock, headLock }) {
  const before = directDependencies(basePackage);
  const after = directDependencies(headPackage);
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  const updates = [];
  const flags = [];

  for (const name of names) {
    const a = before.get(name);
    const b = after.get(name);

    if (!a && b) {
      const to = lockedVersion(headLock, name) ?? b.spec;
      updates.push({
        name,
        from: null,
        to,
        fromSpec: null,
        toSpec: b.spec,
        bump: "added",
        scope: b.scope,
      });
      flags.push(
        `Added dependency \`${sanitizeCodeSpan(name)}\` (${b.scope}); new dependencies need manual review.`,
      );
      continue;
    }

    if (a && !b) {
      const from = lockedVersion(baseLock, name) ?? a.spec;
      updates.push({
        name,
        from,
        to: null,
        fromSpec: a.spec,
        toSpec: null,
        bump: "removed",
        scope: a.scope,
      });
      flags.push(
        `Removed dependency \`${sanitizeCodeSpan(name)}\` (${a.scope}); removals need manual review.`,
      );
      continue;
    }

    const beforeLocked = lockedVersion(baseLock, name);
    const afterLocked = lockedVersion(headLock, name);
    if (a.spec === b.spec && beforeLocked === afterLocked) continue;

    const from = beforeLocked ?? a.spec;
    const to = afterLocked ?? b.spec;
    const bump = classifyBump(from, to);

    if (bump === "unchanged") {
      updates.push({
        name,
        from,
        to,
        fromSpec: a.spec,
        toSpec: b.spec,
        bump,
        scope: a.scope === b.scope ? b.scope : "both",
      });
      flags.push(
        `Manifest range changed without a resolved version change: \`${sanitizeCodeSpan(name)}\` \`${sanitizeCodeSpan(a.spec)}\` → \`${sanitizeCodeSpan(b.spec)}\` (${from}).`,
      );
      continue;
    }

    updates.push({
      name,
      from,
      to,
      fromSpec: a.spec,
      toSpec: b.spec,
      bump,
      scope: a.scope === b.scope ? b.scope : "both",
    });

    if (bump === "major") {
      flags.push(
        `Major update: \`${sanitizeCodeSpan(name)}\` ${sanitizeCodeSpan(from)} → ${sanitizeCodeSpan(to)}.`,
      );
    } else if (bump === "downgrade") {
      flags.push(
        `Version moved backwards: \`${sanitizeCodeSpan(name)}\` ${sanitizeCodeSpan(from)} → ${sanitizeCodeSpan(to)}.`,
      );
    } else if (bump === "unknown" || bump === "prerelease") {
      flags.push(
        `Unclassifiable version change: \`${sanitizeCodeSpan(name)}\` ${sanitizeCodeSpan(from)} → ${sanitizeCodeSpan(to)}.`,
      );
    }
  }

  return { updates, flags };
}

export function isDependabotPullRequest(pull, repo) {
  return (
    pull?.user?.login === DEPENDABOT_LOGIN &&
    pull?.head?.repo?.full_name === repo
  );
}

const INLINE_ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "`": "&#96;",
  "*": "&#42;",
  "_": "&#95;",
  "[": "&#91;",
  "]": "&#93;",
  "|": "&#124;",
};

function sanitizeCodeSpan(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0020\u007f`|\\<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function sanitizeInlineText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[&<>`*_[\]|]/g, (char) => INLINE_ENTITIES[char]);
}

export function sanitizeReviewText(text, maxLength = REVIEW_MAX_LENGTH) {
  let cleaned = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, maxLength).trimEnd()}\n… (truncated)`;
  }
  return cleaned.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderChangeTable(updates) {
  if (updates.length === 0) return "_No direct dependency version changes detected._";

  const rows = updates.slice(0, 100).map((update) => {
    const from = update.from === null ? "—" : `\`${sanitizeCodeSpan(update.from)}\``;
    const to = update.to === null ? "—" : `\`${sanitizeCodeSpan(update.to)}\``;
    return `| \`${sanitizeCodeSpan(update.name)}\` | ${from} | ${to} | ${update.bump} | ${update.scope} |`;
  });
  const more = updates.length > 100 ? `\n\n_…and ${updates.length - 100} more updates._` : "";
  return [
    "| Package | From | To | Bump | Scope |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n") + more;
}

function renderFiles(files) {
  if (files.length === 0) return "_None_";
  const names = files.slice(0, 12).map((file) => `\`${sanitizeCodeSpan(file.filename)}\``);
  const more = files.length > 12 ? ` and ${files.length - 12} more` : "";
  return names.join(", ") + more;
}

export function renderComment({
  pull,
  files,
  updates,
  flags,
  notes,
  verdict,
  openCodeReview = "",
}) {
  const sections = [
    COMMENT_MARKER,
    "## Dependabot policy check",
    verdict === "routine"
      ? "**Verdict:** Routine minor/patch batch. Required checks and owner review still gate the merge."
      : "**Verdict:** Manual review required. Treat this PR as a deliberate change, not a routine batch.",
    `**PR:** #${pull.number} — ${sanitizeInlineText(pull.title)}`,
    `**Changed files:** ${renderFiles(files)}`,
  ];

  if (flags.length > 0) {
    sections.push(`**Needs attention before merge**\n\n${flags.map((flag) => `- ${flag}`).join("\n")}`);
  } else {
    sections.push(
      "**Policy checks:** only dependency declarations and lockfile changed; all direct updates are minor or patch; the lockfile root matches `package.json`.",
    );
  }

  if (notes.length > 0) {
    sections.push(`**Review notes**\n\n${notes.map((note) => `- ${note}`).join("\n")}`);
  }

  sections.push(renderChangeTable(updates));

  const review = sanitizeReviewText(openCodeReview);
  if (review) {
    sections.push(
      [
        "<details>",
        "<summary>OpenCode advisory review (untrusted, AI-generated)</summary>",
        "",
        review,
        "",
        "</details>",
      ].join("\n"),
    );
  }

  sections.push(
    "<sub>Generated deterministically by `.github/workflows/dependabot-triage.yml`. " +
      "This check never approves, merges, enables auto-merge or pushes. Required checks and owner review still apply. " +
      "Policy: `docs/reference/DEPENDENCIES.md`.</sub>",
  );

  return sections.join("\n\n");
}

/**
 * Pure policy evaluation of one Dependabot PR bundle.
 */
export function evaluatePullRequest({
  pull,
  files,
  basePackage,
  headPackage,
  baseLock,
  headLock,
  openCodeReview = "",
}) {
  const flags = [];
  const notes = [];
  const labels = ["dependencies"];
  let updates = [];

  const packageFilesChanged = files.filter((file) => PACKAGE_FILES.has(file.filename));
  const changedPackageFileNames = new Set(packageFilesChanged.map((file) => file.filename));
  const workflowFiles = files.filter((file) => WORKFLOW_FILE.test(file.filename));
  const unexpectedFiles = files.filter(
    (file) => !PACKAGE_FILES.has(file.filename) && !WORKFLOW_FILE.test(file.filename),
  );

  if (unexpectedFiles.length > 0) {
    const listed = unexpectedFiles
      .slice(0, 5)
      .map((file) => `\`${sanitizeCodeSpan(file.filename)}\``)
      .join(", ");
    const extra = unexpectedFiles.length > 5 ? ` and ${unexpectedFiles.length - 5} more` : "";
    flags.push(`Unexpected file changed: ${listed}${extra}. Dependabot PRs should touch only dependency files.`);
  }

  if (workflowFiles.length > 0) {
    labels.push("github-actions");
    flags.push("GitHub Actions workflow files changed; inspect the action versions in the diff manually.");
  }

  if (packageFilesChanged.length > 0 && workflowFiles.length > 0) {
    flags.push("PR mixes npm dependency changes and GitHub Actions workflow changes.");
  }

  if (packageFilesChanged.length > 0) {
    if (changedPackageFileNames.size !== PACKAGE_FILES.size) {
      flags.push("`package.json` and `package-lock.json` must change together.");
    }

    if (basePackage && headPackage) {
      if (canonicalJson(withoutDependencyFields(basePackage)) !== canonicalJson(withoutDependencyFields(headPackage))) {
        flags.push("`package.json` changed outside `dependencies` / `devDependencies`.");
      }
    } else {
      flags.push("Could not read `package.json` at both base and head commits.");
    }

    if (headPackage && headLock) {
      if (baseLock && baseLock.lockfileVersion !== headLock.lockfileVersion) {
        flags.push(
          `Lockfile version changed (${baseLock.lockfileVersion} → ${headLock.lockfileVersion}).`,
        );
      }
      for (const field of ["dependencies", "devDependencies"]) {
        if (canonicalJson(headPackage[field] ?? {}) !== canonicalJson(lockRootField(headLock, field))) {
          flags.push(`\`package-lock.json\` root ${field} do not match \`package.json\`.`);
        }
      }
      for (const name of directDependencies(headPackage).keys()) {
        if (!lockedVersion(headLock, name)) {
          flags.push(`\`package-lock.json\` has no resolved version for \`${sanitizeCodeSpan(name)}\`.`);
        }
      }
    } else {
      flags.push("Could not read `package-lock.json` at both base and head commits.");
    }

    if (basePackage && headPackage && baseLock && headLock) {
      const analysis = analyzeDependencyChanges({
        basePackage,
        headPackage,
        baseLock,
        headLock,
      });
      flags.push(...analysis.flags);
      updates = analysis.updates;
      if (updates.length === 0) {
        flags.push("No direct dependency version changes were found.");
      }
      for (const update of updates) {
        if (FRAMEWORK_PACKAGES.has(update.name) && update.bump !== "added" && update.bump !== "removed") {
          notes.push(
            `Framework pin changed: \`${sanitizeCodeSpan(update.name)}\` \`${sanitizeCodeSpan(update.from)}\` → \`${sanitizeCodeSpan(update.to)}\` (exact pin; full CI checks apply).`,
          );
        }
        if (update.name === "@types/node") {
          notes.push("Node type definitions moved; `npm run check:node` verifies the runtime/type alignment.");
        }
      }
    }
  } else if (workflowFiles.length === 0) {
    flags.push("No recognized dependency files changed.");
  }

  if (pull.body && SECURITY_MENTION.test(pull.body)) {
    notes.push("The PR description mentions security fixes; read those release notes before merging.");
  }

  const resolvedUpdates = updates;
  const verdict = flags.length > 0 ? "manual" : "routine";
  const comment = renderComment({
    pull,
    files,
    updates: resolvedUpdates,
    flags,
    notes,
    verdict,
    openCodeReview,
  });

  return {
    verdict,
    updates: resolvedUpdates,
    flags,
    notes,
    labels: [...new Set(labels)],
    comment,
    openCodeReviewIncluded: Boolean(sanitizeReviewText(openCodeReview)),
  };
}

function apiUrlFor(apiUrl, path) {
  return `${String(apiUrl).replace(/\/$/, "")}${path}`;
}

function headersFor(token, accept) {
  const headers = {
    Accept: accept,
    "User-Agent": "nutriplan-dependabot-triage",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function apiRequest(fetchImpl, apiUrl, token, path, options = {}) {
  const { method = "GET", accept = "application/vnd.github+json", body } = options;
  const headers = headersFor(token, accept);
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetchImpl(apiUrlFor(apiUrl, path), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 240);
    } catch {
      // The status code is enough when the error body cannot be read.
    }
    const error = new Error(
      `GitHub API ${method} ${path} failed (${response.status})${detail ? `: ${detail}` : ""}`,
    );
    error.status = response.status;
    throw error;
  }
  return response;
}

async function apiJson(fetchImpl, apiUrl, token, path, options = {}) {
  const response = await apiRequest(fetchImpl, apiUrl, token, path, options);
  return response.json();
}

async function fetchPaginated(fetchImpl, apiUrl, token, path) {
  const items = [];
  for (let page = 1; page <= 30; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const batch = await apiJson(
      fetchImpl,
      apiUrl,
      token,
      `${path}${separator}per_page=100&page=${page}`,
    );
    if (!Array.isArray(batch)) throw new Error(`Expected a list from ${path}`);
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

async function fetchRawFile(fetchImpl, apiUrl, token, repo, path, ref) {
  try {
    const response = await apiRequest(
      fetchImpl,
      apiUrl,
      token,
      `/repos/${repo}/contents/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`,
      { accept: "application/vnd.github.raw+json" },
    );
    return await response.text();
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

function parseManifest(text, label) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Could not parse ${label}`);
  }
}

export async function fetchPullRequest(fetchImpl, apiUrl, token, repo, number) {
  return apiJson(fetchImpl, apiUrl, token, `/repos/${repo}/pulls/${number}`);
}

export async function fetchPullRequestBundle({
  repo,
  number,
  token,
  fetchImpl = fetch,
  apiUrl = DEFAULT_API_URL,
}) {
  const pull = await fetchPullRequest(fetchImpl, apiUrl, token, repo, number);
  const files = await fetchPaginated(
    fetchImpl,
    apiUrl,
    token,
    `/repos/${repo}/pulls/${number}/files`,
  );
  const [basePackageText, headPackageText, baseLockText, headLockText] = await Promise.all([
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package.json", pull.base.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package.json", pull.head.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package-lock.json", pull.base.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package-lock.json", pull.head.sha),
  ]);
  return {
    pull,
    files,
    basePackage: parseManifest(basePackageText, "base package.json"),
    headPackage: parseManifest(headPackageText, "head package.json"),
    baseLock: parseManifest(baseLockText, "base package-lock.json"),
    headLock: parseManifest(headLockText, "head package-lock.json"),
  };
}

async function upsertComment({ repo, number, token, body, fetchImpl, apiUrl }) {
  const comments = await fetchPaginated(
    fetchImpl,
    apiUrl,
    token,
    `/repos/${repo}/issues/${number}/comments`,
  );
  const existing = comments.find(
    (comment) =>
      comment.user?.login === "github-actions[bot]" &&
      typeof comment.body === "string" &&
      comment.body.includes(COMMENT_MARKER),
  );
  if (existing) {
    await apiRequest(fetchImpl, apiUrl, token, `/repos/${repo}/issues/comments/${existing.id}`, {
      method: "PATCH",
      body: { body },
    });
    return { action: "updated", id: existing.id };
  }
  const created = await apiJson(fetchImpl, apiUrl, token, `/repos/${repo}/issues/${number}/comments`, {
    method: "POST",
    body: { body },
  });
  return { action: "created", id: created.id };
}

async function ensureLabel({ repo, name, token, fetchImpl, apiUrl }) {
  try {
    await apiRequest(
      fetchImpl,
      apiUrl,
      token,
      `/repos/${repo}/labels/${encodeURIComponent(name)}`,
    );
    return;
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const definition = LABEL_DEFINITIONS[name] ?? { color: "ededed", description: "" };
  try {
    await apiJson(fetchImpl, apiUrl, token, `/repos/${repo}/labels`, {
      method: "POST",
      body: { name, ...definition },
    });
  } catch (error) {
    if (error.status !== 422) throw error;
  }
}

async function applyLabels({ repo, number, labels, existingLabels, token, fetchImpl, apiUrl }) {
  const existing = new Set((existingLabels ?? []).map((label) => label.name));
  const missing = labels.filter((label) => !existing.has(label));
  if (missing.length === 0) return [];
  for (const name of missing) {
    await ensureLabel({ repo, name, token, fetchImpl, apiUrl });
  }
  await apiRequest(fetchImpl, apiUrl, token, `/repos/${repo}/issues/${number}/labels`, {
    method: "POST",
    body: { labels: missing },
  });
  return missing;
}

export async function runTriage({
  repo,
  number,
  token,
  dryRun = false,
  fetchImpl = fetch,
  apiUrl = DEFAULT_API_URL,
  openCodeReview = "",
  log = console.log,
}) {
  if (!repo || !number) throw new Error("Both a repository (owner/name) and PR number are required.");
  const pull = await fetchPullRequest(fetchImpl, apiUrl, token, repo, number);
  if (!isDependabotPullRequest(pull, repo)) {
    log(`Skipping PR #${number}: not a same-repository Dependabot PR.`);
    return { skipped: true, verdict: "skipped" };
  }

  const files = await fetchPaginated(
    fetchImpl,
    apiUrl,
    token,
    `/repos/${repo}/pulls/${number}/files`,
  );
  const [basePackageText, headPackageText, baseLockText, headLockText] = await Promise.all([
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package.json", pull.base.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package.json", pull.head.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package-lock.json", pull.base.sha),
    fetchRawFile(fetchImpl, apiUrl, token, repo, "package-lock.json", pull.head.sha),
  ]);
  const result = evaluatePullRequest({
    pull,
    files,
    basePackage: parseManifest(basePackageText, "base package.json"),
    headPackage: parseManifest(headPackageText, "head package.json"),
    baseLock: parseManifest(baseLockText, "base package-lock.json"),
    headLock: parseManifest(headLockText, "head package-lock.json"),
    openCodeReview,
  });

  if (dryRun) {
    log(result.comment);
    return { ...result, dryRun: true, commentAction: "dry-run", labelsApplied: [] };
  }

  const commentAction = await upsertComment({
    repo,
    number,
    token,
    body: result.comment,
    fetchImpl,
    apiUrl,
  });
  const labelsApplied = await applyLabels({
    repo,
    number,
    labels: result.labels,
    existingLabels: pull.labels,
    token,
    fetchImpl,
    apiUrl,
  });
  log(
    `Dependabot triage PR #${number}: verdict=${result.verdict}; comment ${commentAction.action}; labels: ${
      labelsApplied.length > 0 ? labelsApplied.join(", ") : "already present"
    }.`,
  );
  return { ...result, commentAction: commentAction.action, labelsApplied };
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    repo: process.env.GITHUB_REPOSITORY ?? "",
    pr: null,
    eventPath: process.env.GITHUB_EVENT_PATH ?? "",
    reviewFile: process.env.OPENCODE_REVIEW_FILE ?? "",
    apiUrl: process.env.GITHUB_API_URL ?? DEFAULT_API_URL,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--repo") args.repo = next();
    else if (arg === "--pr") args.pr = Number(next());
    else if (arg === "--event") args.eventPath = next();
    else if (arg === "--review-file") args.reviewFile = next();
    else if (arg === "--api-url") args.apiUrl = next();
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

function resolveContext(args) {
  let repo = args.repo;
  let pr = Number.isFinite(args.pr) && args.pr > 0 ? args.pr : null;
  if (args.eventPath && existsSync(args.eventPath)) {
    const event = JSON.parse(readFileSync(args.eventPath, "utf8"));
    repo ||= event.repository?.full_name ?? "";
    pr ||= event.pull_request?.number ?? null;
  }
  return { repo, pr };
}

function readReviewFile(path) {
  if (!path || !existsSync(path)) return "";
  return readFileSync(path, "utf8").slice(0, 20000);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/dependabot-triage.mjs [--repo owner/name] [--pr N] [--event path] [--review-file path] [--dry-run]",
    );
    return;
  }
  const { repo, pr } = resolveContext(args);
  if (!repo || !pr) {
    throw new Error("Set GITHUB_REPOSITORY and GITHUB_EVENT_PATH, or pass --repo and --pr.");
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  await runTriage({
    repo,
    number: pr,
    token,
    dryRun: args.dryRun,
    apiUrl: args.apiUrl,
    openCodeReview: readReviewFile(args.reviewFile),
  });
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
