# NutriPlan — Testing

**Type:** Reference (updated with the code it describes)
**Last verified:** 2026-12-31 — 132 files, 1,291 Vitest tests passing,
`tsc --noEmit` clean, static export green, 36 Playwright runs (18 cases)
passing in Chromium and WebKit.

This is the map of how NutriPlan is tested: what runs automatically, what is
still manual, and which risk each layer covers. A passing test means the
behaviour is asserted, not that a person audited it.

---

## Running it

```bash
npm test             # Vitest: unit + component
npm run typecheck    # tsc --noEmit; Vitest does not type-check
npm run build        # static export to out/
npm run test:e2e     # Playwright against out/; build first
```

The Playwright suite needs a built `out/`. It starts `scripts/serve-static.mjs`
on `:4176`, which serves the export with the Cloudflare headers and MIME types.

GitHub Actions runs the same layers in `.github/workflows/ci.yml`: a full
`npm audit --audit-level=high` (production and development dependencies), the
public-tree check, typecheck (with `noUnusedLocals` and `noUnusedParameters`),
Vitest and the static build in `verify`, alongside a Playwright matrix
(Chromium in one job and WebKit split across two shards). A final `e2e` job
named `Playwright (Chromium and WebKit)` aggregates the matrix results so the
required status check keeps one name. Superseded pull-request runs are
cancelled, but pushes to `main` always finish. On pushes to `main`, a final
`deploy` job triggers the Cloudflare Pages production deploy hook only after
both `verify` and `e2e` succeed; pull-request runs skip it. CodeQL runs
separately with `security-extended` queries; its analysis check is recommended
as a required status check. The owner-only settings checklist is in
[`../security/GITHUB-SETTINGS.md`](../security/GITHUB-SETTINGS.md).

---

## Vitest projects

| Project | Environment | Include | What it proves |
|---|---|---|---|
| `unit` | node | `tests/**/*.test.ts` | Engine, repositories, migrations, browser-safe helpers |
| `component` | jsdom | `tests/components/**/*.test.tsx` | Interaction, keyboard, ARIA, form state |

Repository tests use a real SQLite file through `node:sqlite`. The browser uses
`sql.js`; both sit behind the same synchronous adapter in
`src/lib/db/sqlite.ts`, so the SQL and transaction behaviour are shared.

Keep DOM tests in `component` and SQLite tests in `unit`. A few `unit` files opt
into jsdom only to test browser globals (storage, motion sound) without
rendering a component; do not add more exceptions casually.

The component setup in `tests/setup/dom.ts` supplies the browser APIs jsdom
lacks (`matchMedia`, `ResizeObserver`, canvas and object URLs) once for every
test. Keep those shims there rather than feature-detecting them in individual
test files.

Both projects also load `tests/setup/console-guard.ts`. Unexpected calls to
`console.log`, `console.info`, `console.warn` or `console.error`, and Node
process warnings, fail the test instead of printing noise on a green run. A
test that deliberately exercises a logged failure spies on the console method
and asserts what was logged (see the action, USDA and AI error tests). The
only allowlisted message is Motion's reduced-motion notice, which is expected
when a test deliberately disables Motion. Browser storage helpers go through
`src/lib/browser-storage.ts`, which returns `localStorage` only when `window`
exists so Node 26 does not emit an `ExperimentalWarning` during node tests.

---

## What the unit and component layers cover

