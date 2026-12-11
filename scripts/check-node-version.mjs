#!/usr/bin/env node
/**
 * Node version guard.
 *
 * The runtime, the declared engine and the Node type definitions must describe
 * the same major. @types/node is the type surface of the runtime; if it moves
 * ahead of .node-version, the type checker starts accepting APIs that do not
 * exist on the pinned Node.
 *
 * Run directly (`npm run check:node`) or automatically through `prebuild`.
 * See docs/reference/DEPENDENCIES.md for the upgrade policy.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function versionNumbers(range) {
  return [...String(range).matchAll(/\d+/g)].map((match) => Number(match[0]));
}

function firstMajor(range) {
  return versionNumbers(range)[0];
}

export function findNodeVersionProblems({ running, pinned, engines, typesNode }) {
  const pinnedMajor = firstMajor(pinned);
  if (pinnedMajor === undefined) {
    return ["Cannot read a Node major from .node-version."];
  }

  const problems = [];
  if (firstMajor(running) !== pinnedMajor) {
    problems.push(
      `Running Node ${running}, but .node-version pins ${pinned}. ` +
        `Install the pinned major (Node ${pinnedMajor}).`,
    );
  }

  if (!versionNumbers(engines).includes(pinnedMajor)) {
    problems.push(
      `package.json engines.node is "${engines}", which does not allow Node ${pinnedMajor}. ` +
        "Keep engines.node in step with .node-version.",
    );
  }

  const typesMajor = firstMajor(typesNode);
  if (typesMajor !== pinnedMajor) {
    problems.push(
      `@types/node is "${typesNode}" (Node ${typesMajor ?? "?"} types), but the runtime is Node ${pinnedMajor}. ` +
        "Bump .node-version, engines.node and @types/node together.",
    );
  }

  return problems;
}

export function readNodeVersionFiles(root = ROOT) {
  const pinned = readFileSync(resolve(root, ".node-version"), "utf8").trim();
  const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  return {
    running: process.versions.node,
    pinned,
    engines: pkg.engines?.node ?? "",
    typesNode: pkg.devDependencies?.["@types/node"] ?? "",
  };
}

function main() {
  const files = readNodeVersionFiles();
  const problems = findNodeVersionProblems(files);
  if (problems.length > 0) {
    console.error("node version check failed:");
    for (const problem of problems) console.error(`- ${problem}`);
    console.error("See docs/reference/DEPENDENCIES.md for the upgrade policy.");
    process.exitCode = 1;
    return;
  }
  console.log(
    `node version check passed: running v${files.running}, pinned ${files.pinned}, @types/node ${files.typesNode}.`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();

export { firstMajor };
