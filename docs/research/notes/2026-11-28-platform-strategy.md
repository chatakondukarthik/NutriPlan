# Platform strategy: browser, native, or both — 2026-11-28

**Question:** Should NutriDex (the repo calls it NutriPlan) be browser-only,
native-only, or both? If both, does that mean two versions and a high
maintenance burden? If not both, which is better for this app?

**Recommendation:** **Browser-first.** Keep one Next.js web app, one Node
process, one SQLite file, and one installable PWA surface. Solve the real pain
— "the laptop has the data, the phone cannot use it" — by making the always-on
machine reachable over private HTTPS/VPN, not by rewriting the app. Add an
encrypted archive push/pull later for portability. Use a native wrapper only as
a packaging layer if OS integration later demands it; never as a second data
implementation.

**Status:** research note, not a decision record. It does not reopen D-047,
D-048, D-051, or D-054.

---

## Method

1. Verified the current app shape from local code and docs: deployment,
   request gate, standalone build, PWA assets, database client, Docker and
   compose files, decision register, and build plan.
2. Checked official platform docs for PWA installability, secure contexts,
   standalone deployment, SQLite/WAL, private networking, native wrappers, and
   store/signing costs.
3. Separated the three questions that are often conflated: **delivery**
   (browser, PWA, store package), **reachability** (where the server and data
   live), and **data architecture** (one SQLite file vs multi-user cloud DB).

All external URLs in Sources were accessed on **2026-11-28**.

### Prior discussion

This note continues an internal design discussion about three delivery
questions: a standalone web app with laptop/phone sync and no readable hosted
health data; a native EXE/DEB/Mac app versus a Supabase household account; and
production hosting. The technical claims below are cited to primary sources;
session identifiers and message links are intentionally not published.

---

## Findings

### 1. The current architecture already chose "one app, one database"

The app is a single Node process over one SQLite file. `docs/DEPLOYMENT.md`
states one instance, one writable volume, and one TLS-terminating proxy;
`src/lib/db/client.ts` opens `node:sqlite`, sets `journal_mode = WAL`, and uses
`VACUUM INTO` for snapshots. The Docker image binds `0.0.0.0`, publishes on
loopback via compose, and runs unprivileged; `src/proxy.ts` calls
`assertSafeStartupBind()` so a wide bind with the spoofable `local` gate is
refused at startup.

There is no authentication. The `local|hosts|token|off` gate is a safety net,
not a login; a public deployment needs TLS plus proxy auth, a VPN, or a token
behind TLS. That is a deployment boundary, not an app feature.

This matters for platform choice: a phone client is useful only if it can
reach that one instance. Putting SQLite on a cloud-synced folder or multiple
replicas is not a fix — SQLite's WAL documentation says all processes must be
on the same host and WAL does not work over a network filesystem [6].

### 2. "Browser-only" does not mean "a tab in Safari"

The install surface is already accepted in D-054: `public/manifest.json` has
`display: "standalone"`, 192/512 px icons, a maskable icon, and a small
network-first service worker with a cached offline shell. That meets the
documented install criteria: HTTPS (or localhost for development), a manifest
with name, icons, `start_url`, and a standalone-like display mode [1][3].
Service workers require secure contexts [2]. Once installed, a PWA appears as
a platform-specific app with an icon and can launch standalone [1].

So the browser path already gives the user an app-like phone surface. The
missing piece is not packaging; it is a route to the laptop's data.

### 3. Private HTTPS/VPN solves the actual pain with no rewrite

Tailscale documentation describes a WireGuard-based private mesh where only
devices on the tailnet communicate [7], with end-to-end encrypted network
communications [9]. Tailscale Serve routes traffic from other tailnet devices
to a local service and requires tailnet HTTPS certificates; access-control
rules apply to served services [8]. Its Personal plan is currently free
forever with unlimited user devices and up to 6 users [10].

A practical consequence: keep the app on the laptop, add the phone to the
tailnet, expose the local port through Serve, and install the PWA from the
tailnet HTTPS hostname. Use `NUTRIPLAN_GATE=hosts` with that hostname, or
`token` over TLS. Do not use `local` (Host is spoofable) or `off`. Do not use
Tailscale Funnel for routine access; Funnel is the public-internet option [8].

