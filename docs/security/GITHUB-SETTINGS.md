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
      require the CI check (`Typecheck, tests and static build`), disallow force
      pushes, disallow branch deletion.
- [ ] **Actions permissions** — **Settings → Actions → General**:
      - allow only selected actions, or GitHub-authored actions plus the ones
        named in the workflows;
      - set the default `GITHUB_TOKEN` permission to read-only;
      - disallow GitHub Actions from creating or approving pull requests.
- [ ] **Dependabot** — keep alerts and security updates on; review the weekly
      npm and Actions PRs rather than merging them blindly.
- [ ] **Secret scanning non-provider patterns** — optional; enabling it catches
      more custom token shapes at the cost of more false positives.
- [ ] **Secret scanning validity checks** — optional; asks the provider whether
      a detected credential is live.

Do not add repository secrets for the build. The static app needs none; AI and
USDA keys are entered by each user in the browser and are never stored on the
host.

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

## What the workflows cover

| Workflow | Checks |
|---|---|
| `.github/workflows/ci.yml` | Typecheck, Vitest, static export, Playwright (Chromium + WebKit) |
| `.github/workflows/codeql.yml` | JavaScript/TypeScript static analysis, weekly and on changes |

## If a secret is found

1. Rotate/revoke the credential at the provider first.
2. Remove it from the working tree and add the file pattern to `.gitignore`.
3. If it is in history, plan a history rewrite and force-push with the
   maintainer; removing it from the current commit is not enough.
4. Record the incident and the rotation in the private security notes, not in a
   public issue.
