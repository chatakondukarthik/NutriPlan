import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = resolve("scripts/check-public-tree.mjs");
const root = process.cwd();

function run(cwd: string, args: string[] = []) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
  });
}

describe("public-tree guard", () => {
  it("passes on the public tree", () => {
    const result = run(root);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("public tree check passed");
  });

  it("blocks a force-added local-only file", () => {
    const dir = mkdtempSync(join(tmpdir(), "nutriplan-public-tree-"));

    try {
      spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
      spawnSync("git", ["config", "user.email", "test@users.noreply.github.com"], {
        cwd: dir,
        encoding: "utf8",
      });
      spawnSync("git", ["config", "user.name", "Test"], { cwd: dir, encoding: "utf8" });
      copyFileSync(resolve(".gitignore"), join(dir, ".gitignore"));

      mkdirSync(join(dir, "local"));
      writeFileSync(join(dir, "local", "session.md"), "private working notes\n");
      spawnSync("git", ["add", "-f", "local/session.md"], { cwd: dir, encoding: "utf8" });

      const result = run(dir, ["--staged"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("local/session.md — local-only working area");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
