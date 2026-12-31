# Deploying NutriPlan

NutriPlan is a static site. The host serves HTML, JavaScript, CSS and the SQLite
WASM engine; it never receives, stores or processes the user's database. Each
user opens one `.sqlite` file from their own device and saves it back themselves.

That changes the deployment shape completely from the old Node server:

- no database volume, no `data/` directory, no server process;
- no API routes, server actions, health endpoint, request gate or reverse proxy;
- no user data, accounts, sessions or secrets on the host;
- one build artefact: `out/`.

---

## 1. Build and preview

Requirements: Node.js 26 (pinned by `.node-version`).

```bash
npm ci
npm run build       # next build -> out/
npm run preview     # static server on http://127.0.0.1:4176
```

`npm run preview` is not a generic directory listing. It serves `out/` with the
MIME types the export needs (`text/javascript`, `application/wasm`), applies the
same security headers as `public/_headers`, resolves trailing-slash directories,
and returns `404.html` for missing routes. Use it to check a production build
locally.

Do not use `python -m http.server` for verification: it serves `.wasm` with the
wrong MIME type and the database engine fails to start.

To verify a deployed site with the same suite, point Playwright at it. The local
web server is skipped when the override is set:

```bash
PLAYWRIGHT_BASE_URL=https://your-site.pages.dev npx playwright test
```

That checks the gate, file create/open, save and recovery, schema refusal,
corrupt-file handling and the offline shell against the real host and headers.

---

## 2. Cloudflare Pages

