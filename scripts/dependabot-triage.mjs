#!/usr/bin/env node
/**
 * Deterministic policy check for Dependabot pull requests.
 *
 * Reads PR metadata, changed files and the base/head manifest and lockfile
 * through the GitHub API, evaluates a risk tier, posts one maintained policy
 * comment, applies labels, and writes an auto-merge action output when the
 * repository owner opted in with DEPENDABOT_AUTO_MERGE.
 *
 * The triage job never approves, merges directly, pushes or deletes branches.
 * Arming GitHub auto-merge is a separate job that only handles low/medium
 * tiers allowed by the configured mode.
 *
 * The workflow that invokes this script triggers on `pull_request` for
 * same-repository Dependabot PRs, checks out the trusted base commit and never
 * executes anything from the pull request head. Keep it that way.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeRepositoryImpact } from "./dependabot-impact.mjs";

export const COMMENT_MARKER = "<!-- nutriplan-dependabot-triage:v1 -->";
export const DEFAULT_API_URL = "https://api.github.com";
export const DEPENDABOT_LOGIN = "dependabot[bot]";
export const REVIEW_MAX_LENGTH = 3500;
export const RISK_TIERS = ["low", "medium", "high"];
export const AUTO_MERGE_MODES = ["off", "low", "medium"];

const FRAMEWORK_PACKAGES = new Set(["next", "react", "react-dom"]);
const PACKAGE_FILES = new Set(["package.json", "package-lock.json"]);
const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const SECURITY_MENTION =
  /\b(?:security|vulnerab\w*)\b|\b(?:GHSA|CVE)-\d|\bsecurity[- ](?:fix|update|advisory|patch)/i;

const RISK_LABELS = new Set(RISK_TIERS.map((tier) => `risk:${tier}`));

const LABEL_DEFINITIONS = {
  dependencies: {
    color: "0366d6",
    description: "Dependency updates",
  },
  "github-actions": {
    color: "2b67a5",
    description: "GitHub Actions updates",
  },
  "risk:low": {
    color: "0e8a16",
    description: "Patch-only Dependabot batch; auto-merge eligible when the owner enables it",
  },
  "risk:medium": {
    color: "fbca04",
    description: "Routine Dependabot batch; owner review before merge",
  },
  "risk:high": {
    color: "b60205",
    description: "Manual review required (major, unusual or unexpected change)",
  },
};

export function normalizeAutoMergeMode(value) {
  const mode = String(value ?? "").trim().toLowerCase() || "off";
  if (!AUTO_MERGE_MODES.includes(mode)) {
    throw new Error(`Invalid DEPENDABOT_AUTO_MERGE value "${value}"; use off, low or medium.`);
  }
  return mode;
}

export function isAutoMergeAllowed(risk, mode = "off") {
  const normalized = normalizeAutoMergeMode(mode);
  if (normalized === "off") return false;
  if (normalized === "low") return risk === "low";
  return risk === "low" || risk === "medium";
}

export function decideAutoMergeAction({ risk, mode = "off", autoMerge = false }) {
  const normalized = normalizeAutoMergeMode(mode);
  if (normalized === "off") return "none";
  if (isAutoMergeAllowed(risk, normalized)) {
    return autoMerge ? "none" : "enable";
  }
  return autoMerge ? "disable" : "none";
}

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

function verdictSummary(risk) {
  if (risk === "low") {
    return "Low risk — patch-only batch. Eligible for auto-merge when enabled; required checks still gate the merge.";
  }
  if (risk === "medium") {
    return "Medium risk — routine minor/patch batch. Owner review and required checks still gate the merge.";
  }
  return "High risk — manual review required. Treat this PR as a deliberate change, not a routine batch.";
}

function autoMergeSummary(risk, autoMergeMode) {
  const mode = normalizeAutoMergeMode(autoMergeMode);
  if (mode === "off") return "Auto-merge is off; the owner merges after review.";
  if (isAutoMergeAllowed(risk, mode)) {
    return `Auto-merge is enabled for this tier (mode: \`${mode}\`); the check arms it while required checks are pending and GitHub still waits for them. If GitHub reports the PR is already merge-ready, merge it manually.`;
  }
  return `Auto-merge is not allowed for this tier (mode: \`${mode}\`); owner review is required.`;
}

function renderImpactScan(impact) {
  if (!Array.isArray(impact) || impact.length === 0) return "";
  const production = impact
    .filter((entry) => entry.scope && entry.scope !== "development")
    .map((entry) => `\`${sanitizeCodeSpan(entry.name)}\``);
  const lines = [
    production.length === 0
      ? "All direct updates are development dependencies (no direct production dependency changed)."
      : `Production dependencies changed: ${production.join(", ")}.`,
  ];

  for (const entry of impact.slice(0, 20)) {
    const parts = [];
    if (entry.typePackage) parts.push("type definitions package (compile-time only)");
    if (Array.isArray(entry.scripts) && entry.scripts.length > 0) {
      const scripts = entry.scripts
        .slice(0, 4)
        .map(
          (script) =>
            `\`${sanitizeCodeSpan(script.name)}\` (\`${sanitizeCodeSpan(script.command)}\`)`,
        );
      const moreScripts = entry.scripts.length > 4 ? ` +${entry.scripts.length - 4} more` : "";
      parts.push(`npm scripts invoking it: ${scripts.join(", ")}${moreScripts}`);
    }
    if (entry.referenceCount > 0) {
      const areas = (entry.areas ?? [])
        .slice(0, 4)
        .map((item) => `${sanitizeInlineText(item.area)} (${item.count})`)
        .join(", ");
      const examples = (entry.references ?? []).slice(0, 3).map((ref) => {
        const location = `\`${sanitizeCodeSpan(`${ref.path}${ref.line ? `:${ref.line}` : ""}`)}\``;
        return entry.referenceCount <= 3 && ref.snippet
          ? `${location} (\`${sanitizeCodeSpan(ref.snippet)}\`)`
          : location;
      });
      const moreRefs =
        entry.referenceCount > examples.length
          ? ` +${entry.referenceCount - examples.length} more`
          : "";
      const appNote = entry.appSourceCount === 0 ? "; no app-source references" : "";
      parts.push(
        `referenced by ${entry.referenceCount} file${entry.referenceCount === 1 ? "" : "s"} in ${areas}: ${examples.join(", ")}${moreRefs}${appNote}`,
      );
    } else if (!entry.typePackage) {
      parts.push("no direct imports or config references found");
    }
    if (parts.length === 0) parts.push("no usage evidence found");
    lines.push(`- \`${sanitizeCodeSpan(entry.name)}\`: ${parts.join("; ")}.`);
  }
  if (impact.length > 20) lines.push(`- …and ${impact.length - 20} more updates.`);
  return lines.join("\n");
}

export function renderComment({
  pull,
  files,
  updates,
  flags,
  notes,
  impact = [],
  verdict,
  risk,
  autoMergeMode = "off",
  openCodeReview = "",
}) {
  const tier = RISK_TIERS.includes(risk) ? risk : verdict === "manual" ? "high" : "medium";
  const mode = normalizeAutoMergeMode(autoMergeMode);
  const sections = [
    COMMENT_MARKER,
    "## Dependabot policy check",
    `**Verdict:** ${verdictSummary(tier)}`,
    `**Risk tier:** \`${tier}\` (label \`risk:${tier}\`). ${autoMergeSummary(tier, mode)}`,
    `**PR:** #${pull.number} — ${sanitizeInlineText(pull.title)}`,
    `**Changed files:** ${renderFiles(files)}`,
  ];

  if (flags.length > 0) {
    sections.push(`**Needs attention before merge**\n\n${flags.map((flag) => `- ${flag}`).join("\n")}`);
  } else {
    const updatesSummary =
      tier === "low" ? "all direct updates are patch updates" : "all direct updates are minor or patch";
    sections.push(
      `**Policy checks:** only dependency declarations and lockfile changed; ${updatesSummary}; the lockfile root matches \`package.json\`.`,
    );
  }

  const impactScan = renderImpactScan(impact);
  if (impactScan) {
    sections.push(`**Impact scan (static usage at base commit)**\n\n${impactScan}`);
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
      "This check never approves, merges directly, pushes or deletes branches. " +
      "Auto-merge is opt-in and only arms eligible tiers; required checks still gate the merge. " +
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
  impact = [],
  openCodeReview = "",
  autoMergeMode = "off",
}) {
  const mode = normalizeAutoMergeMode(autoMergeMode);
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
  let risk = "high";
  if (flags.length === 0) {
    risk = resolvedUpdates.every((update) => update.bump === "patch") ? "low" : "medium";
  }
  const verdict = risk === "high" ? "manual" : "routine";
  labels.push(`risk:${risk}`);
  const comment = renderComment({
    pull,
    files,
    updates: resolvedUpdates,
    flags,
    notes,
    impact,
    verdict,
    risk,
    autoMergeMode: mode,
    openCodeReview,
  });

  return {
    verdict,
    risk,
    autoMergeMode: mode,
    autoMergeAllowed: isAutoMergeAllowed(risk, mode),
    updates: resolvedUpdates,
    flags,
    notes,
    impact,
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
  for (const name of missing) {
    await ensureLabel({ repo, name, token, fetchImpl, apiUrl });
  }
  if (missing.length > 0) {
    await apiRequest(fetchImpl, apiUrl, token, `/repos/${repo}/issues/${number}/labels`, {
      method: "POST",
      body: { labels: missing },
    });
  }
  const stale = (existingLabels ?? [])
    .map((label) => label.name)
    .filter((name) => RISK_LABELS.has(name) && !labels.includes(name));
  for (const name of stale) {
    await apiRequest(
      fetchImpl,
      apiUrl,
      token,
      `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    );
  }
  return { applied: missing, removed: stale };
}

export async function runTriage({
  repo,
  number,
  token,
  dryRun = false,
  autoMergeMode = "off",
  fetchImpl = fetch,
  apiUrl = DEFAULT_API_URL,
  repositoryRoot = "",
  openCodeReview = "",
  log = console.log,
}) {
  if (!repo || !number) throw new Error("Both a repository (owner/name) and PR number are required.");
  const mode = normalizeAutoMergeMode(autoMergeMode);
  const pull = await fetchPullRequest(fetchImpl, apiUrl, token, repo, number);
  if (!isDependabotPullRequest(pull, repo)) {
    log(`Skipping PR #${number}: not a same-repository Dependabot PR.`);
    return {
      skipped: true,
      verdict: "skipped",
      autoMergeAction: "none",
      pullNodeId: "",
      headSha: "",
    };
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
  const basePackage = parseManifest(basePackageText, "base package.json");
  const headPackage = parseManifest(headPackageText, "head package.json");
  const baseLock = parseManifest(baseLockText, "base package-lock.json");
  const headLock = parseManifest(headLockText, "head package-lock.json");
  let impact = [];
  if (repositoryRoot && basePackage && headPackage && baseLock && headLock) {
    try {
      const analysis = analyzeDependencyChanges({
        basePackage,
        headPackage,
        baseLock,
        headLock,
      });
      impact = analyzeRepositoryImpact({
        root: repositoryRoot,
        updates: analysis.updates,
        packageJson: basePackage,
        lock: baseLock,
      });
    } catch {
      log("Repository impact scan unavailable; continuing with the dependency table only.");
    }
  }
  const result = evaluatePullRequest({
    pull,
    files,
    basePackage,
    headPackage,
    baseLock,
    headLock,
    impact,
    openCodeReview,
    autoMergeMode: mode,
  });
  const autoMergeAction = decideAutoMergeAction({
    risk: result.risk,
    mode,
    autoMerge: Boolean(pull.auto_merge),
  });

  if (dryRun) {
    log(result.comment);
    log(`Dry run: risk=${result.risk}; planned auto-merge action=${autoMergeAction}.`);
    return {
      ...result,
      dryRun: true,
      commentAction: "dry-run",
      labelsApplied: [],
      labelsRemoved: [],
      autoMergeAction: "none",
      plannedAutoMergeAction: autoMergeAction,
      pullNodeId: pull.node_id ?? "",
      headSha: pull.head?.sha ?? "",
    };
  }

  const commentAction = await upsertComment({
    repo,
    number,
    token,
    body: result.comment,
    fetchImpl,
    apiUrl,
  });
  const { applied: labelsApplied, removed: labelsRemoved } = await applyLabels({
    repo,
    number,
    labels: result.labels,
    existingLabels: pull.labels,
    token,
    fetchImpl,
    apiUrl,
  });
  log(
    `Dependabot triage PR #${number}: risk=${result.risk}; auto-merge=${autoMergeAction}; comment ${commentAction.action}; labels added: ${
      labelsApplied.length > 0 ? labelsApplied.join(", ") : "none"
    }; removed: ${labelsRemoved.length > 0 ? labelsRemoved.join(", ") : "none"}.`,
  );
  return {
    ...result,
    commentAction: commentAction.action,
    labelsApplied,
    labelsRemoved,
    autoMergeAction,
    pullNodeId: pull.node_id ?? "",
    headSha: pull.head?.sha ?? "",
  };
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    repo: process.env.GITHUB_REPOSITORY ?? "",
    pr: null,
    eventPath: process.env.GITHUB_EVENT_PATH ?? "",
    reviewFile: process.env.OPENCODE_REVIEW_FILE ?? "",
    apiUrl: process.env.GITHUB_API_URL ?? DEFAULT_API_URL,
    autoMergeMode: process.env.DEPENDABOT_AUTO_MERGE ?? "off",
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
    else if (arg === "--auto-merge-mode") args.autoMergeMode = next();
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

function outputValue(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ");
}

export function writeGitHubOutputs(result, outputPath = process.env.GITHUB_OUTPUT) {
  if (!outputPath) return;
  const action = outputValue(result?.autoMergeAction ?? "none");
  const risk = outputValue(result?.risk ?? "");
  const pullNodeId = outputValue(result?.pullNodeId ?? "");
  const headSha = outputValue(result?.headSha ?? "");
  appendFileSync(
    outputPath,
    `auto_merge_action=${action}\nrisk_tier=${risk}\npull_node_id=${pullNodeId}\nhead_sha=${headSha}\n`,
    "utf8",
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/dependabot-triage.mjs [--repo owner/name] [--pr N] [--event path] [--review-file path] [--auto-merge-mode off|low|medium] [--dry-run]",
    );
    return;
  }
  const { repo, pr } = resolveContext(args);
  if (!repo || !pr) {
    throw new Error("Set GITHUB_REPOSITORY and GITHUB_EVENT_PATH, or pass --repo and --pr.");
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  const result = await runTriage({
    repo,
    number: pr,
    token,
    dryRun: args.dryRun,
    apiUrl: args.apiUrl,
    repositoryRoot: process.cwd(),
    openCodeReview: readReviewFile(args.reviewFile),
    autoMergeMode: args.autoMergeMode,
  });
  writeGitHubOutputs(result);
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
