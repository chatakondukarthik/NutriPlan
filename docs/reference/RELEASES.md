# Releases and versioning

**Type:** Reference (updated with the code it describes)
**Last verified:** 2026-12-31

NutriPlan ships one public build from `main`, as a static export. The version
answers one question for the person using the app: *is this build newer than
the one I used last time?* It is not a database schema version and it does not
travel inside the SQLite file.

---

## One source of truth

`package.json` holds the version. Nothing else hard-codes it.

| Place | Reads from | What it shows |
|---|---|---|
| Footer | `APP_VERSION` | A quiet `v0.5.1` mark; click opens the newest note |
| Settings → About this build | `APP_VERSION`, `LATEST_RELEASE` | The running version, its date, and two ways to read the note |
| About → Release history | `RELEASES` | Every public release, newest first; newest expanded, older entries collapsed in a scrollable list with a Show 2/3/4/5/All limit and links |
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

The version is the name of a build a person can recognize. It is a
communication tool, not a score for the size of the diff and not a promise
about an API that does not exist.

Ask in this order:

1. **Would a person using the app notice the change?** If not, there is no
   release. Tests, CI, internal refactors and docs that do not change how the
   app is used keep the current version.
2. **Does it only fix something?** Patch.
3. **Does it add or change a capability, workflow, default or persisted
   field?** Minor.
4. **Does it break the file contract after 1.0?** Major.

| Change | Bump | Example |
|---|---|---|
| Invisible maintenance: tests, CI, refactors with no behaviour change, docs that do not change use | none | version stays, no note |
| A fix with no new surface: wrong copy, keyboard bug, accessibility, performance, dependency patch | patch | `0.3.0` → `0.3.1` |
| A user-visible feature, workflow, default or additive schema migration | minor | `0.3.1` → `0.4.0` |
| A deliberate break in the public file contract, after 1.0 | major | `1.4.2` → `2.0.0` |

The public contract is the file the person keeps: the SQLite schema, the
meaning of its columns and values, and the documented export, reopen and
recovery path. It is not the internal module layout.

Before 1.0, a minor release may still change that contract when the change is
necessary, but the release note must say so, the change needs a decision
record, and it needs a migration test. A patch adds no new field or workflow;
it may only fix how existing data is read or written. 1.0 is not a reward for
a large change; it is a promise to stop making contract changes routine.

### Worked examples

- **A wrong portion label or a keyboard fix tomorrow:** `0.3.1`. If a person
  sees the difference, the note says what changed. If only tests, comments or
  CI changed, there is no release at all.
- **A new household default, picker or screen:** `0.4.0`, because the person
  can do something they could not do before.
- **An additive column with a migration:** `0.4.0` before 1.0. It is still a
  minor after 1.0 as long as the new build reads every older file.
- **A renamed table or removed persisted field:** treat it as a contract
  change. Before 1.0 it needs an explicit decision, a migration and a warning
  in the note. After 1.0 it is the next major.
- **A redesigned screen with the same file and workflows:** a minor, however
  large it looks in review. Effort is not a version.

A version is reserved when its pull request merges, not when it opens. If
another release lands first, rebase the branch and choose the next number;
never reuse a version that has been deployed.

---

## When 1.0 is earned

1.0 is a stability promise about the file, not a date and not a feature
count. Do not jump to it because the diff is large or the app has been public
for a while. Move to 1.0 when all of these are true:

- The one-file loop is boring: create, open, save, reopen, export and import
  work on the supported browsers, with no known data-loss path.
- The SQLite contract is documented in `DATA-MODEL.md`, and migrations from
  every deployed 0.x schema are tested.
- A newer build reads every older file. An older build refuses a newer file
  without touching it, as the schema guard already does.
- Backup, restore and corrupt-file handling are covered by tests and a
  runbook, not just happy-path saves.
- The core workflows the app promises — diary, plan, recipes, foods and
  settings — are stable enough that removing one would be a deliberate major,
  not a routine change.
- The maintainer is ready to keep new fields additive and to rename or remove
  persisted fields only in a major release.

When those are true, ship `1.0.0` with a note that states the promise: newer
builds keep reading the file, and contract breaks now cost a major.

---

## After 1.0: when 2.0 is earned

A major is a deliberate break of the public contract, not a bundle of
features. Use it for changes such as:

