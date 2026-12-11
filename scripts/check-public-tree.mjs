#!/usr/bin/env node
/**
 * Public-tree guard.
 *
 * Fails when a tracked or staged file is local-only, secret-looking,
 * machine-specific or too large for a source repository.
 *
 * Usage:
 *   node scripts/check-public-tree.mjs            # tracked files + history
 *   node scripts/check-public-tree.mjs --staged   # staged files + identity
 *
 * The check is deliberately conservative. A failure means the file belongs in
 * local/, or the value is a clearly fake placeholder that should be added to
 * the allowlist below.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STAGED = process.argv.includes("--staged");
const SELF = "scripts/check-public-tree.mjs";
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Absolute home paths in tests sometimes use a placeholder user. These are the
 * only names allowed to appear after /Users/ or /home/.
 */
const PLACEHOLDER_USERS = new Set([
  "alex",
  "demo",
  "example",
  "node",
  "runner",
  "test",
  "user",
  "username",
  "x",
  "you",
]);

/**
 * Values that are obviously fake and already used by the tests. Do not add a
 * real credential here.
 */
const SECRET_ALLOWLIST = new Set([
  "sk-proj-abc123def456ghi789",
  "sk-LEAK1234567890",
  "sk-abcdefghij",
  "sk-abcdefghijklmnop",
  "sk-abcdefghijklmno",
  "AIzaSyA1234567890abcdefghijk",
  "localdev-secret-abc123",
  "DEMO_KEY123",
]);

/**
 * Canonical private-range examples used by tests/security-urls.test.ts to
 * prove that those ranges are rejected. They are fixtures, not network data.
 */
const PII_ALLOWLIST = new Set(["10.0.0.5", "192.168.1.10", "172.16.0.1"]);

const RASTER = /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|tiff?|ico)$/i;
const MEDIA_ARCHIVE = /\.(?:mp4|mov|webm|avi|mkv|pdf|zip|tar|tgz|gz|7z|rar)$/i;

const PATH_RULES = [
  [/^data\//, "root data/ directory"],
  [/(^|\/)local(\/|$)/, "local-only working area"],
  [/(^|\/)\.agents(\/|$)/, "agent skills payload"],
  [/(^|\/)\.claude(\/|$)/, "Claude Code state"],
  [/(^|\/)\.codex(\/|$)/, "Codex state"],
  [/(^|\/)\.cursor(\/|$)/, "Cursor state"],
  [/(^|\/)\.gemini(\/|$)/, "Gemini CLI state"],
  [/(^|\/)\.opencode(\/|$)/, "OpenCode state"],
  [/(^|\/)\.aider[^/]*(\/|$)/, "Aider state"],
  [/(^|\/)\.continue(\/|$)/, "Continue state"],
  [/(^|\/)\.windsurf(\/|$)/, "Windsurf state"],
  [/(^|\/)\.openhands(\/|$)/, "OpenHands state"],
  [/(^|\/)\.roo(\/|$)/, "Roo Code state"],
  [/(^|\/)\.kiro(\/|$)/, "Kiro state"],
  [/(^|\/)\.codeium(\/|$)/, "Codeium state"],
  [/(^|\/)\.tabnine(\/|$)/, "Tabnine state"],
  [/(^|\/)\.github\/hooks(\/|$)/, "local git hooks"],
  [/(^|\/)spike(\/|$)/, "throwaway spike"],
  [/(^|\/)graphify-out(\/|$)/, "generated code graph"],
  [/(^|\/)\.impeccable(\/|$)/, "local design tooling"],
  [/(^|\/)skills-lock\.json$/, "agent skill lockfile"],
  [/(^|\/)docs\/SESSION-/i, "session context in docs/"],
  [/(^|\/)docs\/session(\/|$)/i, "session context in docs/"],
  [/(^|\/)docs\/personal(\/|$)/i, "personal context in docs/"],
  [/(^|\/)docs\/bugs(\/|$)/i, "private bug notes in docs/"],
  [/\.local\.md$/i, "local-only note"],
  [/^(?:session|transcript|handoff|scratch)[-_.]/i, "session context at the repository root"],
  [/(^|\/)node_modules(\/|$)/, "installed dependencies"],
  [/(^|\/)\.next(\/|$)/, "Next build output"],
  [/(^|\/)out(\/|$)/, "static build output"],
  [/(^|\/)coverage(\/|$)/, "test coverage output"],
  [/(^|\/)test-results(\/|$)/, "Playwright artefacts"],
  [/(^|\/)playwright-report(\/|$)/, "Playwright artefacts"],
  [/(^|\/)blob-report(\/|$)/, "Playwright artefacts"],
  [/(^|\/)\.DS_Store$/, "OS metadata"],
  [/(^|\/)Thumbs\.db$/, "OS metadata"],
  [/\.log$/i, "log file"],
  [/\.(?:sqlite|sqlite3|db|db3)(?:-|$)/i, "database file or sidecar"],
  [/\.(?:pem|key|p12|pfx)$/i, "key material"],
  [/(^|\/)secrets\.json$/i, "secret dump"],
  [/(^|\/)id_rsa/i, "SSH private key"],
  [/(^|\/)\.envrc$/i, "env file"],
  [/(^|\/)\.code-workspace$/i, "machine-specific editor workspace"],
  [/\.(?:bak|tmp|swp|swo)$/i, "temporary file"],
  [/~$/, "temporary file"],
];

const SECRET_RULES = [
  ["OpenAI-style API key", /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{30,}\b/g],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ["Stripe live key", /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  [
    "database URL with a password",
    /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?):\/\/[^:\s/]+:[^@\s/]+@/gi,
  ],
];

const PII_RULES = [
  [
    "absolute home path",
    /\/(?:Users|home)\/([A-Za-z0-9._-]+)\//g,
    (match) => PLACEHOLDER_USERS.has(match[1].toLowerCase()),
  ],
  [
    "Windows home path",
    /C:\\Users\\([A-Za-z0-9._-]+)\\/g,
    (match) => PLACEHOLDER_USERS.has(match[1].toLowerCase()),
  ],
  [
    "machine-local email",
    /\b[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9.-]+\.local|localhost)\b/gi,
    null,
  ],
  ["session identifier", /\b(?:ses|msg)_[A-Za-z0-9]{10,}\b/g, null],
  ["private LAN address", /\b192\.168\.\d{1,3}\.\d{1,3}\b/g, null],
  ["private LAN address", /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, null],
  [
    "private LAN address",
    /\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g,
    null,
  ],
];

