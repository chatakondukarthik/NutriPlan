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

Dependabot groups npm updates into two weekly PRs: `patch` updates in one and
`minor` updates in another. Majors are not grouped. The lockfile is what makes
this safe: `npm ci` installs exactly the graph that CI tested, not whatever a
range resolves to on a later day.

## Risk tiers

`.github/workflows/dependabot-triage.yml` evaluates every same-repository
Dependabot PR and assigns a deterministic risk tier, label and maintained
comment:

| Tier | Label | Shape | Handling |
|---|---|---|---|
| Low | `risk:low` | Clean shape with only patch updates | Auto-merge eligible when the owner opts in; otherwise ready for owner review |
| Medium | `risk:medium` | Clean shape with one or more minor updates | Owner review; required checks still gate the merge |
| High | `risk:high` | Any policy flag: major, downgrade, prerelease or unclassifiable version, added/removed dependency, manifest metadata edit, manifest range edit without a resolved version change, split or mismatched manifest/lockfile, missing resolved version, unexpected file, mixed npm + Actions PR, or GitHub Actions workflow change | Manual review; treat as a deliberate change |

"Clean shape" means only `package.json` and `package-lock.json` changed,
manifest changes are limited to `dependencies` / `devDependencies`, every
direct dependency has a resolved lockfile version and the lockfile root matches
the manifest. The check applies the matching risk label and removes a stale
risk label if a PR changes tier. Review notes (framework pin changes, security
fix wording, Node type moves) are informational and do not change the tier.

## Dependabot policy check

`.github/workflows/dependabot-triage.yml` runs on same-repository Dependabot
PRs only. It checks out the trusted base commit without persisted credentials
and never executes code from the pull request head. `scripts/dependabot-triage.mjs`
reads the PR metadata, changed files and both manifest/lockfile pairs through
the GitHub API, then upserts one bot comment keyed by a hidden marker and adds
the `dependencies` / `github-actions` labels (creating them if missing) plus one
`risk:*` label.

The triage job never approves, merges directly, pushes or deletes branches. It
only comments, labels and writes an auto-merge action output. GitHub's required
checks and owner review still gate every merge; a clean tier means the diff
matches the shape, it does not assert that CI passed.

The triage job also scans the trusted base checkout (static text reads only;
it never executes PR code) to explain what each direct update can affect. It
looks for import/config references to each package and for npm scripts that
invoke the package's binary, then groups hits by area (app source, tests,
project config, CI workflows, scripts). The comment includes an **Impact scan
(static usage at base commit)** section that calls out development-only versus
production dependency changes and names the files, scripts and areas found.
The scan is bounded in file count and file size, skips symlinks and generated
directories, and is skipped gracefully if the checkout is unavailable so the
policy comment still posts.

### Optional auto-merge

Auto-merge is off by default. The owner can opt in for low-risk updates:

1. Enable **Settings → General → Pull requests → Allow auto-merge**.
2. Optionally set the repository variable `DEPENDABOT_AUTO_MERGE` under
   **Settings → Secrets and variables → Actions → Variables**:
   - `low` (recommended): arm auto-merge only for `risk:low` patch-only PRs.
   - `medium`: also arm `risk:medium` clean minor batches. Use this only if you
     accept minor updates without per-PR review.
   - unset or `off`: advisory only; the workflow never touches auto-merge.

When the mode is `low` or `medium`, the triage job writes an `enable` or
`disable` action plus the evaluated head SHA, and a separate job with only the
required `contents: write` and `pull-requests: write` permissions enables or
disables GitHub auto-merge through the `enablePullRequestAutoMerge` /
`disablePullRequestAutoMerge` GraphQL mutations. Before enabling, it checks
that the PR head still matches the evaluated SHA and passes that SHA as
`expectedHeadOid`. That job never approves, merges directly or runs PR code,
and never deletes branches. High-risk PRs are never auto-merged. If a PR
changes to a tier above the configured threshold, auto-merge is disabled
again. With mode `off`, existing auto-merge state is left untouched.

