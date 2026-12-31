# NutriPlan

Plan your meals. Know what is in them.

A nutrition-first meal planner: build a recipe from real ingredients, see what
it actually contains, put it in a week, and watch the day fill up.

**Status:** local-first rebuild complete. The app is a static website with no
server-side user data. Every diary, recipe, plan and profile lives in one
SQLite file that you open from disk and save yourself. See
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for hosting and
[`docs/build/PLAN.md`](docs/build/PLAN.md) for the build plan. The design system
is the Thali Ledger — [`docs/design/THALI-LEDGER.md`](docs/design/THALI-LEDGER.md).

## A note on history

This repository starts from the verified public release tree. Some historical
documents cite commit hashes from the earlier private development history;
those hashes are kept as provenance and do not resolve here.

---

## Quick start

```bash
npm ci
npm run dev      # http://127.0.0.1:3000
npm test         # unit and integration tests
npm run build    # static export to out/
npm run preview  # serve out/ with Cloudflare-style headers on :4176
```

No database service, no Docker, no accounts and no build-time secrets. Node 26
is required (pinned by `.node-version`).

On first visit the app shows a file gate. Choose **Create and download** to make
a new `.sqlite` file, or **Open file** to read an existing one. The browser
reads the file into memory; nothing is uploaded. That file is the entire backup.
On later visits the browser reopens the file silently when its bytes are
unchanged, and continues from its local working copy after a reload or reopened
tab, including unsaved edits.

The local `data/nutriplan.sqlite` is the old Node development/test database. It
is gitignored, is not shipped in `out/`, and the static app never reads it. A
new file starts with the bundled starter pack.

---

## How storage works

One file, one owner:

- The app is static HTML, CSS and JavaScript. Cloudflare (or any static host)
  only serves those files.
- `sql.js` runs SQLite inside the browser tab. The database lives in memory
  while the tab is open. A browser-local working copy in IndexedDB lets a reload
  or reopened tab continue from the open file and restore unsaved edits; it is
  not a second backup.
- Appearance preferences (theme, motion, typography role selections) are stored
  in `localStorage`. Font files imported in Settings → Appearance live in a
  separate IndexedDB database (`nutriplan-fonts`), survive a hard refresh, and
  are never written into the SQLite file or its backups. Clearing site data
  removes imported fonts; deleting a font in the picker removes it from that
  browser.
- You choose the `.sqlite` file. Saving downloads a replacement, or overwrites
  the opened file in place when the browser supports the File System Access API
  (Chromium desktop).
- Safari, Firefox, iOS and Android use the file picker plus download path. They
  cannot replace a file directly, so saving downloads a replacement copy you
  replace yourself. A reload or reopened tab continues from the working copy.
- Every save compares the SHA-256 of the copy on disk with the hash read at
  open. If the file changed, the save is refused rather than overwriting it.
- Two tabs coordinate through Web Locks and a BroadcastChannel. One tab is the
  writer; another can take over.
- Save and Save a copy stay disabled until something actually changes. Leaving
  the page with unsaved edits asks first, and the browser keeps a recovery copy
  so an accidental reload can continue from that checkpoint.
- Schema migrations run in memory on open. A newer schema is refused with a
  clear message and the file is left untouched.

The file is portable SQLite. Keep it in a local folder you back up. Clearing
site data or choosing **Close** removes the browser working copy, so the
`.sqlite` file remains the thing to keep. Do not keep two copies and switch
between them, and do not let a cloud-sync client rewrite the file while the app
has it open.

---

## Deploy

Build a static export and serve `out/`:

```bash
npm run build
```

Cloudflare Pages (or Workers Static Assets):

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `out` |
| Node version | 26 (pinned by `.node-version`) |

Pull requests get automatic Cloudflare preview deployments. Production deploys
only after CI passes on `main`, through a Cloudflare Pages deploy hook stored as
the `CLOUDFLARE_DEPLOY_HOOK_URL` GitHub Actions secret. There are no runtime
environment variables or server secrets. `public/_headers` supplies the CSP and
security headers; `public/sql-wasm.wasm` is served as `application/wasm`. See
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the deploy hook setup, header
details, local preview and troubleshooting.

---

## What works today

- Open or create a portable SQLite file. An unchanged file reopens silently;
  the gate appears when the browser has no file, the file changed on disk, or
  a recovered working copy needs a decision.
- 166-food starter pack, searchable by name, including familiar Indian staples.
- Add a food with grams, millilitres, or a household portion (`1 katori`,
  `1 medium`).
- See the day's nutrition against a target, per nutrient group, with coverage
  for values that are unknown.
- Every value carries its source; missing values show as `unknown`, never `0`.
- Build a recipe in five sections: ingredients, method, instructions, yield,
  review; group ingredients into steps with subtotals.
- Record a measured output weight; per-100 g changes, the total does not.
- Save immutable recipe versions; planned versions never change underneath you.
- Plan a week: four slots a day, recipes or foods placed by tap or drag.
- Read the plan as a day or a week; energy and protein for the day, fibre,
  vitamins and limits for the week.
- Set a profile; daily energy and protein targets are derived from it, including
  a lean-mass equation and gentle/steady/fast pace.
- Switch light/dark/system, four accents and motion; the choice is stored in
  this browser and applied before paint.
