# Residual risks

Risks that remain in the current static, file-first design. Each is deliberate
for a personal, local-first app; accepted does not mean forgotten.

## Accepted

### R1 — A compromised device exposes the diary
**Expires:** 2027-06-01
**Why:** the SQLite file is readable by anyone who can read the user's disk,
and the in-memory database, its IndexedDB working copy, the IndexedDB font
library and `localStorage` are readable by a process or extension running as
that user. A browser app cannot protect against its own host.
**Mitigation:** use full-disk encryption and a browser profile you trust. The
file is opened explicitly. The browser working copy exists only for reload and
reopened-tab recovery, is not encrypted, and is removed by **Close** or clearing
site data.
SQL `DELETE` is not secure erase: freed pages can retain removed text until
reused.

### R2 — A file copy is not a merge
**Expires:** 2027-06-01
**Why:** two copies of the same file can both be edited. Nothing merges them.
The SHA-256 check catches a changed file only when a tab still holds the old
hash, not when the user deliberately opens a different copy.
**Mitigation:** one copy, one place, one writer. Save a copy before a large
change. The UI warns that two copies must not be switched between.

### R3 — An older app cannot read a newer schema
**Expires:** 2027-06-01
**Why:** migrations are forward-only. Running old code against new columns or
tables could silently lose data.
**Mitigation:** `CURRENT_SCHEMA_VERSION` is checked before any write. A newer file
is refused with a clear message and is left untouched. The app also refuses a
file with household rows but no migration marker instead of guessing.

### R4 — Browser-local keys are visible to origin scripts
**Expires:** 2027-06-01
**Why:** AI and USDA keys live in `localStorage` so they are not exported in the
SQLite file. Any script on the origin, including a compromised dependency, can
read them. They are not encrypted at rest.
**Mitigation:** small dependency set, strict CSP, keys bound to
`provider@host`, and keys are easy to rotate. Revoke at the provider first if
you suspect exposure.

### R5 — The static CSP allows inline scripts
**Expires:** 2027-06-01
**Why:** Next's static export embeds the RSC payload in inline `<script>` tags,
and a static host cannot mint a per-request nonce.
**Mitigation:** `'unsafe-inline'` is limited to scripts and styles;
`'wasm-unsafe-eval'` is the narrow WASM permission. Keep third-party scripts
out. Revisit if the host can inject a nonce or the export format changes.

### R6 — The user can hand-edit their own database
**Expires:** 2027-06-01
**Why:** the file is the user's. It can contain invalid rows, unknown tables, or
a forged `schema_migrations` row. There is no server-side validation.
**Mitigation:** repositories parse and validate inputs; a corrupted optional row
falls back to defaults; unknown additive tables are tolerated. A newer schema is
refused. The app does not promise integrity against a deliberate edit.

### R7 — A stale service worker can serve an old shell
**Expires:** 2027-06-01
**Why:** an installed PWA keeps a cached app shell. If the cache name is not
bumped, a deploy may not be picked up immediately.
**Mitigation:** `sw.js` is `no-store`; the cache name is versioned; the worker
caches only static app files, never a user's `.sqlite` file or provider
responses. Hard reload or clear site data if a stale shell persists.

### R8 — Sync clients race the save
**Expires:** 2027-06-01
**Why:** a cloud-synced folder can replace the file between the hash check and
the write. The app cannot lock a third-party sync client.
**Mitigation:** document that the file belongs in a local folder, and refuse a
save when the on-disk hash differs from the one read at open. Do not use a
synced folder as the working copy.

### R9 — No audit trail outside the file
**Expires:** 2027-06-01
**Why:** there is no server log. AI/USDA activity is recorded in the SQLite
file, subject to the retention setting, and disappears with the file.
**Mitigation:** the activity panel shows the local ledger. Keep a copy of the
file if the history matters. There is no remote audit source to compare against.

### R10 — Imported fonts and typography choices are browser-local
**Expires:** 2027-06-01
**Why:** imported font bytes live in the IndexedDB `nutriplan-fonts` library
and role selections in `localStorage`; neither is included in the SQLite file,
its portable backups or any sync. Clearing site data, browser eviction under
storage pressure or ending a private session removes them, and another browser
or device starts from the bundled defaults. Font files are usually licensed
rather than owned, so a copy kept in browser storage is also subject to the
user's licence terms.
**Mitigation:** the UI explains the storage location, reset-versus-delete
behaviour and the 25 MB/100 MB limits; the first import requests persistent
storage best-effort; the Font guide tells people to check each licence and keep
their own copy of a font file they import. Re-import from the original file if
site data is cleared.

## Open gaps

### G1 — No passphrase lock or file encryption
**Target:** deferred
**Why it matters:** disk encryption protects a powered-off device, not another
process under the same account or a shared browser profile.
**Plan:** encrypting a portable file would require a key-recovery design that
does not exist yet. SQLCipher is not part of the `sql.js` build. Do not add a
lock without solving lost-passphrase recovery and migration.

### G2 — No merge or sync
**Target:** never in this design
**Why:** the product decision is one file, one owner, no accounts. Adding a
merge would require change tracking, conflict UI and identity, which is a
different product.
**Plan:** none. Keep the copy/replace model honest.

### G3 — No automated cross-browser CI
**Target:** next infrastructure change
**Why:** the repository intentionally does not commit `.github/`, and the
Playwright Firefox build can fail to launch on some macOS versions because of an
OS sandbox denial.
**Mitigation:** run `npm run test:e2e` locally on Chromium and WebKit before a
release; the suite covers create, open, mutate, save, reopen, conflict and
schema refusal. Revisit if a CI provider is configured without changing the
repository policy.

## Verification cadence

| Check | When |
|---|---|
| `npm run typecheck`, `npm test` | every commit |
| `npm run build`, `npm run test:e2e` | before a release |
| `npm audit` | every dependency change |
| Schema version and migrations | whenever `src/lib/db/client.ts` changes |
| Service worker cache name | whenever the shell or file lifecycle changes |
| Residual-risk expiry | at the start of each quarter |