Limits stay honest: the laptop must be awake and reachable. If it sleeps, the
phone loses access. If no third-party account is acceptable at all, plain
WireGuard or a self-hosted reverse proxy plus VPN is the equivalent path;
Tailscale's free tier still requires a Tailscale account [10].

### 4. Native-only is the highest-cost answer

A true native-only app would mean rebuilding the TS UI and all SQLite data
access in Swift/Kotlin. The repo has hundreds of `.prepare()` call sites,
dozens of synchronous transaction sites, and a repository layer built around
server-only `node:sqlite`. Native-only buys nothing for the stated problem:
the data would still be on the laptop unless a new local store plus sync were
built.

Wrappers are a different matter. Capacitor is a cross-platform native runtime
for web apps: you build the web bundle, add iOS/Android projects, and `cap sync`
copies that bundle into them [11][12]. Tauri uses a Rust binary plus the OS
webview and message passing [13]. Neither is a second implementation. But
distribution is not free: most platforms require code signing [14], the Apple
Developer Program is USD 99 per membership year [15], and Google Play charges
a USD 25 one-time registration fee [16]. Tauri's own pages also disagree on
mobile bundler maturity, so mobile support must be rechecked before choosing
it.

### 5. "Both" is cheap only when it is one codebase

Two versions and high maintenance are **not inevitable**. They appear when
the wrapper gets its own UI, database, or sync logic. A thin wrapper around
the same web build has a much smaller tax: native project upgrades, signing,
store metadata, and platform QA. The rule is simple: no second engine, no
second schema, no second repository layer. Native-specific adapters should be
limited to shell behaviour and OS integration.

If the requirement becomes "phone works with the laptop off and has its own
writable health database", then there really are two data engines and a
conflict-resolution protocol. That is a new product decision, not a packaging
phase. It should not be smuggled in as "just a native app".

### 6. Encrypted archive sync is the right cloud-shaped feature

D-047 already defines one portable archive: checksummed manifest, NDJSON as
the interchange format, evidence images, and an optional SQLite snapshot. The
build plan's S11 non-goals are sync, collaboration, and a hosted content
database. Use that seam: encrypt an archive client-side, upload ciphertext,
download and decrypt on a trusted machine, then run the existing dry-run and
import path.

This keeps health data unreadable to the storage provider and preserves one
authoritative instance. It is a transfer/backup channel, **not** concurrent
sync: last-writer-wins on a whole archive would be data loss. Keep conflicts
explicit.

### 7. A hosted multi-user rewrite is not a platform fix

Supabase-style multi-user would require owner/household keys across the
schema, an async client, auth, RLS policies, and a hosted content database —
all contrary to the current non-goals and optional-identity decision. Supabase
docs require RLS on exposed tables [18], and paid compute is needed to avoid
free-project inactivity limits [17]. It adds recurring cost and account
surface while not solving phone reachability by itself.

---

## What this changes

| Phase | Action | Why |
|---|---|---|
| **0 — keep the invariant** | One instance, one data directory, no auth, no cloud DB. Preserve the standalone leak guard and startup bind guard. | Avoid turning a packaging question into a rewrite. |
| **1 — private access (do first)** | Tailscale (or WireGuard/VPN) on the always-on laptop and phone; HTTPS tailnet hostname; `hosts` or `token` gate; install the existing PWA on the phone. | Solves the real pain with zero app rewrite and no readable cloud copy. |
| **1b — availability** | If the laptop cannot stay awake, move the *same* single-instance deployment to a small always-on host with one local volume and disk encryption, or use wake-on-LAN. | Browser-only depends on server reachability, not browser capability. |
| **2 — portability** | Add client-side encrypted archive push/pull using the D-047 format; keep the explicit import dry-run and conflict reporting. | Off-machine recovery without a hosted DB or plaintext health data. |
| **3 — optional native shell** | If store presence, OS sharing, or better install semantics become necessary, wrap the same web build with Capacitor/Tauri. Budget for signing and store upkeep. | Native as packaging, not a second product. |
| **Do not do** | Native-only rewrite; Supabase-backed multi-user content; SQLite on a synced folder; wrapper-local writable DB without a designed sync protocol. | Each creates a second implementation or violates the single-writer/directory model. |

