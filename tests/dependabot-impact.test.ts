import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeRepositoryImpact,
  formatImpactText,
} from "../scripts/dependabot-impact.mjs";

const lock = {
  lockfileVersion: 3,
  packages: {
    "node_modules/@acme/test-utils": { version: "16.3.3" },
    "node_modules/@types/example": { version: "26.6.12" },
    "node_modules/@acme/plugin": { version: "6.4.0" },
    "node_modules/framework": { version: "16.5.3", bin: { framework: "bin/framework" } },
    "node_modules/styles": { version: "4.3.5" },
    "node_modules/compiler": { version: "7.1.2", bin: { compiler: "bin/compiler" } },
    "node_modules/runner": { version: "5.1.2", bin: { runner: "bin/runner" } },
  },
};

const packageJson = {
  scripts: {
    build: "framework build",
    test: "runner run",
    typecheck: "compiler --noEmit",
  },
};

type ImpactEntry = {
  name: string;
  bump: string;
  scope: string;
  typePackage: boolean;
  scripts: Array<{ name: string; command: string }>;
  references: Array<{ path: string; line: number; area: string; snippet: string }>;
  referenceCount: number;
  areas: Array<{ area: string; count: number }>;
  appSourceCount: number;
};

function makeTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "nutriplan-impact-test-"));
  mkdirSync(join(dir, "src", "app"), { recursive: true });
  mkdirSync(join(dir, "tests", "components"), { recursive: true });
  mkdirSync(join(dir, "node_modules", "framework"), { recursive: true });
  mkdirSync(join(dir, "local"), { recursive: true });
  writeFileSync(
    join(dir, "src", "app", "page.tsx"),
    'import Link from "framework/link";\nimport { animation } from "animation/react";\n',
  );
  writeFileSync(
    join(dir, "src", "app", "globals.css"),
    '@import "styles";\n',
  );
  writeFileSync(
    join(dir, "tests", "components", "example.test.tsx"),
    'import { render } from "@acme/test-utils";\n',
  );
  writeFileSync(
    join(dir, "vitest.config.ts"),
    'import react from "@acme/plugin";\n\nexport default [react()];\n',
  );
  writeFileSync(
    join(dir, "node_modules", "framework", "ignored.ts"),
    'import "framework";\n',
  );
  writeFileSync(join(dir, "local", "ignored.ts"), 'import "framework";\n');
  return dir;
}

describe("Dependabot repository impact scan", () => {
  it("maps updates to scripts, config and source references in the base checkout", () => {
    const dir = makeTempRepo();
    try {
      const updates = [
        { name: "framework", from: "16.5.1", to: "16.5.3", bump: "patch", scope: "production" },
        {
          name: "@acme/plugin",
          from: "6.3.1",
          to: "6.4.0",
          bump: "minor",
          scope: "development",
        },
        { name: "compiler", from: "7.0.2", to: "7.1.2", bump: "minor", scope: "development" },
        { name: "@types/example", from: "26.6.12", to: "26.6.13", bump: "patch", scope: "development" },
        { name: "styles", from: "4.3.4", to: "4.3.5", bump: "patch", scope: "development" },
        {
          name: "@acme/test-utils",
          from: "16.3.0",
          to: "16.3.3",
          bump: "patch",
          scope: "development",
        },
        { name: "runner", from: "5.1.1", to: "5.1.2", bump: "patch", scope: "development" },
      ];
      const impact = analyzeRepositoryImpact({
        root: dir,
        updates,
        packageJson,
        lock,
      }) as ImpactEntry[];

      const byName = new Map<string, ImpactEntry>(impact.map((entry) => [entry.name, entry]));
      expect(impact).toHaveLength(updates.length);
      const next = byName.get("framework")!;
      expect(next).toMatchObject({
        scripts: [{ name: "build", command: "framework build" }],
        referenceCount: 1,
        appSourceCount: 1,
        areas: [{ area: "app source", count: 1 }],
      });
      expect(next.references[0]).toMatchObject({
        path: "src/app/page.tsx",
        line: 1,
        area: "app source",
        snippet: 'import Link from "framework/link";',
      });
      const pluginReact = byName.get("@acme/plugin")!;
      expect(pluginReact).toMatchObject({
        scripts: [],
        referenceCount: 1,
        appSourceCount: 0,
        areas: [{ area: "project config", count: 1 }],
      });
      expect(pluginReact.references[0]).toMatchObject({
        path: "vitest.config.ts",
        line: 1,
        snippet: 'import react from "@acme/plugin";',
      });
      expect(byName.get("compiler")).toMatchObject({
        scripts: [{ name: "typecheck", command: "compiler --noEmit" }],
        referenceCount: 0,
      });
      expect(byName.get("@types/example")!.typePackage).toBe(true);
      expect(byName.get("styles")).toMatchObject({
        referenceCount: 1,
        areas: [{ area: "app source", count: 1 }],
      });
      expect(byName.get("@acme/test-utils")).toMatchObject({
        referenceCount: 1,
        areas: [{ area: "component tests", count: 1 }],
      });
      expect(byName.get("runner")!.scripts).toEqual([
        { name: "test", command: "runner run" },
      ]);

      const text = formatImpactText(impact);
      expect(text).toContain("Production dependencies changed: framework.");
      expect(text).toContain(
        '- @acme/plugin (minor, development): referenced by 1 file in project config (1): vitest.config.ts:1 (import react from "@acme/plugin"); no app-source references.',
      );
      expect(text).toContain(
        "- compiler (minor, development): npm scripts: typecheck (compiler --noEmit); no direct imports or config references found.",
      );
      expect(text).toContain("- @types/example (patch, development): type definitions package (compile-time only).");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports development-only batches and bounds the prompt evidence", () => {
    const dir = makeTempRepo();
    try {
      const impact = analyzeRepositoryImpact({
        root: dir,
        updates: [
          {
            name: "@acme/plugin",
            from: "6.3.1",
            to: "6.4.0",
            bump: "minor",
            scope: "development",
          },
        ],
        packageJson,
        lock,
      });
      const text = formatImpactText(impact);
      expect(text).toContain(
        "All direct updates are development dependencies (no direct production dependency changed).",
      );
      const bounded = formatImpactText(impact, 40);
      expect(bounded.length).toBeLessThanOrEqual(40 + "\n[truncated]".length);
      expect(bounded).toContain("[truncated]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns no evidence when the checkout or update list is unavailable", () => {
    expect(
      analyzeRepositoryImpact({
        root: join(tmpdir(), "nutriplan-missing-impact-root"),
        updates: [{ name: "next", bump: "patch", scope: "production" }],
        packageJson,
        lock,
      }),
    ).toEqual([]);
    expect(analyzeRepositoryImpact({ root: tmpdir(), updates: [], packageJson, lock })).toEqual([]);
  });
});