| Area | Representative files | What is asserted |
|---|---|---|
| Nutrition engine | `tests/engine.test.ts`, `tests/units.test.ts`, `tests/recipe.test.ts`, `tests/defaults.test.ts` | Omitted is `unknown`, never `0`; scaling; coverage; energy sanity; units and portions; household defaults and egg counts |
| Recipes | `tests/recipes*.test.ts`, `tests/graph-*.test.ts`, `tests/components/food-inspector.test.tsx` | Drafts, blocks, output weight, immutable versions, snapshots, conversion, custom ingredient names and food swaps |
| Plan | `tests/plan*.test.ts`, `tests/targets.test.ts` | Calendar, rollups, pinned versions, day/week assessment, thresholds |
| Profile and targets | `tests/profile*.test.ts`, `tests/targets.test.ts` | Mifflin/Katch–McArdle, pace, rails, overrides, persistence |
| Schema and migrations | `tests/schema-version.test.ts`, `tests/db-recovery.test.ts`, `tests/household-migration.test.ts` | Newer schema refused without touching the file; pre-marker and empty-marker files migrate; unknown additive tables tolerated; interrupted `entries` rebuild recovers; ambiguous roster refused; duplicate migration idempotent |
| File lifecycle | `tests/file-boot.test.ts`, `tests/idb.test.ts`, `tests/browser-boot.test.ts`, `tests/e2e/local-first.spec.ts`, `tests/hash.test.ts` | Boot decision table; clean and dirty working-copy recovery in browsers without a handle; bounded IndexedDB opens (blocked, timed-out and late success); gate always stops checking after storage or remembered-handle stalls; create/open/save/reopen; disabled Save actions; reload and reopened-tab recovery; hash comparison; download fallback; stale schema; corrupt file; stable cache keys |
| Storage migration | `tests/person-server.test.ts`, `tests/ai-secrets.test.ts`, `tests/usda-receipt.test.ts`, `tests/components/data-sources.test.tsx` | Person and keys live in `localStorage`; stale/forged values fall back; keys bound to `provider@host`; USDA keys are saved, replaced and removed without entering the database |
| Key setup help | `tests/components/data-sources.test.tsx`, `tests/components/ai-settings.test.tsx` | USDA demo and personal pop-ups show official links and limits; the demo action fills `DEMO_KEY`; Gemini, OpenRouter and GroqCloud steps name the exact fields, base URLs and links; dialogs close on Escape and restore focus |
| Typography | `tests/fonts.test.ts`, `tests/appearance-boot.test.ts`, `tests/font-store.test.ts`, `tests/components/typeface-settings.test.tsx` | Four roles and selection round-trips (including borrowed bundled defaults); pre-paint CSS variables and malformed values refused; IndexedDB metadata/bytes written and deleted together; picker bundled/installed/imported flows, scan permission and manual family validation, file magic/format/size rejection, quota/blocked library errors (bounded so a blocked library reports instead of hanging), corrupt/missing fallback, delete confirmation, header "Reset typefaces" and picker "Reset to defaults" inline confirmations keep the library, "Use for all roles" enabled for every role with inline Yes/No confirmation, guide links and custom-font steps, and no SQLite/backup involvement |
| Modal shell | `tests/components/modal.test.tsx`, `tests/components/use-dialog-focus.test.tsx` | Dialogs portal to the body outside the transformed `#app-scroll` pane; `html`, `body` and `#app-scroll` lock with reference counting and restore; focus enters and restores with `preventScroll`; the shared panel carries phone-sheet and desktop-dialog layout with an internal scrolling body |
| Security | `tests/security*.test.ts`, `tests/bundle-boundary.test.ts` | URL checks, no `node:` or literal `process.env` in client-reachable modules, no server-only imports in the bundle |
| AI boundaries | `tests/ai-*.test.ts`, `tests/usda*.test.ts` | Retry/fallback, daily cap, prompt delimiters, activity refresh, USDA errors name the user's key and Settings path, no automatic `DEMO_KEY` fallback |
| Activity ledger | `tests/activity-retention.test.ts`, `tests/components/activity-panel.test.tsx` | Cap/TTL pruning, durable daily budget, reading spend does not write a counter row, filter empty states |
| Release and version | `tests/release.test.ts`, `tests/components/release-notes.test.tsx` | Version matches `package.json` and the newest note; notes newest-first; seen marker is browser-local, falls back safely, and opens once |
| Dependency automation | `tests/dependabot-triage.test.ts`, `tests/dependabot-impact.test.ts`, `tests/dependabot-auto-merge.test.ts`, `tests/opencode-pr-review.test.ts` | Risk tiers, comment upsert, risk-label replacement, deterministic base-checkout impact scan for scripts/config/source references, auto-merge enable/disable actions, dry-run reads only, benign unstable-status refusal versus unexpected mutation failures, optional OpenCode review provider/model key selection, usage evidence in the prompt, secret allowlist sync, rate-limit/transient retry backoff and retry limits, non-retryable auth failures, output bounds and sanitized failure reasons |
| Components | `tests/components/**` | Search, forms, dialogs, keyboard, error states, accessibility contract |

---

## Playwright (production export)

`tests/e2e/local-first.spec.ts` runs Chromium and WebKit against `out/`. Each
browser hides `showSaveFilePicker`/`showOpenFilePicker`, so the test exercises
the same file-input/download path Safari, Firefox and mobile use.

