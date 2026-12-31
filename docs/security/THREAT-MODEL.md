# Threat model — static, local-first, single user

NutriPlan is a static website. The host serves app files; one OS user owns one
SQLite file on that user's device. There is no central service, no server
session and no server-side user data. The security question is not "can another
tenant read this row?" — it is "can anything other than the owner reach the
file, the keys or the browser session?"

## Assets

| Asset | Why it matters |
|---|---|
| Food, recipe, plan and diary rows | Health and dietary history; personal by nature |
| The user-chosen `.sqlite` file | The whole database and the backup |
| The IndexedDB working copy | A browser-local copy of the open database for reload and reopened-tab recovery |
| The IndexedDB font library | Imported font files and typography preferences; not household data |
| `localStorage` keys | AI and USDA provider keys, billed to the owner; appearance and typography selections |
| The browser session / origin | Anyone with it can act as the owner and read the keys |
| The deployed static bundle | A tampered bundle can read everything the app can |

## Trust boundaries

```
┌──────────────────────────────────────────────────────────────┐
│ Device + OS user account (the real boundary)                 │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Browser profile                                        │  │
│  │  localStorage keys   IndexedDB working copy + fonts     │  │
│  │  service worker                                        │  │
│  │  ┌──────────────────────────────────────────────────┐  │  │
│  │  │ App origin (static JS)                            │  │  │
│  │  │  file picker -> sql.js in memory -> save          │  │  │
│  │  └──────────────────────────────────────────────────┘  │  │
│  │  ┌──────────────────────────────────────────────────┐  │  │
│  │  │ User-chosen SQLite file on disk                   │  │  │
│  │  └──────────────────────────────────────────────────┘  │  │
│  └────────────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Static host / CDN (serves files, never user data)      │  │
│  └────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
             │ direct HTTPS, only when the user runs AI/USDA
             ▼
      Provider (AI endpoint, FoodData Central)
```

1. **OS account and device** — the primary boundary. Another local account or a
   process under the same account can read the file and browser storage.
2. **Browser origin** — the CSP and dependency set protect the app's own
   JavaScript; any script on the origin can read `localStorage`, the in-memory
   database, its IndexedDB working copy and the browser-local font library.
3. **Static host** — must serve the files the build produced. A host compromise
   is a supply-chain compromise.
4. **External provider** — receives only the request the user explicitly makes,
   with the user's own key. It never receives the database.
5. **At-rest encryption** — delegated to OS/volume encryption. The app has no
   passphrase lock and does not encrypt the SQLite file.

## In scope

- A stolen or copied SQLite file, or a shared device/browser profile.
- A malicious or compromised dependency running on the origin.
- A compromised or hostile AI provider / OpenAI-compatible endpoint.
- Prompt injection through stored names, notes, aliases and imported text.
- A malformed database file, unknown schema, or hand-edited row.
- A save conflict with another tab, a text editor or a sync client.
- A malformed CSV or oversized input.
- A malformed, spoofed, oversized or hostile imported font file.
- A dependency advisory.
- A stale service worker serving an old bundle.

## Out of scope

- Multi-tenant authorization, roles, invites, password reset, admin panels.
- Server-side sessions, a hosted database or a user-data API.
- TLS termination and CDN hardening beyond the documented headers.
- An attacker with the unlocked OS session and the unlocked browser. That is the
  owner.
- Physical access to an unencrypted disk. Use FileVault/LUKS/BitLocker.
- A provider's own handling of requests after the browser sends them.

## Threats and controls

### T1 — Stolen file or shared device
The `.sqlite` file is the whole diary, and browser keys are readable by the OS
user. There is no in-app password.

**Controls:** the file is never uploaded; keys stay in `localStorage` and are
not exported in the file; imported fonts stay in the separate IndexedDB
`nutriplan-fonts` library and never enter the SQLite file or its backups; the
IndexedDB working copy exists only for reload and reopened-tab recovery and is
removed by **Close** or clearing site data; the UI is explicit about what
leaves the device.
**Residual:** disk encryption and a trusted browser profile are the real
controls. See `RESIDUAL-RISKS.md` R1, R4 and R10.

### T2 — XSS or a compromised dependency reads keys and data
Any script on the origin can read `localStorage`, the open database, its
IndexedDB working copy and the imported font library.

**Controls:** a small dependency set, a strict CSP, no third-party scripts, no
`dangerouslySetInnerHTML` for user or model text, and React escaping by default.
`'unsafe-inline'` is required by the static export, so review every new script
source. Imported family names are generated internally (`npfont-<id>`) and
local family names are validated, quoted and escaped before becoming CSS values.
See `RESIDUAL-RISKS.md` R5.

### T3 — AI key exfiltration through a custom `baseUrl`
The AI layer posts a stored key to a user-supplied URL. Changing the URL could
send the key to a new host.

