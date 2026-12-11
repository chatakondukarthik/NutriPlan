import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The layout is one system, not a per-page patch.
 *
 * These are structural assertions on purpose: a unit test cannot see a
 * scrollbar appear, but it can refuse a new route that invents its own
 * `<main>` or a Foods pane that forgets to reserve its gutter.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = path.join(ROOT, "src");

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (full.endsWith(".tsx")) files.push(full);
  }
  return files;
}

function read(relative: string): string {
  return readFileSync(path.join(ROOT, relative), "utf8");
}

const TSX = walk(SRC);

describe("one page shell", () => {
  it("frames every page at 6xl and keeps reading measures inside it", () => {
    const shell = read("src/components/page-shell.tsx");
    expect(shell).toContain("max-w-6xl");
    expect(shell).toContain("max-w-3xl");
    expect(shell).toContain('data-page-shell=""');
  });

  it("has no page-owned <main> outside the shell", () => {
    const shellPaths = new Set([
      path.join(SRC, "components", "page-shell.tsx"),
      // AppShell owns the single <main> for the whole app.
      path.join(SRC, "components", "app-shell.tsx"),
    ]);
    const offenders = TSX.filter((file) => !shellPaths.has(file))
      .filter((file) => /<main[\s>]/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file));

    expect(offenders).toEqual([]);
  });

  it("routes the app's screens through the shell", () => {
    const screens = [
      "src/app/about/page.tsx",
      "src/app/foods/page.tsx",
      "src/app/foods/view/page.tsx",
      "src/app/foods/import/page.tsx",
      "src/app/glossary/page.tsx",
      "src/app/profile/page.tsx",
      "src/app/recipes/page.tsx",
      "src/app/recipes/view/page.tsx",
      "src/app/settings/page.tsx",
      "src/components/diary.tsx",
      "src/components/food-editor.tsx",
      "src/components/plan-board.tsx",
    ];

    for (const screen of screens) {
      expect(read(screen), `${screen} should use PageShell`).toContain("<PageShell");
    }
  });

  it("keeps About on the shared 6xl frame", () => {
    // About is a reference page of cards and tables, not a single reading
    // column. It used the narrow measure and visibly sat inset from every
    // other route on a laptop.
    expect(read("src/app/about/page.tsx")).not.toContain('measure="reading"');
  });

  it("keys the header and footer to the same 6xl frame", () => {
    expect(read("src/components/site-header.tsx")).toContain("max-w-6xl");
    expect(read("src/components/site-footer.tsx")).toContain("max-w-6xl");
  });

  it("keeps every loading skeleton on the shell", () => {
    const skeletons = read("src/components/page-skeletons.tsx");
    expect(skeletons).toContain("PageShell");
    expect(skeletons).not.toMatch(/<main[\s>]/);
  });
});

describe("stable scrollbars", () => {
  it("reserves the app scroll gutter on both edges", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/#app-scroll\s*\{[^}]*scrollbar-gutter:\s*stable both-edges/);
    expect(css).toMatch(/\.scroll-stable\s*\{[^}]*scrollbar-gutter:\s*stable/);
  });

  it("reserves the Foods results gutter", () => {
    const browser = read("src/components/foods-browser.tsx");
    expect(browser).toContain("scroll-stable");
    expect(browser).toContain("max-h-[70vh]");
  });

  it("keeps origin filters on one horizontally scrollable row", () => {
    const browser = read("src/components/foods-browser.tsx");
    expect(browser).toContain('aria-label="Filter by origin"');
    expect(browser).toContain("overflow-x-auto");
    expect(browser).toContain("h-9 w-max");
  });
});