The suite is fully parallel: every test gets a fresh browser context and its
own temporary SQLite directory, with no shared mutable state. On CI, Chromium
runs in one job with 4 workers (the standard Ubuntu runner's 4 vCPUs), while
WebKit is split across two shards with 2 workers each. Linux WebKit runs a
browser and a web process per worker; four WebKit workers in one 4-vCPU job
starve each other until clicks time out in Playwright's stability check. Even
with two workers, a WebKit click's stability check on CI can take a couple of
seconds, so the two longer typography flows call `test.slow()` rather than
relying on the default 30s timeout. On CI Playwright records trace and video
only when a test is retried, not for every passing run. Locally Playwright
uses its default of half the logical cores unless overridden with
`--workers=N`.

Playwright emulates `prefers-reduced-motion: reduce`. It is a real app mode,
not a test backdoor: entrance animations render as plain boxes and the looping
background wash stops. Without it, Linux WebKit on CI spends seconds per click
waiting for animated boxes to settle. Motion preferences have component tests
of their own, so the e2e suite focuses on the file lifecycle.

| Case | What it proves |
|---|---|
| Gate renders first | No DB-backed page runs before a file is open; deep links are gated; a download-mode browser shows no misleading Save button |
| Blocked file database | An old tab holding IndexedDB version 1 blocks the upgrade; the gate explains the problem and offers Open file instead of checking forever; closing the old tab lets a reload read normally |
| Create, navigate, reopen | A created file downloads, client navigation keeps it open, a hard link or reload continues from the working copy, and a closed tab reopens the same file at the same URL; explicit **Close** removes the copy and returns to the gate |
| Download a copy | The settings copy is a real SQLite file with `integrity_check = ok` and schema 1 |
| Browser key storage | AI and USDA keys are saved in `localStorage`, absent from the exported database bytes, and still reported as saved after reopening the file |
| Key setup help | Settings opens USDA demo/personal help and AI provider steps with official links; the demo action fills `DEMO_KEY` in the field |
| Key help layout | On a phone viewport key help is a bottom sheet; on desktop it is a centred two-column dialog. Both stay inside the viewport, scroll only their body, lock `html`/`body`/`#app-scroll`, and leave the page scroll position unchanged while opening, scrolling inside, and closing |
| Fonts | The in-app font guide opens with trusted sources and custom-font steps; a real WOFF2 from the production export imports, survives a hard refresh via `localStorage` + IndexedDB and is re-registered as a `FontFace`; unsupported/spoofed files are refused; header "Reset typefaces" and picker "Reset to defaults" confirmations keep the library; delete removes both IndexedDB stores and resets roles; installed scan (mocked API), manual family validation, inline Yes/No confirmation for "Use for all roles" and picker "Reset to defaults" work under the real CSP |
| Release notes | The newest note opens once in a browser, stays quiet after a reload, reopens from the footer mark, appears in About history, and portals to the body while locking page scroll |
| Read every page | Opening the diary, plan, recipes, foods, profile, about, glossary and settings does not dirty the file |
| Save stays disabled | Save a copy is disabled on a clean file, enables after a change, and disables after the copy is downloaded |
| Reload restores edits | A dirty reload comes back as a `browser copy` with the new row, and saving it writes a real SQLite file |
| Write, save, reopen | Adding a person marks the file unsaved; Save a copy contains the new row; reopening the copy shows it |
| Newer schema | A schema-2 file is refused with a clear message and the gate stays usable |
| Corrupt file | A non-SQLite file reports an error instead of opening an empty database |

The suite fails on uncaught JavaScript errors and console errors. WebKit
reports an aborted Next.js prefetch as an “access control checks” error during
a hard navigation; that one browser navigation race is filtered, with the
reason in the test. On CI Playwright forbids `.only`, retries a failed test
once to capture diagnostics, but `failOnFlakyTests` still fails the run if the
retry was needed. A failing run uploads `test-results/` and the HTML report as
an artifact for seven days.

Firefox is opt-in because its bundled build can fail to launch on some macOS
versions (OS sandbox denial):

```bash
npx playwright install firefox
PLAYWRIGHT_FIREFOX=1 npm run test:e2e
```

---

## Manual and known gaps

| Gap | Why it is manual | Mitigation |
|---|---|---|
| File System Access picker | Native picker cannot be driven by an automated browser | The download/file-input path is automated; the handle path is code-reviewed and shared with the same save/hash logic |
| Physical iOS / Android | No device lab in this repository | WebKit and Chromium mobile emulation cover layout; a real-device smoke test is still needed before release |
| Safari desktop picker | Native picker; automated WebKit uses the input fallback | Same as above |
| Edge | Chromium engine is covered by the Chromium project | A smoke test on the installed browser before release |
| Firefox | Local launch failure on some macOS versions | Run with `PLAYWRIGHT_FIREFOX=1` where it launches; the input fallback is engine-neutral |
| Live AI/USDA calls | Require real keys and spend | Unit tests mock providers; the Settings copy names the user's key and links official key pages; no live call runs in the suite. A manual USDA check on 2026-12-12 exercised a valid key (12 candidates, one logged network call) and an invalid key (the Data sources message), then scanned both exported databases for the secrets. |
| Large databases | `sql.js` holds the file in memory | Not a supported multi-gigabyte store; no performance promise beyond a personal diary |
| Malicious file / hostile CSV | A hand-edited SQLite file can contain anything | Schema check, input validation, size/row caps, no code execution from data |

---

## Conventions

- A test name states the behaviour and the consequence, not the implementation.
- Use a temporary directory and a real SQLite file for repository tests; never
  touch `data/` or the developer's database.
- Prefer a user-visible assertion in component tests (`getByRole`, `getByLabel`)
  over a class name or DOM shape.
- When adding a schema change, add one test for an older file and one for a
  newer file. A newer file must be refused before any write.
- When changing the file lifecycle or app shell, bump `VERSION` in
  `public/sw.js` and re-run the production e2e suite.
- Do not leave unexpected console output or process warnings in the suite;
  assert intentional logs with a spy rather than silencing the channel.