/**
 * These are checked with `git check-ignore --no-index`. They must stay
 * ignored even when the file is already tracked.
 */
const REQUIRED_IGNORES = [
  "local/sessions/example.md",
  "docs/SESSION-2026-01-01.md",
  "docs/session/example.md",
  "docs/personal/example.md",
  "docs/bugs/example.md",
  "example.local.md",
  ".agents/example",
  ".claude/example",
  ".codex/example",
  ".cursor/example",
  ".gemini/example",
  ".opencode/example",
  ".aider.example",
  ".continue/example",
  ".windsurf/example",
  ".openhands/example",
  ".roo/example",
  ".kiro/example",
  ".codeium/example",
  ".tabnine/example",
  ".github/hooks/example",
  "spike/example",
  "graphify-out/example",
  ".impeccable/example",
  "skills-lock.json",
  "example.sqlite",
  "example.sqlite-wal",
  "example.sqlite-shm",
  "example.db",
  "example.db-wal",
  "example.db-shm",
  ".env",
  ".env.local",
  "data/example.sqlite",
  ".DS_Store",
  "example.log",
  "example.png",
  "example.zip",
];

/**
 * Public assets that must remain trackable. `git check-ignore` must not match
 * these; otherwise the negated asset rules are broken.
 */
const REQUIRED_TRACKABLE = [
  ".env.example",
  "public/pwa-192x192.png",
  "public/icon.svg",
];

function git(args, options = {}) {
  return execFileSync("git", args, {
    cwd: process.cwd(),
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  });
}

function gitText(args) {
  return git(args, { encoding: "utf8" }).trim();
}

function listFiles() {
  const args = STAGED
    ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
    : ["ls-files", "-z"];
  const raw = git(args, { encoding: "buffer" });
  return raw.toString("utf8").split("\0").filter(Boolean);
}

function readContent(path) {
  if (!STAGED) {
    return readFileSync(path);
  }
  return git(["show", `:${path}`], {
    encoding: "buffer",
    maxBuffer: MAX_BYTES + 1024 * 1024,
  });
}

function sizeOf(path) {
  if (!STAGED) {
    return statSync(path).size;
  }
  return Number(gitText(["cat-file", "-s", `:${path}`]));
}

function isProbablyText(buffer) {
  return !buffer.subarray(0, 8192).includes(0);
}

function isLocalEmail(email) {
  return /@(?:[A-Za-z0-9.-]+\.local|localhost)$/i.test(String(email).trim());
}

function classifyPath(path) {
  if (path === ".env.example") {
    return null;
  }

  if (RASTER.test(path)) {
    return /^public\//i.test(path) ? null : "screenshot or image outside public/";
  }

  if (MEDIA_ARCHIVE.test(path)) {
    return "recording or archive; keep it in local/";
  }

  if (/(^|\/)\.env(?:\.|$)/i.test(path)) {
    return "env file";
  }

  for (const [pattern, label] of PATH_RULES) {
    if (pattern.test(path)) {
      return label;
    }
  }

  return null;
}

