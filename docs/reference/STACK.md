# NutriPlan — Stack

**Status:** implemented for the static, file-first release.
**Decisions:** D-027 and the file-first decision record.

---

## What runs it

| Layer | Choice | Why |
|---|---|---|
| Build/runtime | Node.js 26 (pinned by `.node-version`) | Required to build and to run tests/tooling; a pre-build guard keeps Node, `engines.node` and `@types/node` on the same major |
| Framework | Next.js 16 App Router, `output: "export"` | One static artefact; no server to operate |
| UI | React 19 + Tailwind 4 | Small hand-built design system, no component library |
| Motion | `motion` | Declarative, respects `prefers-reduced-motion` |
| Styling helpers | `clsx` + `tailwind-merge` via `cn()` | Conditional classes without duplicates |
| Language | TypeScript, strict | The nutrition model is the product |
| Database (browser) | `sql.js` 1.17 (SQLite 3.54.1) over a user-chosen file | Works on Chromium, WebKit, Firefox and mobile; no COOP/COEP |
| Database (tests/tools) | `node:sqlite` | A real synchronous SQLite engine in Node, no native addon |
| Tests | Vitest + Testing Library | Unit, repository and component tests |
| End-to-end | Playwright | Production export in Chromium and WebKit |
| Host | Cloudflare Pages / static assets | Free, CI-gated deploy, no server-side user data |

## Persistence model

The app is static. On first visit it shows a file gate:

1. The user opens an existing `.sqlite` file or creates a new one.
2. The bytes are read into the tab and loaded into `sql.js` in memory.
3. The same synchronous repository layer queries that in-memory database.
   A browser working copy in IndexedDB lets a reload or reopened tab continue
   from the open file and restore unsaved edits; it is not a backup.
4. Saving exports the bytes and writes them back:
   - Chromium desktop uses the File System Access API for in-place save and a
     remembered handle in IndexedDB.
   - Other browsers download a copy; the user replaces the old file.
5. Every save compares the SHA-256 read at open with the file on disk. A
   different hash refuses the save instead of overwriting.
6. Web Locks and a BroadcastChannel elect one writer when two tabs open the
   same file.
7. On load, the app reopens the file silently only when its bytes still match
   the version last seen. Without a handle it continues from the working copy.
   A changed or unreadable file, or a dirty working copy after a disk change,
   shows the gate with a choice.

The `.sqlite` file is the whole backup. Nothing is written to a server, D1, KV,
R2, OPFS or a browser database.

## Why `sql.js`

The official SQLite WASM build with OPFS needs cross-origin isolation
(`COOP`/`COEP`) and does not fit every browser. `sql.js` is a plain WASM build:

- it runs in Chromium, Safari, Firefox and mobile browsers without special
  headers;
- it works in Node/Vitest, so repository tests use the same SQL dialect;
- it matches the one-file model: bytes in, bytes out.

The cost is that the database lives in memory. That is right for a personal food
diary and is documented in the UI and [`docs/DEPLOYMENT.md`](../DEPLOYMENT.md).

## Static export constraints

- `next.config.ts` sets `output: "export"`, `trailingSlash: true` and
  `images.unoptimized: true`.
- Dynamic segments became query routes: `/foods/view?id=…`,
  `/foods/edit?id=…`, `/recipes/view?id=…`, `/recipes/edit?id=…`.
- Every page that calls `useSearchParams` wraps it in `<Suspense>`.
- Pages must not touch the database at module scope. `AppShell` gates the whole
  app, so DB-backed pages render only after a file is open.
- There are no server actions, route handlers or middleware. Mutations live in
  `src/app/actions.ts` as client functions.
- `public/_headers` supplies the CSP. It must keep `'unsafe-inline'` (static
  export embeds inline RSC scripts) and `'wasm-unsafe-eval'` (SQLite WASM).
- `public/sql-wasm.wasm` is served at `/sql-wasm.wasm`; the loader maps both
  `sql-wasm.wasm` and `sql-wasm-browser.wasm` to the one copy.
- No literal `process.env` in modules reachable from a client component. Use
  `src/lib/runtime.ts` for environment probes.

## Theme and preferences

The active theme is selected by `data-theme` / `data-accent` / `data-motion` on
`<html>`. The choice is stored in `localStorage`, and a tiny pre-paint script in
`src/lib/appearance-boot.ts` (emitted from `src/app/layout.tsx`) applies it
before the first paint, so there is no flash. The same script applies saved
typography choices (`np_font_*`) to the role CSS variables. The active person
(`np_person`) and provider keys are also browser-local. None of them are written
into the SQLite file. Imported font files live separately in the browser's
IndexedDB `nutriplan-fonts` database; see [`FONTS.md`](FONTS.md).

Components use semantic token names (`bg-surface`, `text-muted`). A new page
inherits the palette; a new theme is one CSS block plus the token map.

`useMotionEnabled()` is the single switch every animated component reads, so the
Settings toggle and `prefers-reduced-motion` agree.

## Why the engine has no dependencies

`src/lib/nutrition/` imports nothing but its own types. No database, no
framework, no network.

This is the most important structural choice in the repo. The engine is the part
most likely to be wrong and the part that must stay testable in isolation. It
can be lifted into a worker, a CLI or a benchmark harness without touching a
line.

## Commands

```bash
npm run dev        # local dev server on 127.0.0.1:3000
npm run build      # static export to out/
npm run preview    # serve out/ with production headers on :4176
npm test           # unit, repository and component tests
npm run typecheck  # tsc --noEmit
npm run test:e2e   # Playwright against out/ (build first)
```

## Constraints to respect

- `src/lib/db/sqlite.ts` may use `node:sqlite` only through a runtime check; the
  browser must load `sql.js` and never a Node built-in.
- Repository modules must stay browser-safe. No `node:crypto`, `node:fs` or
  `node:path` at module scope.
- The engine must not gain an I/O dependency.
- The SQLite file, not the host, is the source of truth. Do not add a server
  cache or a hidden sync path.
- A schema change bumps `CURRENT_SCHEMA_VERSION` and ships a forward migration.
  Older files migrate; newer files are refused.
