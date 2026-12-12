# Releases and versioning

**Type:** Reference (updated with the code it describes)
**Last verified:** 2026-12-12

NutriPlan ships one public build from `main`, as a static export. The version
answers one question for the person using the app: *is this build newer than
the one I used last time?* It is not a database schema version and it does not
travel inside the SQLite file.

---

## One source of truth

`package.json` holds the version. Nothing else hard-codes it.

| Place | Reads from | What it shows |
|---|---|---|
| Footer | `APP_VERSION` | A quiet `v0.2.0` mark; click opens the newest note |
| Settings → About this build | `APP_VERSION`, `LATEST_RELEASE` | The running version, its date, and two ways to read the note |
| About → Release history | `RELEASES` | Every public release, newest first |
| First-open dialog | `LATEST_RELEASE` | The newest note, once per browser |

`src/lib/release.ts` re-exports the version and owns the `RELEASES` array. The
array is ordered newest first, and its first entry must match `package.json`.
`tests/release.test.ts` enforces that, so a version bump without a note fails
CI instead of shipping a silent release.

The seen marker lives in `localStorage` under `nutriplan.seenRelease`. It is a
browser preference, like the theme and the AI/USDA keys. It never enters the
SQLite file; opening the same file on another device shows the note there,
once.

---

## What a version means

Use semantic versioning as a communication tool, not as a promise about an
API that does not exist:

| Change | Bump | Example |
|---|---|---|
| A fix with no new surface | patch | `0.2.0` → `0.2.1` |
| A user-visible feature or workflow | minor | `0.1.0` → `0.2.0` |
| A break in the file contract, or a change that makes an old file unsafe | major | `0.2.0` → `1.0.0` |

While the app is pre-1.0, a schema migration may ride a minor release, but it
needs a decision record and a migration test. Never reuse a version that has
already been deployed.

---

## Adding a release

Do this in the same pull request as the code it describes:

1. Bump the version without creating a tag or commit:

   ```bash
   npm version 0.2.1 --no-git-tag-version
   ```

   This updates `package.json` and `package-lock.json` together.

2. Add the newest entry to the top of `RELEASES` in `src/lib/release.ts`:
   version, ISO date, a short title, one-sentence summary, and a few changes
   written for the person using the app. "Your keys now stay in the browser"
   is a release note; "refactor secrets module" is not.

3. Update the "Last verified" line in this document if the process changed.

4. Run the normal verification. The release tests will fail if the newest
   note and `package.json` disagree.

5. Open the pull request. **The owner merges and tags.** An agent does not
   merge the PR, push `main`, or create a release tag; see `AGENTS.md`.

A release note is not a changelog of every commit. It names the few changes a
person would notice or needs to act on. Keep the previous entries: About is
the history, and deleting one makes the deployed versions look arbitrary.

---

## What the reader experiences

- **First open of a version:** the note appears after the database is open, so
  it never covers the file gate. It has a summary, the changes, a link to the
  full history and one "Got it" button.
- **Every later open of the same version:** no note. The footer mark and
  Settings panel can reopen it on demand.
- **A newer version:** the seen marker no longer matches, so the new note
  appears once.
- **Storage unavailable:** the note may appear on each open. It is a courtesy,
  never a gate, and the app works unchanged.

---

## Checks

| Layer | File | What it pins |
|---|---|---|
| Unit | `tests/release.test.ts` | `package.json` matches the newest note; versions are distinct and descending; dates and copy are present; seen-marker fallbacks |
| Component | `tests/components/release-notes.test.tsx` | Auto-open only when unseen; "Got it" records the version; footer reopens on demand; Escape closes |
| End-to-end | `tests/e2e/local-first.spec.ts` | Real browser: note once, quiet after reload, footer mark, About history |
