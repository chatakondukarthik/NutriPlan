# Contributing to NutriPlan

NutriPlan is a local-first, static meal planner. The browser owns the data;
the host serves files only. This guide covers the parts that are easy to get
wrong: keeping private material out of a public repository, using the code
graph, and running the checks before a change lands.

## Prerequisites

- Node.js 26 (pinned by `.node-version`)
- npm
- Optional: `graphify` for the local code graph
- Optional: Playwright browsers for end-to-end tests

```bash
npm ci
npm run dev        # http://127.0.0.1:3000
npm run typecheck
npm test
npm run build
npm run preview    # serve out/ with Cloudflare-style headers on :4176
npm run test:e2e   # build first; Playwright serves out/
```

Node, `engines.node` and `@types/node` are kept on the same major. If you
change any of them, run `npm run check:node`; `npm run build` runs the same
guard automatically. The policy is in
[`docs/reference/DEPENDENCIES.md`](docs/reference/DEPENDENCIES.md).

## Public tree vs local-only material

The repository is public and MIT-licensed. Everything committed is published
forever, including old commits. Treat the public tree as the product.

**Keep in the public tree**

- Application source, tests, fixtures and build configuration
- Durable docs: product, decisions, research notes, specs, reference, security
- Licenses and third-party notices
- Deployment configuration and scripts

**Keep local**

- AI session notes, prompts, transcripts, handoffs, scratchpads and personal
  review transcripts
- Personal `.sqlite` files, exports, screenshots and AI call logs
- API keys, `.env` files and any real credentials
- Machine-specific editor, agent, AI-tool and design-tool configuration
- Throwaway prototypes and generated graphs

The repository provides a `local/` directory for this. It is gitignored. Other
ignored patterns include `docs/SESSION-*.md`, `docs/session/`, `docs/personal/`,
`docs/bugs/`, `*.local.md`, `.agents/`, `skills-lock.json`, `.aider*`,
`.claude/`, `.codex/`, `.continue/`, `.cursor/`, `.gemini/`, `.opencode/`,
`.windsurf/`, `spike/`, `graphify-out/` and `.impeccable/`. See `.gitignore`
for the full list.

### If a private file is already tracked

Do not delete the only copy. Move it to `local/`, then remove it from the
index without touching the working file:

```bash
mkdir -p local
mv docs/SESSION-CONTEXT-2026-11-15.md local/
git rm --cached docs/SESSION-CONTEXT-2026-11-15.md
git status --short
```

Add the path to `.gitignore` if it is not covered. Never use `git add -f` to
override an ignore rule unless you are certain the file is safe to publish.

If a secret was committed, rotate it first. Removing it from the current tree
does not remove it from history; that needs a deliberate history rewrite and a
force-push, co-ordinated with anyone who has a clone.

### AI session context

Keep session notes, prompts, transcripts and handoffs in `local/sessions/` (or
another subdirectory of `local/`). The layout, note template and promotion
workflow are in [`docs/reference/AI-SESSIONS.md`](docs/reference/AI-SESSIONS.md).
Do not put raw session text in `docs/`; promote only the durable decision,
specification or research finding and link it from `docs/00-INDEX.md`.

The repository has a guard for exactly this:

```bash
npm run check:public          # tracked tree and commit metadata
npm run check:public:staged   # staged files and the configured identity
```

Enable the pre-commit hook once per clone:

```bash
git config core.hooksPath .githooks
```

The hook runs the staged check before every commit; CI runs the full check on
every push and pull request. It rejects tracked local paths, secret shapes,
machine-local emails, absolute home paths, private LAN examples, database files
and oversized artefacts.

## Graphify workflow

Graphify builds a local graph of the codebase. The graph is a navigation and
impact tool, not a committed artefact.

