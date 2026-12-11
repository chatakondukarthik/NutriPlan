# AI coding sessions — local context policy

**Status:** Active
**Applies to:** every AI-assisted session, agent, handoff and review transcript.

## The rule

Session context is working material, not documentation. It lives in `local/`,
which is gitignored. Nothing under `local/` is ever committed.

Durable knowledge is different. Decisions, specs, research findings, runbooks
and reference material belong in `docs/`, linked from
[`docs/00-INDEX.md`](../00-INDEX.md).

## Layout

```
local/
  README.md
  sessions/YYYY-MM-DD-topic.md
  bugs/YYYY-MM-DD-topic.md
  backups/
  databases/
  screenshots/
  keys/           # only if the OS keychain is not an option; never commit
```

- `sessions/` — running state, decisions, blockers, next steps and handoffs.
- `bugs/` — investigation notes and repro details that are not durable docs.
- `backups/` — repository bundles, database exports and restore material.
- `databases/` — local SQLite files and their sidecars.
- `screenshots/` — screenshots, recordings and visual evidence.
- `keys/` — credential material. Prefer the OS keychain; never commit.

The whole directory is ignored by the `/local/` rule in `.gitignore`. Never use
`git add -f` on a path under `local/`.

## Session note template

```markdown
# YYYY-MM-DD — topic

**Status:** active | paused | done
**Goal:**
**Branch/commit:**

## What changed

## Decisions

## Evidence

## Blockers

## Next
```

## Start and finish

1. Create `local/sessions/YYYY-MM-DD-topic.md` at the start of a session.
2. Keep it current. Do not paste it into `docs/`.
3. At the end, promote only durable outputs:
   - a decision → [`docs/decisions/DECISIONS.md`](../decisions/DECISIONS.md)
   - a specification → [`docs/spec/`](../spec/)
   - a research finding → [`docs/research/`](../research/)
   - a repeatable procedure → [`docs/reference/`](.) or
     [`docs/security/`](../security/)
4. Link the promoted document from [`docs/00-INDEX.md`](../00-INDEX.md).
5. Keep or delete the local note. It is never published.

Raw transcripts, prompts and tool logs are not documentation. If a transcript
contains one useful decision, rewrite that decision in the appropriate durable
document and leave the transcript local.

## What never goes public

- Session notes, prompts, transcripts, handoffs and scratchpads
- Screenshots or recordings that contain personal data
- SQLite files, sidecars, exports and local databases
- API keys, `.env` files and credentials
- Absolute home paths, machine hostnames and private LAN addresses
- Agent caches, tool state, generated graphs and throwaway spikes

The full list of ignored paths is in [`.gitignore`](../../.gitignore).

## Enforcement

```bash
npm run check:public          # tracked tree and commit metadata
npm run check:public:staged   # staged files and the configured identity
```

Enable the pre-commit hook once per clone:

```bash
git config core.hooksPath .githooks
```

The hook runs the staged check before every commit. CI runs the full check on
every push and pull request. The guards reject tracked local paths, secret
shapes, machine-local emails, absolute home paths, private LAN examples,
database files and oversized artefacts.

The guard is a backstop, not permission to be careless. Review the exact diff
and the ignored files before pushing:

```bash
git diff --stat
git status --ignored --short | head -40
```

## If private material was committed

1. Rotate or revoke any credential first.
2. Move the file to `local/` and run `git rm --cached <path>`.
3. Add the path to `.gitignore` if it is not covered.
4. If it is in history, plan a history rewrite with the maintainer. A new
   commit does not erase it from GitHub, and a force-push cannot recall clones.
