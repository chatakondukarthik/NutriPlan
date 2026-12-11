import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { findNodeVersionProblems } from "../scripts/check-node-version.mjs";

const script = resolve("scripts/check-node-version.mjs");

const aligned = {
  running: "26.13.1",
  pinned: "26",
  engines: "^26.0.0",
  typesNode: "^26.6.11",
};

describe("node version guard", () => {
  it("passes on the repository", () => {
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("node version check passed");
  });

  it("accepts an aligned runtime, engine and type definitions", () => {
    expect(findNodeVersionProblems(aligned)).toEqual([]);
  });

  it("rejects a runtime from another major", () => {
    const problems = findNodeVersionProblems({ ...aligned, running: "24.19.0" });
    expect(problems.join("\n")).toMatch(/Running Node 24\.19\.0/);
  });

  it("rejects an engine range that excludes the pinned major", () => {
    const problems = findNodeVersionProblems({ ...aligned, engines: ">=24" });
    expect(problems.join("\n")).toMatch(/engines\.node/);
  });

  it("rejects Node types from another major", () => {
    const problems = findNodeVersionProblems({ ...aligned, typesNode: "^24.0.0" });
    expect(problems.join("\n")).toMatch(/@types\/node/);
  });
});
