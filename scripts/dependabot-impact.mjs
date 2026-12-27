#!/usr/bin/env node
/**
 * Deterministic repository-usage scan for Dependabot updates.
 *
 * Reads only the trusted base checkout (never executes it), bounds the number
 * and size of files it reads, skips symlinks and generated directories, and
 * returns compact usage evidence for each direct dependency update. The triage
 * comment and the optional OpenCode prompt both use this evidence.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";

const SKIP_DIRECTORIES = new Set([
  ".cache",
  ".git",
  ".next",
  ".turbo",
  "coverage",
  "graphify-out",
  "local",
  "node_modules",
  "out",
  "playwright-report",
  "test-results",
]);
const SCANNABLE_EXTENSIONS = new Set([
  ".cjs",
  ".css",
  ".js",
  ".json",
  ".jsx",
  ".mjs",
  ".scss",
  ".ts",
  ".tsx",
  ".yaml",
  ".yml",
]);
const SKIPPED_FILES = new Set(["package-lock.json"]);
const MAX_SCAN_FILES = 800;
const MAX_SCAN_DEPTH = 8;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_REFERENCES_PER_PACKAGE = 60;
const MAX_SNIPPET_LENGTH = 160;
const MAX_SCRIPT_LENGTH = 160;
const MAX_IMPACT_PROMPT_LENGTH = 2200;
const MODULE_SPECIFIER_PATTERN =
  String.raw`(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"'\n]+)["']`;

function cleanText(value, maxLength = MAX_SNIPPET_LENGTH) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function areaForPath(path) {
  if (path.startsWith("src/")) return "app source";
  if (path.startsWith("tests/components/")) return "component tests";
  if (path.startsWith("tests/e2e/")) return "Playwright tests";
  if (path.startsWith("tests/")) return "unit tests";
  if (path.startsWith("scripts/")) return "project scripts";
  if (path.startsWith(".github/workflows/")) return "CI workflows";
  if (path === "tsconfig.json" || /^[^/]+\.config\.[cm]?[jt]s$/.test(path)) {
    return "project config";
  }
  return "repository files";
}

function listScannableFiles(root) {
  if (!root || !existsSync(root)) return [];
  const files = [];
  const stack = [{ directory: resolve(root), depth: 0 }];
  while (stack.length > 0 && files.length < MAX_SCAN_FILES) {
    const { directory, depth } = stack.pop();
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name) && depth < MAX_SCAN_DEPTH) {
          stack.push({ directory: full, depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const path = relative(resolve(root), full).split(sep).join("/");
      if (SKIPPED_FILES.has(path)) continue;
      if (!SCANNABLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      try {
        if (statSync(full).size > MAX_FILE_BYTES) continue;
      } catch {
        continue;
      }
      files.push({ full, path });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function findModuleSpecifiers(content) {
  const pattern = new RegExp(MODULE_SPECIFIER_PATTERN, "g");
  const found = [];
  for (const match of content.matchAll(pattern)) {
    const specifier = match[1];
    if (!specifier) continue;
    const index = match.index ?? 0;
    const lineStart = content.lastIndexOf("\n", index - 1) + 1;
    const lineEnd = content.indexOf("\n", index);
    const rawLine = content.slice(lineStart, lineEnd === -1 ? content.length : lineEnd);
    found.push({
      specifier,
      line: (content.slice(0, index).match(/\n/g)?.length ?? 0) + 1,
      snippet: cleanText(rawLine),
    });
  }
  return found;
}

function specifierMatches(specifier, packageName) {
  return specifier === packageName || specifier.startsWith(`${packageName}/`);
}

function binariesForPackage(lock, name) {
  const bin = lock?.packages?.[`node_modules/${name}`]?.bin;
  if (typeof bin === "string") {
    return [name.includes("/") ? name.split("/").pop() : name];
  }
  if (!bin || typeof bin !== "object") return [];
  return Object.keys(bin)
    .map((value) => cleanText(value, 80))
    .filter(Boolean)
    .sort();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchingScripts(packageJson, binaries) {
  if (binaries.length === 0) return [];
  const patterns = binaries.map(
    (binary) => new RegExp(`(?:^|[\\s;&|()/])${escapeRegExp(binary)}(?=$|[\\s;&|()])`),
  );
  return Object.entries(packageJson?.scripts ?? {})
    .filter(
      ([, command]) =>
        typeof command === "string" && patterns.some((pattern) => pattern.test(command)),
    )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, command]) => ({
      name: cleanText(name, 80),
      command: cleanText(command, MAX_SCRIPT_LENGTH),
    }));
}

/**
 * Scan the trusted base checkout for usage evidence for each direct update.
 * Exported for tests; never executes repository code.
 */