The decision rule for Phase 3: **if a proposed native change touches the
nutrition engine, schema, or repository layer, stop.** At that point it is no
longer "maintaining both"; it is maintaining two apps.

---

## Still open

- Can the laptop remain awake and reachable? If not, choose a home always-on
  host vs a paid VPS; the latter puts the SQLite file on someone else's disk.
- Is a third-party Tailscale account acceptable under "no accounts"? If not,
  use plain WireGuard or a self-hosted VPN/reverse proxy.
- Key custody for encrypted archives: recovery phrase, OS keychain, or a local
  key file. Without a recovery path, encrypted backups can become useless.
- Real iOS device check of Add to Home Screen prompts and standalone behaviour;
  several Apple documentation URLs were inaccessible (below).
- If Phase 3 happens: Capacitor vs Tauri, and whether current Tauri mobile
  packaging has matured enough. Re-read their docs at that time.
- Store/signing budget if distribution outside the PWA becomes a requirement.

---

## Sources

### Local primary evidence

- `docs/DEPLOYMENT.md` — deployment shape, gate modes, backups, limitations.
- `src/proxy.ts`, `src/lib/security/gate.ts` — startup bind guard, gate modes.
- `src/lib/db/client.ts` — `node:sqlite`, WAL, `VACUUM INTO`, transactions.
- `next.config.ts`, `scripts/check-standalone.mjs`, `Dockerfile`, `docker-compose.yml` — standalone output and state hygiene.
- `public/manifest.json`, `public/sw.js` — installable PWA surface.
- `docs/decisions/DECISIONS.md` (D-047, D-048, D-051, D-054) and `docs/build/PLAN.md` §S11 — settled scope.

### External primary sources (all accessed 2026-11-28)

1. MDN, *Making PWAs installable* — https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
2. MDN, *Secure contexts* — https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts
3. web.dev, *What does it take to be installable?* — https://web.dev/articles/install-criteria
4. Next.js, *output: standalone* — https://nextjs.org/docs/app/api-reference/config/next-config-js/output
5. Node.js, *SQLite* — https://nodejs.org/api/sqlite.html
6. SQLite, *Write-Ahead Logging* — https://sqlite.org/wal.html
7. Tailscale, *What is Tailscale?* — https://tailscale.com/docs/concepts/what-is-tailscale.md
8. Tailscale, *Tailscale Serve* — https://tailscale.com/docs/features/tailscale-serve.md
9. Tailscale, *Tailscale encryption* — https://tailscale.com/docs/concepts/tailscale-encryption.md
10. Tailscale, *Pricing* — https://tailscale.com/pricing
11. Capacitor, *Documentation* — https://capacitorjs.com/docs
12. Capacitor, *Installing Capacitor / Development workflow* — https://capacitorjs.com/docs/getting-started, https://capacitorjs.com/docs/basics/workflow
13. Tauri, *Tauri Architecture* — https://v2.tauri.app/concept/architecture/
14. Tauri, *Distribute* — https://v2.tauri.app/distribute/
15. Apple, *Apple Developer Program enrollment* — https://developer.apple.com/programs/enroll/
16. Google Play Help, *Set up a developer account* — https://support.google.com/googleplay/android-developer/answer/6112435
17. Supabase, *Pricing* — https://supabase.com/pricing
18. Supabase, *Row Level Security* — https://supabase.com/docs/guides/database/postgres/row-level-security

### Unverified or inaccessible; not relied on

- https://developer.chrome.com/docs/web-platform/installability
- https://developer.chrome.com/docs/web-platform/pwa
- https://developer.apple.com/documentation/safariservices/web-app-manifests
- https://developer.apple.com/documentation/safariservices/safari_web_apps/adding_a_web_app_to_the_home_screen
- https://developer.apple.com/documentation/safariservices/safari-web-apps/converting-a-web-app-into-a-safari-web-app
- https://support.apple.com/en-us/109528
- https://capacitorjs.com/docs/overview (superseded by `/docs`)
- https://www.electronjs.org/docs/latest/tutorial/application-packaging
- https://developers.cloudflare.com/r2/platform/s3-api/
- https://tailscale.com/docs/llms.txt (superseded by article `.md` pages)
- https://v2.tauri.app/develop/architecture/ (superseded by `/concept/architecture/`)