Create a Pages project from the GitHub repository:

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `out` |
| Root directory | repository root |
| Node version | 26 (pinned by `.node-version`; Cloudflare's default is older) |
| Environment variables | none required |

The build runs `scripts/check-node-version.mjs` first. It refuses to build when
the running Node, `.node-version`, `engines.node` or `@types/node` disagree, so
Cloudflare cannot deploy on an unexpected runtime. See
[`reference/DEPENDENCIES.md`](reference/DEPENDENCIES.md).

Pull requests get automatic preview deployments with the same static files;
Cloudflare marks them `noindex` and they never touch production. Production is
CI-gated: in the Pages project's **Settings → Build → Branch control**, turn off
**Enable automatic production branch deployments**, keep preview deployments
enabled, and create a **Deploy hook** for `main`. Save the hook URL as the GitHub
Actions repository secret `CLOUDFLARE_DEPLOY_HOOK_URL`. On a push to `main`,
`.github/workflows/ci.yml` runs the build, unit tests and Playwright first; only
after both jobs pass does its `deploy` job POST to the hook. If CI fails,
production is not deployed. Deploy hooks are bearer URLs: treat the secret as
sensitive and rotate the hook if it leaks.

No D1, KV, R2, Durable Objects or Worker script is involved: user data never
reaches Cloudflare.

Workers Static Assets works the same way: upload `out/` and serve it as static
assets. If you use another static host, make sure it:

- serves `sql-wasm.wasm` as `application/wasm`;
- serves `.js` as a JavaScript MIME type;
- supports `404.html` for unknown paths;
- lets you set the headers below (or accepts Cloudflare's `_headers` format).

---

## 3. Headers and caching

`public/_headers` is copied into `out/` and applied by Cloudflare Pages:

```
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'
  'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:
  blob: https:; font-src 'self' data:; connect-src 'self' https:
  http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:
  object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

`font-src 'self' data:` also covers custom fonts: bundled faces are exported
under `/_next/static/`, and files imported through Settings → Appearance are
loaded from IndexedDB as in-memory `FontFace` objects rather than fetched from a
remote host, so the CSP does not need a third-party font origin.

Why the two usually-unwanted directives are present:

- **`script-src 'unsafe-inline'`** — a static export embeds the RSC payload in
  inline `<script>` tags. A static host cannot mint a per-request nonce, so the
  alternative is an inline hash list that changes on every build. If you add a
  host that can inject a nonce, tighten this deliberately and test the export.
- **`'wasm-unsafe-eval'`** — `sql.js` compiles the bundled `sql-wasm.wasm`. This
  is narrower than `'unsafe-eval'`.

`connect-src` allows any HTTPS host because the user may configure an
OpenAI-compatible endpoint; loopback is allowed for local model servers. If you
know your users will only use one provider, narrow this list.

Caching:

- `_next/static/*` is content-hashed and cached immutably by Cloudflare.
- `sql-wasm.wasm` is cached for a year and is versioned with the app. If you
  replace it, change the URL or purge the cache.
- `sw.js` is explicitly `no-cache, no-store, must-revalidate`; an old worker must
  not pin an old asset list.
- HTML is revalidated on deploy so a new build is picked up.

The service worker (`public/sw.js`) caches the app shell for offline use. Bump
its cache name when changing the shell or the file lifecycle. User `.sqlite`
files are never cached by the service worker.

HSTS is not set in `_headers`. Add it only if the whole domain and its
subdomains are HTTPS-only and you control that decision.

---

## 4. Where user data lives

There is no server-side data directory. On a first visit, or when it cannot
safely reopen the last file, the app starts at a file gate:

- **Create and download** makes a new SQLite file and downloads it.
- **Open file** reads an existing file into memory.
- **Save a copy** exports the current in-memory database as a download.
- On Chromium desktop, the File System Access API can also write in place and
  remember the handle in IndexedDB.
- On every platform, the browser keeps a working copy of the open database in
  IndexedDB so a reload or reopened tab can continue from the open file and
  restore unsaved edits. It is cleared by **Close**, by clearing site data, or
  when it can no longer be opened.

The SQLite file is the backup. The browser's storage, the service worker cache
and `localStorage` are not backups:

- `localStorage` holds UI preferences, the active person id, the auto-resume
  flag, AI/USDA keys and USDA receipt tokens — never diary contents.
- IndexedDB holds a File System Access handle when the browser supports it, and
  a working copy of the open database for reload and reopened-tab continuation.
  The working copy is a convenience, not a backup: private browsing, quota
  pressure or clearing site data can remove it.
- Closing the tab discards the in-memory database. The next load continues from
  the working copy, including unsaved changes; **Close** discards them
  deliberately and removes the copy.
- A load reopens the file automatically only when its bytes still match the
  version this browser last saw. If the file changed, the gate offers the latest
  file or the unsaved working copy instead of choosing silently.

A file saved with a newer schema is refused by an older app before any write.
An older file is migrated in memory; save a copy if you want to keep the
upgraded form. Migrations are forward-only and additive.

Do not put the file in a folder a sync client rewrites while the app is open.
The save path checks the on-disk hash and refuses a conflict, but a sync tool
that races the write is outside the app's control.

---

## 5. Keys and external calls

AI and USDA keys are entered in Settings (**AI access** and **Data sources**)
and stored in this browser's `localStorage`, not in the SQLite file and not on
the host:

| Key | Storage |
|---|---|
| `np_person` | active person id |
| `np_autoresume` | whether the next load may reopen the remembered file |
| `nutriplan.aiSecrets` | provider keys, bound to provider + host |
| `nutriplan.usdaKey` | FoodData Central key |
| `nutriplan.usdaReceipts` | bound USDA receipt tokens |

Live USDA search and AI calls go directly from the browser to the provider. The
static host is not a proxy and cannot observe the request. A different browser
or a cleared site-data store loses the keys; the SQLite file still opens, but
live calls need the key again.

Settings includes clickable key-setup pop-ups for Google Gemini (AI Studio),
OpenRouter, GroqCloud, and both USDA paths. There is no shared key shipped or
automatic `DEMO_KEY` fallback: each user supplies a key, either USDA's public
`DEMO_KEY` (no signup, lower limits) or a free personal key. AI features are
optional and disabled until a key is configured. Every AI and USDA call is
listed in External call activity on the Settings page.

---

## 6. Upgrades and rollback

Because user data is not on the host, a deploy cannot migrate or damage it.

- **App upgrade.** Deploy the new build. On open, an older file migrates in
  memory. The user saves a copy to persist the new schema.
- **App rollback.** Use Cloudflare's deployment history. An older build refuses
  a file already saved by a newer build; it does not downgrade the schema. The
  file is left untouched and the message tells the user to open it with the
  newer app.
- **Schema changes.** Bump `CURRENT_SCHEMA_VERSION` in `src/lib/db/client.ts`
  together with the migration. Keep migrations additive and idempotent; the
  one destructive rebuild (`entries`) runs in a transaction.
- **Service worker.** Bump `VERSION` in `public/sw.js` when the shell or file
  lifecycle changes, so an installed app does not keep an old shell.

There is no server backup to take before an upgrade. Ask users to save a copy
before a major version if they want a pre-upgrade snapshot.

---

## 7. Verification

After a deploy:

```bash
# The app shell loads and the gate is the first screen.
curl -sI https://your-site.example/ | head

# Headers, CSP and content type.
curl -sI https://your-site.example/ | grep -i 'content-security-policy'
curl -sI https://your-site.example/sql-wasm.wasm | grep -iE 'content-type|cache-control'

# A missing path returns the static 404 page.
curl -s -o /dev/null -w '%{http_code}\n' https://your-site.example/no-such-page
```

In a browser:

1. The gate shows Open file / Create and download.
2. Create a file; the app opens and the file downloads.
3. Add a person or food; the file bar shows `unsaved` and Save actions enable.
4. Save a copy; the download is a real SQLite file (`PRAGMA integrity_check`)
   and the Save actions disable again.
5. Reload with unsaved edits; the file bar shows `browser copy` and the edits
   are still there. Reload a clean copy; the file reopens silently from the
   handle or the working copy. Close and reopen the tab; the file still
   continues from the working copy.
6. Reopen the saved copy; the change is there.
7. Try a file with `schema_migrations.version = 2`; the app refuses it and the
   file is unchanged.

Automated checks:

```bash
npm test                 # unit and integration
npm run typecheck
npm run build
npx playwright install chromium webkit
npm run test:e2e         # serves out/ on :4176
```

The Playwright suite runs Chromium and WebKit against the production export. It
hides the File System Access API so every browser takes the same
download/file-input path. Firefox is opt-in because its bundled build can fail
to launch on some macOS versions with `Could not find profile folder` (the OS
denies its sandbox):

```bash
npx playwright install firefox
PLAYWRIGHT_FIREFOX=1 npm run test:e2e
```

That is a local browser issue, not an app failure.

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `both async and sync fetching of the wasm failed` | `.wasm` served with the wrong MIME type or missing | serve `sql-wasm.wasm` as `application/wasm`; keep it in `out/` |
| `Failed to execute 'compile' on 'WebAssembly'` | CSP missing `'wasm-unsafe-eval'` | apply the headers from `public/_headers` |
| The app reloads to the file gate | the disk file changed, the working copy is missing or unusable, or the app was explicitly closed | choose the file again, or use **Recover unsaved changes** when offered; the working copy is not the file |
| Gate says to close other NutriPlan tabs or that the saved file did not respond | another tab or old window holds the IndexedDB upgrade open, or browser storage stalled | close other NutriPlan tabs and reload; the gate still offers Open file and Create file |
| Gate keeps "Checking" forever | obsolete build before bounded boot checks | update to the current build; boot opens are now timed out and always reach the gate |
| The file reopens as `browser copy` | the tab was reloaded or reopened and the working copy restored the file, with or without unsaved edits | continue working; Save a copy downloads a replacement, or reconnect the file on Chromium desktop |
| Save says the file changed on disk | another tab, editor or sync client wrote it | reload/reopen the file; do not overwrite |
| Save says read-only | another tab owns the file | take over editing or close the other tab |
| `This database file was saved by a newer version` | the file schema is newer than this build | open it with the newer app; the file is untouched |
| A page 404s after deploy | trailing-slash route missing from `out/` | rebuild; check the route exists as `route/index.html` |
| Old UI after deploy | service worker or HTML cache | bump `VERSION`, redeploy, hard reload |
| AI/USDA calls fail immediately | no key in this browser, or CSP `connect-src` blocked | set the key in Settings; check the browser console |
| Keys disappeared | site data cleared or different browser | re-enter keys; they are not in the SQLite file |

---

## 9. Known limitations

- **One writer.** Two tabs coordinate, but two devices do not. Sharing a file
  means taking turns, not syncing.
- **Download mode needs manual replacement.** Safari, Firefox and mobile cannot
  overwrite the opened file. The user downloads a copy and replaces the old one.
- **No in-place save on mobile.** The File System Access API is Chromium desktop
  only. iOS and Android always use the picker/download path.
- **Memory-bound database.** `sql.js` holds the whole database in memory. It is
  right for a personal food diary; it is not a multi-gigabyte store.
- **Recovery is best effort.** The browser working copy survives a reload or
  reopened tab, not every crash, private session or site-data clear. Keep
  saving the `.sqlite` file; that is the backup.
- **No server-side validation.** The database is the user's; a hand-edited file
  can contain anything. The app validates inputs and refuses newer schemas, but
  it cannot protect a user from editing their own file.
- **CSP still allows inline scripts.** A static export cannot use a nonce. Treat
  third-party scripts as a supply-chain decision and keep the dependency set
  small.
- **Keys are browser-local.** They are not encrypted at rest and are readable by
  any script running on the origin. That is the trade-off for having no server.
- **No malware scanning** of label images. They are parsed as images and sent to
  the configured model; they are not executed.
