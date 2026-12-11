## What changed

<!-- One or two sentences. Link the issue or decision record if one exists. -->

## Verification

- [ ] `git diff --check`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] `npm run test:e2e` (UI or file-lifecycle changes)
- [ ] `npm audit`

## Public-repository hygiene

- [ ] No personal notes, session context, databases, keys or `.env` files
- [ ] No generated artefacts (`out/`, `.next/`, `graphify-out/`, Playwright)
- [ ] No real home paths or personal data in tests, fixtures or docs
- [ ] `graphify update .` run locally; graph is not committed
- [ ] Reference docs updated in the same change

## Security notes

<!-- CSP, storage, key handling, new origins, or "none". -->