**Controls:** keys are bound to `provider@host`; a custom endpoint with a
different host gets no key and a "re-enter" error. URL checks require HTTPS,
reject credentials, private/LAN/link-local/reserved literals, and refuse
redirects. Loopback is allowed for local model servers because the user opted
into that endpoint. See `SEC-AIL-01`…`SEC-AIL-03` and `src/lib/security/urls.ts`.

### T4 — Prompt injection from stored data
Recipe names, food names, aliases, imported product names and notes are re-fed
into later prompts. Un-delimited text reads as instruction.

**Controls:** untrusted spans go inside fixed tags with a data preamble; `&`,
`<`, `>` are escaped so a delimiter cannot be forged; the master prompt has one
home in the system turn. Model output is schema-validated and re-resolved before
storage. See `SEC-AIL-05`.

### T5 — Cost blowout
A loop or a hostile page can drain the provider quota or a USDA key.

**Controls:** daily AI cap, per-minute token buckets, response size cap,
plan/ingredient/step caps, and a local activity ledger. The cap lives in the
SQLite file, so switching files or clearing it resets the local budget; the
provider account remains the final limit. See `SEC-AIL-04`, `SEC-AIL-07`,
`SEC-AIL-08`.

### T6 — Malformed, hostile or newer database file
A hand-edited file, a truncated download, a file from a newer app, or a file
with missing tables could break the UI or lose data.

**Controls:** the schema version is checked before any write; a newer file is
refused and left untouched. Migrations are forward-only, additive and
transactional for the one rebuild. Missing optional settings fall back to
defaults. A corrupt file shows an error at the gate instead of opening an empty
database. **Residual:** a deliberate edit can still create inconsistent data.

### T7 — Save conflict or a racing sync client
Two tabs, a text editor or a cloud-synced folder can change the file between
open and save.

**Controls:** the SHA-256 read at open is compared with the file on disk; a
different hash refuses the save. Web Locks and a BroadcastChannel elect one
writer, and another tab can explicitly take over. **Residual:** the app cannot
lock a third-party sync client; keep the file in a local folder.

### T8 — Stale service worker or stale deploy
An installed app can keep an old shell after a deploy, or serve a cached bundle
with a known bug.

**Controls:** `sw.js` is served `no-store`; the cache name is versioned; only
static app files are cached, never a user's `.sqlite` file, a provider response
or a key. HTML is revalidated on deploy.

### T9 — Malformed or hostile import
A huge CSV, embedded newlines, prototype-pollution headers or a renamed image.

**Controls:** import size and row caps, a quote-aware parser, null-prototype
rows, and an image MIME allowlist with magic-byte sniffing. See `SEC-INP-03`,
`SEC-INP-04`, `SEC-EXP-02`.

### T10 — Supply chain
A vulnerable framework, a compromised npm package or a tampered WASM binary.

**Controls:** pinned dependencies in `package-lock.json`, `npm audit`,
`next@16.4.6`, `sql.js` with the bundled `sql-wasm.wasm`, no native SQLite
module, and a small runtime dependency set. See `SEC-SUP-01`, `SEC-SUP-02`.

### T11 — Static host tampering
Whoever controls the host or CDN can change the JavaScript that reads the file
and the keys.

**Controls:** deploy from a protected branch, review the built output, keep the
CSP and `_headers` in the repository, and prefer a host with deployment history
and access control. **Residual:** same-origin integrity cannot be verified by
the browser without a signed update channel.

### T12 — Malformed or hostile imported font file
A renamed non-font, a corrupt or oversized font, or a font container carrying
more than a single face could exhaust storage, break the UI, or inject CSS or
script through a crafted name or legacy format.

**Controls:** only `.woff2`, `.woff`, `.ttf` and `.otf` are accepted; SVG, EOT
and TTC files are refused. Extension, file size (25 MB per file, 100 MB per
library), magic bytes and an actual `FontFace.load()` must all pass before
saving. Imported families use a generated `npfont-<id>` CSS name rather than
the uploaded file name, and local family names are trimmed, length-capped,
rejected if they contain control characters, and CSS-escaped. Bytes live in
the separate IndexedDB library and are never parsed as application code or
written to SQLite. Quota, blocked-IndexedDB and font-load failures are visible
and fall back to the bundled face. See `SEC-INP-03` and
`docs/reference/FONTS.md`.

## Assumptions

- The OS account is not shared and the disk is encrypted.
- The browser profile belongs to the owner and extensions are trusted.
- The static host serves the reviewed build over HTTPS.
- AI/USDA keys are entered by the owner and can be revoked at the provider.
- A user who shares a `.sqlite` file understands that it contains the whole
  diary, while `localStorage` keys, appearance preferences and imported fonts
  do not travel with it.