export function analyzeRepositoryImpact({ root, updates, packageJson, lock }) {
  if (!root || !existsSync(root) || !Array.isArray(updates) || updates.length === 0) {
    return [];
  }
  const files = listScannableFiles(root);
  if (files.length === 0) return [];

  const names = [...new Set(updates.map((update) => String(update?.name ?? "")).filter(Boolean))];
  const stats = new Map(
    names.map((name) => [
      name,
      { references: [], referenceCount: 0, areaCounts: new Map(), appSourceCount: 0 },
    ]),
  );

  for (const file of files) {
    let content;
    try {
      content = readFileSync(file.full, "utf8");
    } catch {
      continue;
    }
    const specifiers = findModuleSpecifiers(content);
    if (specifiers.length === 0) continue;
    for (const name of names) {
      const match = specifiers.find((entry) => specifierMatches(entry.specifier, name));
      if (!match) continue;
      const stat = stats.get(name);
      const area = areaForPath(file.path);
      stat.referenceCount += 1;
      stat.areaCounts.set(area, (stat.areaCounts.get(area) ?? 0) + 1);
      if (area === "app source") stat.appSourceCount += 1;
      if (stat.references.length < MAX_REFERENCES_PER_PACKAGE) {
        stat.references.push({
          path: file.path,
          area,
          line: match.line,
          snippet: match.snippet,
        });
      }
    }
  }

  return updates.map((update) => {
    const name = String(update?.name ?? "");
    const stat = stats.get(name) ?? {
      references: [],
      referenceCount: 0,
      areaCounts: new Map(),
      appSourceCount: 0,
    };
    const binaries = binariesForPackage(lock, name);
    const areas = [...stat.areaCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([area, count]) => ({ area, count }));
    return {
      name,
      from: update?.from ?? null,
      to: update?.to ?? null,
      bump: update?.bump ?? "unknown",
      scope: update?.scope ?? "unknown",
      typePackage: name.startsWith("@types/"),
      binaries,
      scripts: matchingScripts(packageJson, binaries),
      references: stat.references,
      referenceCount: stat.referenceCount,
      areas,
      appSourceCount: stat.appSourceCount,
    };
  });
}

function plural(count, singular) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

/**
 * Render bounded plain-text evidence for the model prompt.
 */
export function formatImpactText(impact, maxLength = MAX_IMPACT_PROMPT_LENGTH) {
  if (!Array.isArray(impact) || impact.length === 0) return "";
  const production = impact
    .filter((entry) => entry.scope && entry.scope !== "development")
    .map((entry) => entry.name);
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
        .map((script) => `${script.name} (${script.command})`);
      const moreScripts = entry.scripts.length > 4 ? ` +${entry.scripts.length - 4} more` : "";
      parts.push(`npm scripts: ${scripts.join(", ")}${moreScripts}`);
    }
    if (entry.referenceCount > 0) {
      const areas = (entry.areas ?? [])
        .slice(0, 4)
        .map((item) => `${item.area} (${item.count})`)
        .join(", ");
      const examples = (entry.references ?? [])
        .slice(0, 3)
        .map((ref) => {
          const location = `${ref.path}${ref.line ? `:${ref.line}` : ""}`;
          const snippet = String(ref.snippet ?? "").replace(/[;\s]+$/, "");
          return entry.referenceCount <= 3 && snippet
            ? `${location} (${snippet})`
            : location;
        });
      const moreRefs =
        entry.referenceCount > examples.length
          ? ` +${entry.referenceCount - examples.length} more`
          : "";
      const appNote = entry.appSourceCount === 0 ? "; no app-source references" : "";
      parts.push(
        `referenced by ${plural(entry.referenceCount, "file")} in ${areas}: ${examples.join(", ")}${moreRefs}${appNote}`,
      );
    } else if (!entry.typePackage) {
      parts.push("no direct imports or config references found");
    }
    lines.push(
      `- ${entry.name} (${entry.bump}, ${entry.scope}): ${parts.join("; ") || "no usage evidence found"}.`,
    );
  }
  if (impact.length > 20) lines.push(`- ...and ${impact.length - 20} more updates.`);

  let text = lines.join("\n");
  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength).trimEnd()}\n[truncated]`;
  }
  return text;
}
