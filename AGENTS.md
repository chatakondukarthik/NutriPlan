<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Branches, review and merges

Every change to this public repository is reviewed like a change to a public
repository.

- Never commit directly to `main` and never push to `main`. Create a feature
  branch first.
- Every change reaches `main` through a pull request, including one-line fixes,
  documentation and dependency bumps.
- An agent must not merge a pull request, enable auto-merge, delete the branch
  after merge, push a tag, or publish a release. The owner reviews and merges.
  Stop after opening the PR and report its URL and check results.
- Do not force-push, rewrite shared history, or bypass branch protection.
- If the owner explicitly asks for a merge in the current conversation, that
  instruction is the approval; it does not carry over to later changes.

The version and release-note process is in
[`docs/reference/RELEASES.md`](docs/reference/RELEASES.md). The full
contributor checklist is in `CONTRIBUTING.md`.

## Repository hygiene

This is a public, MIT-licensed repository. The published tree contains source,
tests, durable docs, licenses and deployment config only.

- Personal notes, session context, local databases, keys, screenshots and
  machine-specific configuration belong in `local/`, which is gitignored.
  Never force-add an ignored path.
- Agent tool state (`.agents/`, `.claude/`, `.codex/`, `.cursor/`, `.gemini/`,
  `.opencode/`, `.aider*`, `.continue/`, `.windsurf/`), `skills-lock.json`,
  `spike/`, `graphify-out/` and `.impeccable/` are local tooling or generated
  artefacts. They are intentionally untracked.
- Do not write real API keys, personal data or absolute home paths into source,
  tests, fixtures, docs or commit messages. Test fixtures use fake values.
- If a private file is already tracked, move it to `local/` and run
  `git rm --cached <path>`; do not delete the only copy.

## Session context

- Session notes, handoffs, transcripts, prompts and scratchpads belong under
  `local/sessions/` (or another `local/` subdirectory). `local/` is gitignored;
  never force-add it.
- Use `local/sessions/YYYY-MM-DD-topic.md`. At the end, promote only durable
  decisions, specs or research into `docs/` and link them from
  `docs/00-INDEX.md`. The full policy and template are in
  `docs/reference/AI-SESSIONS.md`.
- Before every commit run `npm run check:public` (or install the hook with
  `git config core.hooksPath .githooks`). It rejects tracked local paths,
  secrets, machine-local emails, absolute home paths, database files and
  oversized artefacts.

## Graphify

Use the local code graph before and after code changes:

- Before changing a module, run `graphify query "<question>"` or
  `graphify affected "<path>"` to find callers and knock-on effects.
- After a meaningful change, run `graphify update .` (add `--force` after
  deleting code) and use the refreshed graph for the handoff.
- `graphify-out/` is generated and gitignored. Never commit it.
- If Graphify is unavailable, say so and fall back to `rg`/`git grep`; do not
  silently skip the impact check.

## Verification

Before committing, run:

```bash
git status --short
git diff --check
npm run check:public
npm run typecheck
npm test
npm run build
npm run test:e2e   # build first
npm audit
```

See `CONTRIBUTING.md` for the full public-repository checklist.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
