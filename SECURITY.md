# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security finding.

- Use GitHub's private reporting: **Security → Report a vulnerability** on
  this repository (GitHub Security Advisories), or
- Open a *draft* security advisory at
  `https://github.com/chatakondukarthik/NutriPlan/security/advisories/new`.

Include what you did, what you expected, the affected route or file, and a
reproduction. You should get an acknowledgement within a few days. If a fix
is needed, it lands here before any disclosure.

## Supported versions

This is a local-first application, not a hosted service. The latest published
stable GitHub release is the supported line; while no stable release exists,
`main` is the supported line. Pre-releases are unsupported test builds. Fix
your checkout by using the latest stable release or pulling `main`.

## Scope

**In scope:** anything in this repository — the static Next.js app, the
file-open/save lifecycle, the SHA-256 conflict check, the SQLite WASM build,
the service worker, AI/USDA key handling, imported font validation and the
browser-local font library, and the build/deploy configuration.

**Out of scope:**

- **The host you deploy to.** It serves static files only. A finding that
  amounts to "the static host can serve different JavaScript" is a supply-chain
  or host-compromise issue, not a missing login.
- **The user's own file and device.** A person who can read the `.sqlite` file
  can read the diary. A process or extension running as that user can read
  `localStorage` keys and the browser's IndexedDB stores, including the imported
  font library. That is the modelled trust boundary; use disk encryption and a
  browser profile you trust — see
  [`docs/security/RESIDUAL-RISKS.md`](docs/security/RESIDUAL-RISKS.md).
- **External providers you configure.** When you run a live USDA or AI request,
  your browser sends it directly to that provider with your key. Their handling
  is outside this app.
- **Dependency advisories** already published against packages in
  `package-lock.json`, unless they are reachable in this code.
- **Social engineering, physical access, and lost/stolen devices** — disk
  encryption (FileVault/LUKS/BitLocker) is the mitigation, recorded as R1.

## Threat model and tracking

The full asset inventory, trust boundaries and controls live in
[`docs/security/THREAT-MODEL.md`](docs/security/THREAT-MODEL.md). Known
accepted risks with expiry dates are in
[`docs/security/RESIDUAL-RISKS.md`](docs/security/RESIDUAL-RISKS.md), the
control tracker in [`docs/security/TRACKER.md`](docs/security/TRACKER.md),
and the ASVS mapping in
[`docs/security/ASVS-MAPPING.md`](docs/security/ASVS-MAPPING.md). Incident
steps are in [`docs/security/RUNBOOK.md`](docs/security/RUNBOOK.md).

Start there before reporting — your finding may already be recorded as an
accepted risk with a stated reason and revisit date.

## Repository hygiene

The public history contains two SQLite sidecar files
(`data/nutriplan.sqlite-wal` and `-shm`) from the first two commits. They were
removed from the working tree in `625729f` and are now git-ignored. Their
contents were inspected before publication: schema DDL for the `entries`
table only — no rows, no keys, no tokens. They are left in history rather
than rewriting published commits, because the information they carry is
already public in `src/lib/db/`. No other env, key, or database file has ever
been committed; the historical `.env.example` is a placeholder with no values.

Early commits carry local-only author addresses. They are historical metadata,
not credentials. New commits use the maintainer's GitHub identity.

Personal working notes, session context, local databases, keys and agent
tooling are kept out of the public tree; see
[`CONTRIBUTING.md`](CONTRIBUTING.md). If you find private material in the
repository, report it privately rather than opening a public issue.

## Automated checks

The baseline is:

- GitHub secret scanning, with push protection enabled;
- Dependabot alerts and security updates for npm and GitHub Actions;
- CodeQL static analysis for JavaScript/TypeScript (`.github/workflows/codeql.yml`);
- CI for type checking, Vitest, the static export and Playwright
  (`.github/workflows/ci.yml`);
- a local verification checklist in [`CONTRIBUTING.md`](CONTRIBUTING.md).

The owner-only repository settings — private vulnerability reporting, branch
protection, Actions permissions and code-scanning registration — are listed in
[`docs/security/GITHUB-SETTINGS.md`](docs/security/GITHUB-SETTINGS.md).

## Design commitments worth knowing

- **Local-first and private.** No telemetry, no analytics, no accounts and no
  server-side user data. The static host serves app files. The only outbound
  calls are the AI and USDA requests you explicitly run.
- **No secrets in this repository.** AI and USDA keys are entered in Settings
  and stored in this browser's `localStorage`; they are never written to the
  SQLite file. Provider keys are bound to the host they were entered for, so
  changing a base URL cannot silently send them elsewhere — see the header of
  [`src/lib/ai/secrets.ts`](src/lib/ai/secrets.ts).
- **Errors are user-facing, not debug dumps.** Messages name the missing key or
  the next step without printing provider bodies or secrets
  (`src/lib/security/errors.ts`).
- **Custom fonts stay local and are treated as untrusted files.** Appearance
  stores role choices in `localStorage` and imported font bytes in the separate
  IndexedDB `nutriplan-fonts` database, never in the SQLite file or its backups.
  Imports are limited to `.woff2`, `.woff`, `.ttf` and `.otf`, checked by
  extension, size, magic bytes and real `FontFace` loading, and capped at 25 MB
  per file / 100 MB per library; SVG, EOT and TTC files are refused. CSS family
  names are generated internally rather than taken from the uploaded file name.
  No remote font host is fetched at runtime and `font-src` stays `'self' data:`
  — see [`docs/reference/FONTS.md`](docs/reference/FONTS.md).
- **Saves refuse silent overwrites.** Each save compares the SHA-256 read at
  open with the file on disk, and two tabs coordinate through Web Locks and a
  BroadcastChannel. A newer schema is refused before any write.
- **The service worker only caches.** It serves a static shell and hashed
  assets; it never injects code, caches provider responses or caches a user's
  `.sqlite` file — see [`public/sw.js`](public/sw.js).