- Give Headings, Body, Numbers & stats and Code & technical their own
  typefaces in Settings → Appearance: bundled defaults, installed fonts on this
  device, or imported `.woff2`, `.woff`, `.ttf` or `.otf` files. Bundled faces
  are self-hosted, imported files stay in this browser's IndexedDB library and
  never enter the SQLite file, and the in-app Font guide covers trusted
  sources, formats, licensing and making your own typeface.
- Use your own AI keys and your own USDA FoodData Central key from Settings,
  with pop-up setup steps for Google Gemini, OpenRouter, GroqCloud, and USDA's
  no-signup demo or personal key. Calls go directly from your browser to the
  provider; keys stay in this browser's localStorage and are not exported in
  the SQLite file.
- Recover unsaved edits after a reload; Save actions stay disabled while the
  file is clean.
- Install as a web app where the browser supports it.

## What does not work yet

- No sync, accounts, or multi-device sharing. One file belongs to one person at
  a time.
- No in-place saving outside Chromium desktop. Other browsers download a new
  copy that you replace yourself.
- No archive ZIP. The SQLite file is the archive.
- Imported fonts and appearance preferences are browser-local, not part of the
  SQLite file, and do not sync between devices or browsers.
- Live USDA search needs a key (USDA's no-signup `DEMO_KEY` or a free personal
  key). The bundled starter pack is intentionally small and does not cover every
  food.
- AI features need your own provider key. There is no shared key and no proxy.
- Logging what was actually eaten against the plan is still future work.

---

## Repo layout

```
src/
  app/                 static routes; every DB-backed page runs behind the gate
  components/          UI, file bar, settings panels, theme controls
  lib/
    nutrition/         pure calculation engine, no I/O
    db/                SQLite schema, migrations, repositories, sql.js adapter
    browser-file.ts    open/save/hash/tab coordination and working-copy recovery
    client-store.ts    change notifications and useDbData
    data/              bundled starter pack and presets
    ai/                browser-side providers, config and activity ledger
    food-sources/      USDA client and local key/receipt storage
public/                static assets, wasm, service worker, security headers
scripts/               starter-pack builder and static preview server
tests/                 unit, integration and Playwright end-to-end tests
docs/                  product, decisions, deployment and technical memory
```

The nutrition engine in `src/lib/nutrition/` remains pure: plain data in, plain
data out. That is deliberate — it is the part most likely to be wrong, so it is
the easiest part to test without a browser.

---

## A note on data honesty

The bundled starter pack is a small, curated set of 166 foods. It is not a USDA
snapshot and it is not a substitute for one. Foods added through live USDA
search, AI estimation, or manual entry carry their own source and confidence.

The product rule is permanent:

> A nutrient is `known`, `estimated`, or `unknown`. It is never silently zero.

`unknown` is a first-class state in the data model, the UI, and the tests.

---

## Security and licensing

NutriPlan is local-first: no accounts, no telemetry, no server-side sessions and
no user data on the host. The static host sees requests for app files only. The
one exception is deliberate: when you run a live USDA or AI request, your
browser calls that provider directly with your own key.

Keys are kept in `localStorage`, not in the SQLite file, so sharing the file
does not share secrets. Imported font files are kept in browser IndexedDB,
checked by extension, size, magic bytes and real `FontFace` loading before they
are saved, and never fetched from a remote font host. A compromised page or a
malicious model response is still a risk; model output is treated as untrusted
data. Read [`SECURITY.md`](SECURITY.md) and
[`docs/security/`](docs/security/) before exposing the app or changing the CSP.
Typography storage and validation are documented in
[`docs/reference/FONTS.md`](docs/reference/FONTS.md).

Report a vulnerability privately via **Security → Report a vulnerability**.

Licensed MIT (see [`LICENSE`](LICENSE)). Third-party code and data, plus
data-source terms, are listed in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

---

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a change. It covers
the public-repository hygiene rules, the Graphify workflow, and the verification
checklist.

Personal notes, session context, local databases, keys, screenshots and agent
skills stay in `local/` (gitignored) or in machine-local tool directories. They
are never committed. If you find private material in the public tree, report it
privately using [`SECURITY.md`](SECURITY.md).

The repository also includes CI for type checking, tests, Playwright, the
static build and CodeQL, plus Dependabot for npm and GitHub Actions. The
owner-only GitHub settings checklist is in
[`docs/security/GITHUB-SETTINGS.md`](docs/security/GITHUB-SETTINGS.md).

---

## Docs

Start at [`docs/00-INDEX.md`](docs/00-INDEX.md).

| Document | What it is |
|---|---|
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, public-repo hygiene, Graphify workflow and verification |
| [`docs/security/GITHUB-SETTINGS.md`](docs/security/GITHUB-SETTINGS.md) | The owner-only GitHub security checklist |
| [`docs/product/PRODUCT.md`](docs/product/PRODUCT.md) | Vision and the one loop |
| [`docs/product/SCOPE.md`](docs/product/SCOPE.md) | In / Next / Later / Never |
| [`docs/decisions/DECISIONS.md`](docs/decisions/DECISIONS.md) | The decision register |
| [`docs/reference/NUTRITION.md`](docs/reference/NUTRITION.md) | The calculation contract |
| [`docs/reference/DATA-MODEL.md`](docs/reference/DATA-MODEL.md) | Entities |
| [`docs/build/PLAN.md`](docs/build/PLAN.md) | Slices and definition of done |
| [`docs/research/RESEARCH.md`](docs/research/RESEARCH.md) | Open questions |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Static hosting, file model, headers, backups |

Specifications live in [`docs/spec/`](docs/spec/).
