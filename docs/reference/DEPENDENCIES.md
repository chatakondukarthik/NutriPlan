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
