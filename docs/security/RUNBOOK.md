# Security runbook — local-first static app

Operational steps for the current local-first deployment. The host serves static
files only; every user owns one SQLite file on their own device. Nothing here
assumes a server, a database volume, a gate or an ops team.

The older Node/server runbook is superseded. Historical audit documents in this
directory still describe that architecture; for current deployment use
[`../DEPLOYMENT.md`](../DEPLOYMENT.md).

## 1. Start and stop

```bash
npm ci
npm run dev            # next dev -H 127.0.0.1 -> http://127.0.0.1:3000
npm run build          # static export -> out/
npm run preview        # serve out/ with production headers on :4176
```

There is no server process to stop and no writable data volume. Closing the tab
discards the in-memory database; the next load continues from the browser
working copy, including unsaved changes. An explicit **Close** discards them
and removes that copy.

## 2. Where the data lives

| Location | Contents | Backup? |
|---|---|---|
| User-chosen `.sqlite` file | foods, recipes, plans, diary, people, settings | **yes — this is the backup** |
| Browser `localStorage` | `np_person`, `np_autoresume`, AI keys, USDA key, USDA receipt tokens | no |
| Browser IndexedDB | File System Access handle and reload/reopened-tab working copy | no |
| Service worker cache | app shell and hashed assets | no |
| `data/nutriplan.sqlite` in this repo | old Node development database, gitignored | not used by the static app |

The file is opened into memory. The app keeps a browser working copy in
IndexedDB for reload and reopened-tab recovery only; it is not a backup and
does not replace the file. Saves compare the on-disk SHA-256 with the hash read at open. A conflict
is refused rather than overwritten.

Check a file without opening it in the app:

```bash
sqlite3 /path/to/diary.sqlite 'PRAGMA integrity_check;'
sqlite3 /path/to/diary.sqlite 'SELECT MAX(version) FROM schema_migrations;'
```

Expected: `ok` and the current schema version. A newer version than the app
understands is refused by design.

## 3. Browser support and save modes

| Browser | Open | Save |
|---|---|---|
| Chrome / Edge desktop | file picker or remembered handle | in place, or Save as copy |
| Safari desktop / iOS | file picker | download a copy, replace manually |
| Firefox | file picker | download a copy, replace manually |
| Android Chromium | file picker | download a copy, replace manually |

A hard navigation or reload discards the in-memory database. The next load
continues from the working copy, reconnecting a remembered handle on Chromium
desktop where available. Elsewhere saving downloads a replacement copy that the
user replaces manually. That is expected.

Two tabs coordinate through Web Locks and a BroadcastChannel: one writer, other
tabs read-only, with an explicit take-over. Do not edit the same file in two
browsers.

## 4. AI and USDA keys

Keys are entered in Settings and stored in this browser's `localStorage`:

| Key | Purpose |
|---|---|
| `nutriplan.aiSecrets` | provider keys keyed by `provider@host` |
| `nutriplan.usdaKey` | FoodData Central key |
| `nutriplan.usdaReceipts` | bound USDA receipt tokens |

They are not written to the SQLite file. Sharing a file does not share keys.
Clearing site data loses them; re-enter them from Settings.

Live requests go directly from the browser to the provider. The static host is
not a proxy and cannot inspect them. Keys are readable by any script running on
the origin, so the CSP and dependency set are the protection.

## 5. Back up and restore

**Backup:** Settings → Your data → Download a copy, or the file bar's Save a
copy. Keep the resulting `.sqlite` somewhere you back up. The file is the whole
backup.

**Restore:** open the file through the gate. There is no import step, no ZIP and
no server restore.

**Before a major app upgrade:** save a copy. Migrations run in memory on open; a
newer schema is refused by older builds, so a rollback cannot silently downgrade
the file.

**Do not:** put the file in a cloud-synced folder while the app has it open, keep
two copies and switch between them, or assume the browser's storage is a backup.

## 6. Locked out

There is no password or account. If the app does not open a file:

1. Confirm the file is a SQLite database (`PRAGMA integrity_check`).
2. Confirm its `schema_migrations` version is not newer than the deployed app.
3. Try another browser or a private window to rule out an extension.
4. Check the browser console for a WASM/CSP error; see
   [`../DEPLOYMENT.md`](../DEPLOYMENT.md).

A lost or corrupted file cannot be recovered from the host: the host never had
it.

## 7. Incident: suspected key leak

1. Revoke the key at the provider first.
2. Clear the site's `localStorage` (or use Settings to replace the key).
3. Check the repository and CI logs for committed `.env` files or dumps.
4. If the file itself leaked, treat the diary as disclosed; rotate provider keys
   and review the file's location and sharing.

There is no server session or token to invalidate.

## 8. Dependency and framework updates

```bash
npm audit
npm update
npm test
npm run typecheck
npm run build
npx playwright test --project=chromium --project=webkit
```

Keep `next`, `react`, `sql.js` and the service worker in step. If you change the
app shell or file lifecycle, bump `VERSION` in `public/sw.js`. If you replace
`sql-wasm.wasm`, change the cache key or purge it.

Next.js has version-specific conventions; read the docs bundled in
`node_modules/next/dist/docs/` before changing routing, metadata or the build.

## 9. Before every commit

```bash
npm test
npm run typecheck
npm run build
npm run test:e2e
```

Also check that no `.sqlite`, `.env*`, key, token or `data/` file is staged.
