## What changed

<!-- One or two sentences. Link the issue or decision record if one exists. -->

## Verification

- [ ] `git diff --check`
- [ ] `npm run check:public`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] `npm run test:e2e` (UI or file-lifecycle changes)
- [ ] `npm audit`

## Public-repository hygiene

- [ ] No personal notes, AI session context, databases, keys or `.env` files
- [ ] Session context, if any, lives in `local/` and is not staged
- [ ] No generated artefacts (`out/`, `.next/`, `graphify-out/`, Playwright)
- [ ] No real home paths or personal data in tests, fixtures or docs
- [ ] `graphify update .` run locally; graph is not committed
- [ ] Reference docs updated in the same change

## Security notes

<!-- CSP, storage, key handling, new origins, or "none". -->
