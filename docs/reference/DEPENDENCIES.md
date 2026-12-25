# NutriPlan — Dependency and runtime policy

**Status:** current.
**Decisions:** D-027.

The goal is not zero updates. It is that routine updates are boring, and major
updates happen when a person decides they are worth the migration cost.

---

## The three layers

| Layer | Where it lives | Rule |
|---|---|---|
| Runtime | `.node-version`, `engines.node` | Same major. CI and Cloudflare read `.node-version`. |
| Node type definitions | `@types/node` | Same major as the runtime. Moves in the same change as Node. |
| Packages | `package.json`, `package-lock.json` | `npm ci` installs the locked graph. Commit both files. |

`npm run build` runs `scripts/check-node-version.mjs` through `prebuild`. The
guard fails when:

- the running Node major differs from `.node-version`;
- `engines.node` does not allow the pinned major;
- `@types/node` describes a different major.

That keeps Cloudflare from silently building on another Node, and turns a
types-only major upgrade into a clear instruction: move the runtime, the engine
and the types together.

---

## Routine updates

Dependabot groups minor and patch updates into one PR each week. Merge it when
the required checks pass; these updates rarely need code changes. The lockfile
is what makes this safe: `npm ci` installs exactly the graph that CI tested,
not whatever a range resolves to on a later day.

## Dependabot policy check

`.github/workflows/dependabot-triage.yml` runs on same-repository Dependabot
PRs only. It checks out the trusted base commit without persisted credentials
and never executes code from the pull request head. `scripts/dependabot-triage.mjs`
reads the PR metadata, changed files and both manifest/lockfile pairs through
the GitHub API, then upserts one bot comment keyed by a hidden marker and adds
the `dependencies` / `github-actions` labels (creating them if missing).

The deterministic verdict is:

- **Routine minor/patch batch** — only `package.json` and
  `package-lock.json` changed, every direct update is minor or patch,
  `package.json` changed only inside `dependencies` / `devDependencies`, and
  the lockfile root and resolved versions agree with the manifest.
- **Manual review required** — anything else: majors, downgrades,
  prereleases or unclassifiable versions, added or removed dependencies,
  manifest metadata edits, split or mismatched manifest/lockfile changes,
  unexpected files, or a PR mixing npm and Actions updates. The comment lists
  each flag.

The check is advisory for the owner. It never approves, merges, enables
auto-merge, pushes or deletes branches. GitHub's required checks and owner
review still gate the merge. A clean verdict means the diff matches the
routine batch shape; it does not assert that CI passed.

`OPENCODE_API_KEY` (a Dependabot secret) can optionally add a short read-only
OpenCode advisory paragraph to the same comment. OpenCode runs with provider
tools denied in a fresh temporary directory, receives no GitHub token, treats
the PR body as untrusted data, and its escaped, bounded output is labelled
untrusted AI-generated text. If the secret is missing or the call fails, the
deterministic comment is still posted. The optional `OPENCODE_MODEL` repository
variable overrides the default `opencode/deepseek-v4.1-flash-free` model.

Auto-merge stays off. Repository policy keeps merge approval with the owner;
branch protection and required checks are the safety net, not a replacement for
reading flags and release notes.

## Major updates

A major version is allowed to change behaviour or drop support. Dependabot may
open one, but it is a proposal, not a chore:

1. Read the release notes and migration guide.
2. Use a dedicated branch and PR.
3. Run the full verification, including a visual pass for motion or design
   changes.
4. Merge it as its own change, outside the weekly minor/patch batch.

Closing a major PR is a valid answer. Dependabot will offer the next release
when it arrives; nothing in the repository moves until you accept it.

## Upgrading the Node major

1. Set `.node-version` to the new major.
2. Set `engines.node` to `^<major>.0.0`.
3. Set `@types/node` to `^<major>`.
4. Run `npm install` so `package-lock.json` records the new engine and types.
5. Run `npm run check:node`, then the full verification list.
6. Deploy and run the Playwright suite against the live site.

For example, moving from Node 26 to Node 28 is one PR that changes all three
pins and the lockfile together.

## Framework pins

Next.js and React are exact-pinned in `package.json` because their majors move
together. Other packages use ranges, with `package-lock.json` providing the
reproducible version. Do not widen a framework pin without testing that exact
combination.

## Why not auto-merge majors?

Branch protection already requires a pull request and passing checks. That
prevents an accidental merge, but it cannot judge whether a migration is worth
doing now. Auto-merging majors would hand that decision to the release
schedule. Minors and patches are different: the ecosystem intends them to be
compatible, so they can stay a routine batch.
