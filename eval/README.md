# Evaluation cases (S7.3)

Model quality is judged against golden cases here, not in unit tests. Unit tests
prove the parser and resolver; this directory records the outputs a model is
expected to produce. The automated runner is **planned**, not shipped.

## Layout

- `cases/` — golden cases. Each file is JSON: `{ id, kind, input, expect }`.
- `run.ts` — planned runner. It is intended to support `--fake` for deterministic
  recorded responses and an explicit opt-in live mode.
- `score.ts` — planned comparator for the runner's markdown score table.

## Status

Neither `run.ts` nor `score.ts` exists yet, and `package.json` has no `eval`
script or TypeScript runtime dependency. Do not describe this as an active CI
gate. Deterministic parsing/resolution is covered by `tests/extraction.test.ts`
and the captured-food tests; live model quality is still a manual review.

## Running the deterministic half

```bash
npm test -- tests/extraction.test.ts
```