Auto-merge still waits for branch protection. If the PR branch is behind `main`
(the required checks are strict), update the branch, for example with
`@dependabot rebase`, before expecting the merge to complete. GitHub only
accepts the enable mutation while an unsatisfied requirement (such as a pending
required check) exists. If the PR is already merge-ready, or another
non-required check is not green, GitHub answers `Pull request is in unstable
status`; the job logs a notice and exits successfully without arming or merging,
so merge that PR manually once checks pass. Any other mutation failure, such as
a missing repository setting or token permission, fails the job instead of
falling back to an unguarded merge.

The optional advisory requires a model and that model provider's key. Set the
repository variable `OPENCODE_MODEL` to an OpenCode catalog selector
(`provider/model`, optionally with `#variant`) for a provider listed below; it
defaults to `opencode/deepseek-v4.1-flash-free`. Add the matching provider's key
as a Dependabot secret under **Settings → Secrets and variables → Dependabot**:
`OPENCODE_API_KEY` for `opencode/...`, `GEMINI_API_KEY` for `google/...`,
`ANTHROPIC_API_KEY` for `anthropic/...`, `OPENAI_API_KEY` for `openai/...`,
`OPENROUTER_API_KEY` for `openrouter/...`, `XAI_API_KEY` for `xai/...`,
`DEEPSEEK_API_KEY` for `deepseek/...`, `GROQ_API_KEY` for `groq/...`,
`MISTRAL_API_KEY` for `mistral/...`, `CEREBRAS_API_KEY` for `cerebras/...`,
`TOGETHER_API_KEY` for `togetherai/...`, `DEEPINFRA_API_KEY` for
`deepinfra/...`, `FIREWORKS_API_KEY` for `fireworks-ai/...`,
`BASETEN_API_KEY` for `baseten/...`, `MINIMAX_API_KEY` for `minimax/...`,
`MOONSHOT_API_KEY` for `moonshotai/...`, `VENICE_API_KEY` for `venice/...` and
`COHERE_API_KEY` for `cohere/...`. For example,
`OPENCODE_MODEL=google/gemini-flash-lite-latest` with the `GEMINI_API_KEY`
Dependabot secret reviews with Google's Flash-Lite alias (pin a concrete
`google/gemini-*` model from the OpenCode catalog if you prefer no alias
movement), and `openrouter/<provider>/<model>` with `OPENROUTER_API_KEY`
reaches the models that gateway offers. Gemini API rate limits apply per
Google Cloud project, not per API key, so extra keys do not add quota. The
workflow passes only the selected provider's key to the CLI and strips the
others and the GitHub token before it starts; an old `OPENCODE_API_KEY` can
remain when `OPENCODE_MODEL` selects `google/...`.

The prompt also receives the deterministic repository usage evidence and the
Dependabot release notes from the PR body. The model is asked to name concrete
**Affected areas**, **Review focus** and **Verification** grounded in that
evidence, without asking follow-up questions; the deterministic impact scan
still appears in the policy comment when no model key is configured.

OpenCode runs in a fresh temporary directory with provider tools denied,
treats the PR body as untrusted data, and its escaped, bounded output is
labelled untrusted AI-generated text. Rate-limit (`HTTP 429`), overload/server
(`5xx`) and timeout failures are retried up to three attempts total, waiting
15 seconds and then 45 seconds between attempts; authentication and
invalid-model errors fail without retry. Each retry logs a bounded, sanitized
reason. If the matching key is missing, the model selector or provider is
unsupported, or the call still fails after any allowed retries, the
deterministic comment is still posted; handled failures exit 0 after logging a
bounded, sanitized reason from OpenCode's structured error event (for example
`provider.free-limit (HTTP 429)` when a free-model quota or rate limit is hit).
Free OpenCode models such as `opencode/deepseek-v4.1-flash-free` are tied to an
interactive OpenCode account connection and are quota-limited, so an API key on
a GitHub runner can get `HTTP 429` even when the same model works in a local
session; use a provider key and model you control for automation. List local
model IDs with `opencode models`. The advisory never changes the risk tier,
labels or auto-merge action.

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

Branch protection already requires a pull request, passing checks and a
resolution to every conversation. That prevents an accidental merge, but it
cannot judge whether a migration is worth doing now. Auto-merging majors would
hand that decision to the release schedule. Minor updates stay in the medium
tier for owner review; only patch-only changes are eligible for opt-in
auto-merge.
