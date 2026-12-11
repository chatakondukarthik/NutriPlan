import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * The app is one static bundle now: there is no server runtime to hide a
 * Node-only dependency behind. This test keeps a `node:` import or a direct
 * `process.env` read out of `src/`, where it would either fail at runtime or
 * be replaced at build time with a meaningless value.
 *
 * Environment probes belong in `src/lib/runtime.ts`, which reads through
 * `globalThis.process` and degrades to `undefined` in a browser.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = path.join(ROOT, "src");

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
  }
  return files;
}

describe("static bundle boundary", () => {
  const files = walk(SRC);

  it("has no Node built-in imports in application source", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const match = text.match(/from\s+["']node:[^"']+["']|require\(\s*["']node:/);
      if (match) offenders.push(`${path.relative(ROOT, file)} → ${match[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("reads the environment only through the runtime probe", () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (path.relative(SRC, file) === "lib/runtime.ts") continue;
      const text = readFileSync(file, "utf8");
      if (/\bprocess\s*\.\s*env\b/.test(text)) offenders.push(path.relative(ROOT, file));
    }
    expect(offenders).toEqual([]);
  });
});