```bash
# Find the relevant area before changing it
graphify query "how does the file save lifecycle work"
graphify affected "src/lib/browser-file.ts"
graphify explain "browser-file"

# Refresh after code changes (no API cost)
graphify update .

# After a refactor that deletes code, force the rebuild
graphify update . --force

# Architectural hubs worth knowing about
graphify god-nodes --top 15
```

Rules:

- Refresh the graph after every meaningful code change, before handoff.
- Use `query` and `affected` to find callers and knock-on effects; do not rely
  only on text search.
- `graphify-out/` is generated and gitignored. Never commit it.
- If Graphify is unavailable, say so in the change description and fall back to
  `rg`/`git grep`, but do not silently skip the impact check.

## Verification before committing

Run the layered checks from cheapest to most expensive:

```bash
git status --short
git diff --check
npm run check:public
npm run typecheck
npm test
npm run build
npm run test:e2e
npm audit
```

`npm run check:public` catches local-only or secret-looking paths before they
are committed. The pre-commit hook runs the staged variant automatically.
`npm test` fails on unexpected `console.*` output and Node process warnings;
assert intentional error logs with a spy. `npm run test:e2e` needs `out/`, so
run `npm run build` first. The suite covers Chromium and WebKit, fails on flaky
retries, forbids `.only` on CI, and Firefox is opt-in with
`PLAYWRIGHT_FIREFOX=1` on machines where its bundled build launches.

For a public-repository check, also inspect the exact diff and the ignored
files:

```bash
git diff --stat
git ls-files --others --exclude-standard
git status --ignored --short | head -40
```

Do not commit generated build output (`out/`, `.next/`), Playwright artefacts,
databases, keys or logs.

## Security checks

The baseline is intentionally boring:

- No secrets in source, tests, docs, fixtures or commit messages.
- AI and USDA keys are entered in Settings and stored in this browser's
  `localStorage`; they never go into the SQLite file or the repository.
- Keep the CSP and headers in `public/_headers` in sync with any new origin,
  worker or WASM use.
- Treat model output as untrusted data.
- Report vulnerabilities privately using `SECURITY.md`, not a public issue.

The repository also uses GitHub secret scanning, push protection, Dependabot
and CodeQL. The owner-only settings checklist (branch protection, private
vulnerability reporting, Actions permissions) is in
[`docs/security/GITHUB-SETTINGS.md`](docs/security/GITHUB-SETTINGS.md).

## Commit and pull-request shape

- `main` is protected by review, not by good intentions. Work on a feature
  branch; never commit or push directly to `main`.
- Every change reaches `main` through a pull request, including documentation
  and one-line fixes. An agent opens the PR and stops there: only the owner
  merges, deletes the branch, tags a release or publishes it. If the owner
  explicitly asks for a merge in the current conversation, that is the
  approval for that PR only.
- One logical change per commit; keep the subject in the imperative mood.
- Explain *why* in the body when the change is not obvious.
- Update the reference doc in the same commit as the code it describes.
- Add or update tests for behaviour changes.
- Keep the diff free of unrelated formatting churn.

A user-visible change also bumps the version and adds a release note in the
same PR, following [`docs/reference/RELEASES.md`](docs/reference/RELEASES.md).
That document also defines GitHub release tags, titles, curated notes, and
when a release is a pre-release; only the owner pushes tags and publishes
GitHub releases.

The pull-request template repeats the hygiene and verification checklist.

## Deployment

The app is a static export. Cloudflare Pages serves `out/`; there is no Node
server, database volume or server-side user data. The build settings are in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Node is pinned to 26 with
`.node-version`; do not rely on the host's default.

Pull requests get Cloudflare preview deployments. Merging to `main` runs CI
first; the production deploy hook fires only if both CI jobs pass. The owner
configures the Cloudflare production branch control and the
`CLOUDFLARE_DEPLOY_HOOK_URL` secret as described in `docs/DEPLOYMENT.md`.

## License

By contributing, you agree that your contribution is licensed under the MIT
License in [`LICENSE`](LICENSE).