- dropping support for opening files written by older 1.x builds;
- an irreversible change to the storage format;
- removing a documented workflow that people rely on;
- a migration whose rollback would lose data or require the old build to
  refuse the file.

A visual refresh, a new screen, a new food source, many small improvements or
a year of patches are still minor releases while the file opens and the
documented workflows remain. There is no "we accumulated enough changes"
major. Between majors, ship `1.x` minors and patches. The same rule applies
to later majors: `3.0` is another deliberate contract break, not a third batch
of features.

## Who chooses

The maintainer owns the number and the tag. An agent proposes the bump and the
release note in the pull request, using this policy. When a change could be a
patch or a minor, choose the smaller bump unless people would notice a new
capability. Never choose a major on the agent's own initiative: ask the owner
and record the decision.

---

## Adding a release

Do this in the same pull request as the code it describes:

1. Bump the version without creating a tag or commit:

   ```bash
   npm version 0.3.1 --no-git-tag-version
   ```

   Choose the number from the table above; the example is the patch after
   `0.3.0`. This updates `package.json` and `package-lock.json` together.

2. Add the newest entry to the top of `RELEASES` in `src/lib/release.ts`:
   version, ISO date, a short title, one-sentence `summary`, a longer
   `details` explanation (two short paragraphs) for the expanded view, a few
   `changes` written for the person using the app, and optional `links` to
   the screens the release describes (for example `/settings#data-sources`).
   "Your keys now stay in the browser" is a release note; "refactor secrets
   module" is not.

3. Update the "Last verified" line in this document if the process changed.

4. Run the normal verification. The release tests will fail if the newest
   note and `package.json` disagree.

5. Open the pull request. **The owner merges and publishes the GitHub
   release.** An agent does not merge the PR, push `main`, push a tag or
   publish a release; see `AGENTS.md`.

A release note is not a changelog of every commit. It names the few changes a
person would notice or needs to act on. Keep the previous entries: About is
the history, and deleting one makes the deployed versions look arbitrary.

---

## GitHub Releases and tags

GitHub Releases are the public archive for the same version `package.json` and
`RELEASES` already define. They do not introduce a second version number or a
separate changelog. The in-app note is written for someone using the app; the
GitHub release records that same version for someone browsing the repository,
with file/upgrade notes and verification in one place.

### Tags

| Purpose | Tag | Example | Rules |
|---|---|---|---|
| Stable release | `vMAJOR.MINOR.PATCH` | `v0.5.1` | Must equal `package.json` `version` and `LATEST_RELEASE.version` on `main`; created on the exact merged commit after CI and the production deploy succeed |
| Pre-release candidate | `vMAJOR.MINOR.PATCH-rc.N` or `-beta.N` | `v0.6.0-rc.1` | Base version matches the candidate commit's `package.json`; marked pre-release; never marked latest |

- Use only these `v`-prefixed SemVer tags. Never use `v0.0`, `v0.5`, `latest`,
  a branch name or a date as a tag.
- One tag per version. Never move, re-point, delete or reuse a published tag.
  Fix a wording mistake by editing the release notes; ship a patch for a code
  or target mistake.
- Published stable tags must point at a commit on `main` that passed CI and
  the production deploy job. Do not tag a PR head, feature branch or local
  build as a stable release.
- Pre-release tags may point at a candidate commit (usually an unmerged PR
  head); record the commit hash and preview URL in the release notes.

### Stable release or pre-release

Use the GitHub checkbox **Set as a pre-release** only for a candidate build
that is not the supported production release: a release candidate or beta
before merge/production. Leave it unchecked for a normal release.

| Field | Stable release | Pre-release |
|---|---|---|
| When | PR merged to `main`; `verify`, Playwright and `Deploy production` all succeed | Before merge/production, for feedback on a candidate commit |
| Tag | `vX.Y.Z` matching `package.json` | `vX.Y.Z-rc.N` or `vX.Y.Z-beta.N` |
| Target | The exact `main` merge commit; verify the hash | The exact candidate commit; write its hash and preview URL in the notes |
| **Set as a pre-release** | Off | On |
| **Set as latest release** | On (GitHub marks it Latest) | Off/disabled; never mark a pre-release latest |
| In-app `RELEASES` | Must already contain this `vX.Y.Z` entry | Same base `vX.Y.Z` entry may exist on the candidate branch; it does not enter `main` until the PR merges |