function findContentViolations(path, text) {
  const violations = [];
  const lines = String(text).split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    for (const [label, pattern] of SECRET_RULES) {
      for (const match of line.matchAll(pattern)) {
        if (SECRET_ALLOWLIST.has(match[0])) {
          continue;
        }
        violations.push({ path, line: index + 1, label });
      }
    }

    for (const [label, pattern, allow] of PII_RULES) {
      for (const match of line.matchAll(pattern)) {
        if (PII_ALLOWLIST.has(match[0]) || allow?.(match)) {
          continue;
        }
        violations.push({ path, line: index + 1, label });
      }
    }
  }

  const seen = new Set();
  return violations.filter((violation) => {
    const key = `${violation.line}:${violation.label}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function checkIgnoreRules() {
  const violations = [];

  for (const path of REQUIRED_IGNORES) {
    const result = spawnSync("git", ["check-ignore", "--no-index", "-q", path], {
      cwd: process.cwd(),
    });
    if (result.status !== 0) {
      violations.push(`${path} — not ignored; restore the rule in .gitignore`);
    }
  }

  for (const path of REQUIRED_TRACKABLE) {
    const result = spawnSync("git", ["check-ignore", "--no-index", "-q", path], {
      cwd: process.cwd(),
    });
    if (result.status === 0) {
      violations.push(`${path} — should be trackable but is ignored`);
    }
  }

  return violations;
}

function checkConfiguredIdentity() {
  const violations = [];
  const emails = new Set();

  for (const key of ["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"]) {
    if (process.env[key]) {
      emails.add(process.env[key]);
    }
  }

  try {
    const configured = gitText(["config", "user.email"]);
    if (configured) {
      emails.add(configured);
    }
  } catch {
    // A missing identity is not a leak; Git will complain on commit.
  }

  for (const email of emails) {
    if (isLocalEmail(email)) {
      violations.push(
        "configured git identity — machine-local email; use a public address or the GitHub noreply address",
      );
    }
  }

  return violations;
}

function checkHistory() {
  const violations = [];

  let log;
  try {
    log = gitText(["log", "--all", "--format=%H%x09%ae%x09%ce"]);
  } catch {
    return violations;
  }
  if (!log) {
    return violations;
  }

  for (const row of log.split("\n")) {
    const [sha, author, committer] = row.split("\t");
    if (isLocalEmail(author) || isLocalEmail(committer)) {
      violations.push(`commit ${sha.slice(0, 7)} — machine-local author or committer email`);
    }
  }

  let shas = [];
  try {
    shas = gitText(["log", "--all", "--format=%H"]).split("\n").filter(Boolean);
  } catch {
    return violations;
  }

  for (const sha of shas.slice(0, 500)) {
    let message = "";
    try {
      message = gitText(["show", "-s", "--format=%B", sha]);
    } catch {
      continue;
    }
    for (const violation of findContentViolations(`commit ${sha.slice(0, 7)} message`, message)) {
      violations.push(`${violation.path}:${violation.line} — ${violation.label}`);
    }
  }

  return violations;
}

function main() {
  const files = listFiles();
  const violations = [];

  for (const path of files) {
    const pathLabel = classifyPath(path);
    if (pathLabel) {
      violations.push(`${path} — ${pathLabel}`);
      continue;
    }

    let size;
    try {
      size = sizeOf(path);
    } catch {
      violations.push(`${path} — tracked file is missing from the working tree`);
      continue;
    }

    if (size > MAX_BYTES) {
      violations.push(
        `${path} — ${(size / 1024 / 1024).toFixed(1)} MB; keep large artefacts in local/`,
      );
      continue;
    }

    if (path === SELF) {
      continue;
    }

    let buffer;
    try {
      buffer = readContent(path);
    } catch {
      violations.push(`${path} — could not read file content`);
      continue;
    }

    if (!isProbablyText(buffer)) {
      continue;
    }

    for (const violation of findContentViolations(path, buffer.toString("utf8"))) {
      violations.push(`${violation.path}:${violation.line} — ${violation.label}`);
    }
  }

  for (const violation of checkIgnoreRules()) {
    violations.push(violation);
  }

  if (STAGED) {
    for (const violation of checkConfiguredIdentity()) {
      violations.push(violation);
    }
  } else {
    for (const violation of checkHistory()) {
      violations.push(violation);
    }
  }

  const unique = [...new Set(violations)].sort();

  if (unique.length > 0) {
    console.error(`public tree check failed: ${unique.length} violation(s)`);
    for (const violation of unique) {
      console.error(`  x ${violation}`);
    }
    console.error(
      "Move local material to local/ or use a clearly fake placeholder. See docs/reference/AI-SESSIONS.md.",
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    `public tree check passed: ${files.length} ${STAGED ? "staged" : "tracked"} file(s).`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main();
}

export { classifyPath, findContentViolations, isLocalEmail };
