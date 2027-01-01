# GitHub security settings

The repository content can enforce some controls (headers, tests, CodeQL
workflow, dependency policy). The rest live in GitHub's repository settings and
cannot be committed. This is the owner-only checklist.

## Target settings

These are the states to apply to `chatakondukarthik/NutriPlan`:

| Control | State | What it does |
|---|---|---|
| Secret scanning | On | Scans pushed content for known credential patterns |
| Push protection | On | Blocks a push that contains a detected secret |
| Dependabot alerts | On | Flags vulnerable dependencies |
| Dependabot security updates | On | Opens PRs for vulnerable dependencies |
| Public license | MIT | GitHub shows the repository as MIT-licensed |
| Security policy | `SECURITY.md` | Points reporters to the private advisory form |

## Recommended owner settings

These are the settings to confirm in **Settings → Code security and analysis**
and **Settings → Branches**:

- [ ] **Private vulnerability reporting** — on. `SECURITY.md` already points to
      GitHub Security Advisories; this setting makes the private form available.
- [ ] **CodeQL / code scanning** — enable after the first
      `.github/workflows/codeql.yml` run appears under **Security → Code
      scanning**. The workflow is committed; GitHub needs one successful run to
      register the analysis.
- [ ] **Branch protection for `main`** — require a pull request before merging,
      require both CI checks (`Typecheck, tests and static build` and
      `Playwright (Chromium and WebKit)`) plus the CodeQL analysis check
      (`Analyze JavaScript/TypeScript (javascript-typescript)`), disallow force
      pushes, disallow branch deletion, require conversation resolution. If a
      second maintainer joins, add one required approval and enable admin
      enforcement.
- [ ] **Agent merge policy** — approvals are also a repository rule. An agent
      opens the pull request and stops; it does not merge, tag or publish.
      See `AGENTS.md` and `CONTRIBUTING.md`.
- [ ] **GitHub Releases and tags** — follow the tag, pre-release and curated
      note rules in
      [`../reference/RELEASES.md`](../reference/RELEASES.md). Publish stable
      releases only from a merged `main` commit after CI and the production
      deploy job succeed; do not attach build artifacts. Only the owner
      creates tags or publishes releases.
- [ ] **Cloudflare Pages production gate** — in the Pages project, turn off
      **Enable automatic production branch deployments** under **Settings →
      Build → Branch control**, keep preview deployments on, create a **Deploy
      hook** for `main`, and store its URL as the Actions repository secret
      `CLOUDFLARE_DEPLOY_HOOK_URL`. The `deploy` job invokes it only after both
      CI jobs pass on `main`.
- [ ] **Actions permissions** — **Settings → Actions → General**:
      - allow only selected actions, or GitHub-authored actions plus the ones
        named in the workflows;
      - set the default `GITHUB_TOKEN` permission to read-only;
      - disallow GitHub Actions from creating or approving pull requests.
- [ ] **Dependabot** — keep alerts and security updates on. Auto-merge is off
      by default; the triage check only comments and labels. For low-risk
      patch-only auto-merge, enable **Settings → General → Pull requests →
      Allow auto-merge** and set the repository variable
      `DEPENDABOT_AUTO_MERGE=low`. Use `medium` only if you accept clean minor
      batches without per-PR review. With the variable unset or `off`, the
      check stays advisory and the owner merges. If GitHub declines to arm
      auto-merge because the PR is already merge-ready (no pending required
      check), the workflow logs a notice and never merges directly; the owner
      merges that PR manually.
- [ ] **Secret scanning non-provider patterns** — optional; enabling it catches
      more custom token shapes at the cost of more false positives.
- [ ] **Secret scanning validity checks** — optional; asks the provider whether
      a detected credential is live.

Do not add repository secrets for the build. The static app needs none; AI and
USDA keys are entered by each user in the browser and are never stored on the
host. The one required Actions secret is `CLOUDFLARE_DEPLOY_HOOK_URL`: a
project-scoped Cloudflare Pages deploy hook for `main`, used only after CI
passes. Treat it as a credential because anyone with the URL can trigger a
production build; rotate the hook if it leaks.