Do not mark an ordinary patch or minor as a pre-release just because it is
new, and do not publish a second GitHub release for the same app version.

### Title and notes

Use the version tag plus the in-app title, for example
`v0.5.1 — A steady file gate`. The body is curated, not a raw commit list:

```markdown
<One-sentence summary, copied from LATEST_RELEASE.summary.>

## What changed
- <Each user-facing change from LATEST_RELEASE.changes.>

## File and upgrade notes
- No SQLite schema or file-format changes.
  (Or: what changed in the file contract, whether a backup is needed, whether
  the migration is reversible, and what an older build does with the file.)

## Verification
- CI passed on <commit hash>: verify, Playwright (Chromium + WebKit), CodeQL,
  and production deploy.
- Optional manual check: <browser and scenario>.

**Full Changelog**: https://github.com/chatakondukarthik/NutriPlan/compare/<previous-tag>...<tag>
```

For the first tagged release there is no previous tag; omit the
**Full Changelog** line rather than linking to the whole repository.

Rules for the notes:

- Write for the person using the app, not for the reviewer. Keep the app note
  and GitHub note consistent in substance.
- Always state file/upgrade impact. If there is none, say “No SQLite schema or
  file-format changes.” Never omit a migration, backup or browser-support
  warning.
- Keep it to changes in this release; do not dump generated dependency bumps
  or internal refactor PRs into the curated notes.
- For a pre-release, start the body with `> **Pre-release — not supported.**`
  followed by what to test, known gaps, preview URL and commit hash; keep the
  pre-release checkbox on.
- Never include keys, personal data, absolute paths, credentials or private
  session notes.

### Generate release notes

**Generate release notes** is GitHub's automatic draft. It compares the
selected tag with the previous tag and builds Markdown from merged PR titles,
labels configured in [`.github/release.yml`](../../.github/release.yml),
contributors and the full commit list. With no previous tag it lists the whole
repository history from the first commit, so it is not usable as the first
release note.

Use it only as a checklist to make sure no merged PR is forgotten. It does
not know `package.json`, the in-app `LATEST_RELEASE` copy, file-contract
warnings or why a candidate is a pre-release. Replace the generated body with
the curated notes above; keep a compare link when there is a previous tag.
Never publish generated notes unedited.

### Assets and publishing check

Upload no build artifacts by default: Cloudflare Pages serves the app and
GitHub's source archives are automatic. Do not attach `out/`, database files,
keys, screenshots or local notes. If an offline bundle is ever wanted, the
owner decides and publishes checksums and license notes with it.

After publishing (owner only), verify:

- the tag points at the intended commit;
- a stable release is marked **Latest**, not **Pre-release**; a pre-release is
  marked **Pre-release**;
- title and body match the latest in-app note and state file impact;
- the production site serves the same version (`package.json`).

**The owner creates tags and publishes GitHub releases.** An agent may draft
the notes and verify them, but does not push a tag or publish a release; see
`AGENTS.md`.

---

## What the reader experiences

- **First open of a version:** the note appears after the database is open, so
  it never covers the file gate. It has a summary, the changes, a link to the
  full history and one "Got it" button.
- **Every later open of the same version:** no note. The footer mark and
  Settings panel can reopen it on demand.
- **A newer version:** the seen marker no longer matches, so the new note
  appears once.
- **About → Release history:** all public releases live in one scrollable
  ledger. The newest three show by default, with a Show control for 2, 3, 4
  or 5 releases or all of them. The newest opens expanded; older releases
  show their short summary until expanded, when the longer explanation, full
  change list, and button-like links to the relevant screens appear. Expand
  all and collapse all act on the whole ledger.
- **Storage unavailable:** the note may appear on each open. It is a courtesy,
  never a gate, and the app works unchanged.

---

## Checks

| Layer | File | What it pins |
|---|---|---|
| Unit | `tests/release.test.ts` | `package.json` matches the newest note; versions are distinct and descending; dates and copy are present; seen-marker fallbacks |
| Component | `tests/components/release-notes.test.tsx` | Auto-open only when unseen; "Got it" records the version; footer reopens on demand; Escape closes |
| Component | `tests/components/release-history.test.tsx` | Newest expanded and older releases collapsed in a scroll area; show limit and All; expanding shows details, changes and links; expand/collapse all |
| End-to-end | `tests/e2e/local-first.spec.ts` | Real browser: note once, quiet after reload, footer mark, About history |