The only optional secrets are Dependabot secrets for the read-only Dependabot
advisory step; add them under **Settings → Secrets and variables → Dependabot**,
not Actions secrets. Pick the model with the repository variable
`OPENCODE_MODEL` (`provider/model`, for example
`google/gemini-flash-lite-latest`) and add that provider's key:
`OPENCODE_API_KEY` for `opencode/...`, `GEMINI_API_KEY` for `google/...`,
`OPENROUTER_API_KEY` for `openrouter/...`, or the provider key listed in
[`../reference/DEPENDENCIES.md`](../reference/DEPENDENCIES.md). The workflow
passes only the selected provider's key to the CLI; an old `OPENCODE_API_KEY`
is stripped when `google/...` is selected. With no matching key, that step
skips cleanly; the deterministic policy comment and labels still run with the
workflow's built-in token. The advisory is optional and non-gating: rate-limit
(`HTTP 429`), overload and timeout failures are retried up to three attempts
total with 15s and 45s waits; auth and invalid-model errors fail without retry.
If the CLI cannot start or the final attempt still fails, the step logs a
bounded, sanitized reason and the deterministic comment still posts. The
deterministic comment always includes the static base-checkout impact scan
(affected scripts, config/source areas and production/development scope); the
advisory adds release-note-aware Affected areas, Review focus and Verification
when a working model is configured. Free OpenCode models are tied to an
interactive account connection and may return `HTTP 429` from a runner API key;
use your own provider key for automation. Gemini rate limits apply per Google
Cloud project, not per API key. After adding a secret or changing
`OPENCODE_MODEL`, trigger a new Dependabot PR event (for example
`@dependabot rebase`) so an existing PR picks it up. Do not add any other
secrets for automation.

## Verify from the command line

```bash
gh repo view --json visibility,isPrivate,licenseInfo,securityPolicyUrl
gh api repos/chatakondukarthik/NutriPlan --jq '.security_and_analysis'
gh api repos/chatakondukarthik/NutriPlan/secret-scanning/alerts
gh api repos/chatakondukarthik/NutriPlan/dependabot/alerts
gh api repos/chatakondukarthik/NutriPlan/branches/main/protection
```

A `404` on branch protection means it is not enabled, not that the repository
is broken.

## Current merge approval

Verified on 2026-12-30: `main` requires a pull request, both CI checks, a
resolved conversation, and forbids force pushes and branch deletion. CodeQL is
not yet a required status check; add
`Analyze JavaScript/TypeScript (javascript-typescript)` to the required checks
so a failing analysis blocks merge. The required approving-review count is 0
and admin enforcement is off because the repository has one maintainer; GitHub
cannot require an owner to approve their own pull request.

That makes the human approval a process rule rather than a GitHub gate:

- An agent works on a branch, opens the pull request and stops.
- The owner reviews the diff and clicks merge, or explicitly asks for that PR
  to be merged in the current conversation.
- An agent never merges, enables auto-merge, deletes the merged branch, tags a
  release or pushes to `main`.

Owner-opt-in Dependabot auto-merge is separate from the agent rule: the owner
must enable **Allow auto-merge** in repository settings and set
`DEPENDABOT_AUTO_MERGE=low` (or `medium`). An agent does not toggle either
setting. The workflow then arms GitHub auto-merge only for allowed risk tiers;
GitHub's required checks still gate the merge, high-risk PRs stay manual, and
the workflow never approves or deletes branches.

See the rule in `AGENTS.md` and the contributor checklist in `CONTRIBUTING.md`.
If a second maintainer joins, set the required approval count to 1 and enable
"Do not allow bypassing the above settings".

## What the workflows cover

| Workflow | Checks |
|---|---|
| `.github/workflows/ci.yml` | Full dependency audit, public-tree check, typecheck, Vitest (fails on unexpected console output or process warnings), static export, and a Playwright matrix on Chromium + WebKit (two WebKit shards; flaky retries fail, per-shard failure artifacts uploaded) aggregated into the required `Playwright (Chromium and WebKit)` check; on push to `main`, after verify and the aggregated Playwright check pass, triggers the Cloudflare Pages production deploy hook |
| `.github/workflows/codeql.yml` | JavaScript/TypeScript static analysis, weekly and on changes; superseded pull-request runs are cancelled, main runs are not |
| `.github/workflows/dependabot-triage.yml` | Deterministic Dependabot risk tier, base-checkout impact scan, policy comment and labels; optional owner-opt-in auto-merge arming; optional read-only OpenCode advisory |

## If a secret is found

1. Rotate/revoke the credential at the provider first.
2. Remove it from the working tree and add the file pattern to `.gitignore`.
3. If it is in history, plan a history rewrite and force-push with the
   maintainer; removing it from the current commit is not enough.
4. Record the incident and the rotation in the private security notes, not in a
   public issue.
