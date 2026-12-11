/**
 * Provider API keys, stored only in this browser.
 *
 * There is no server to hold a key file any more. Keys live in
 * `localStorage`, are sent straight to the provider from the browser, and are
 * never written into the `.sqlite` database (so exporting the database does
 * not disclose them). This is still a secret on a shared machine, which the
 * Settings copy says plainly.
 *
 * ## Why a key is bound to a host
 *
 * The AI layer posts a key to a user-supplied `baseUrl`. Without a binding,
 * changing the base URL to an attacker's host and pressing "test connection"
 * sends the key there. The store therefore records the host each key was
 * entered for; a custom base URL only receives a key whose recorded host
 * matches. Changing the host means re-entering the key, which is the
 * confirmation step that turns silent exfiltration into a visible action.
 *
 * A provider can appear in more than one role (primary, fallback, image), each
 * with a different `baseUrl`. Bound keys are stored per `provider@host`, not
 * per provider, so saving the image endpoint does not overwrite the primary
 * key or drop its binding.
 */

interface SecretsFile {
  keys: Record<string, string>;
  /** Legacy (pre-multi-host) binding map. Read only; never written now. */
  hosts: Record<string, string>;
}

const SECRETS_KEY = "nutriplan.aiSecrets";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function boundKey(provider: string, host: string): string {
  return `${provider}@${host.toLowerCase()}`;
}

function normalize(raw: unknown): SecretsFile {
  if (!raw || typeof raw !== "object") return { keys: {}, hosts: {} };
  const obj = raw as Record<string, unknown>;

  if (obj.keys && typeof obj.keys === "object") {
    const keys: Record<string, string> = {};
    const hosts: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.keys as Record<string, unknown>)) {
      if (typeof v === "string") keys[k] = v;
    }
    if (obj.hosts && typeof obj.hosts === "object") {
      for (const [k, v] of Object.entries(obj.hosts as Record<string, unknown>)) {
        if (typeof v === "string") hosts[k] = v.toLowerCase();
      }
    }
    return { keys, hosts };
  }

  // Legacy flat shape: `{ "openai": "sk-…" }`.
  const keys: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") keys[k] = v;
  }
  return { keys, hosts: {} };
}

function readSecretsFile(): SecretsFile {
  try {
    const raw = storage()?.getItem(SECRETS_KEY);
    return raw ? normalize(JSON.parse(raw)) : { keys: {}, hosts: {} };
  } catch {
    return { keys: {}, hosts: {} };
  }
}

function writeSecretsFile(secrets: SecretsFile): void {
  storage()?.setItem(SECRETS_KEY, JSON.stringify(secrets));
}

/** Keys only, for callers that do not need the host binding. */
export function readSecrets(): Record<string, string> {
  return readSecretsFile().keys;
}

/**
 * The host a stored key was entered for, or null when unbound.
 *
 * With several bindings this returns the first one; the UI only needs to
 * know whether *a* host is recorded.
 */
export function boundHostFor(provider: string): string | null {
  const secrets = readSecretsFile();
  if (secrets.hosts[provider]) return secrets.hosts[provider];
  const prefix = `${provider}@`;
  const found = Object.keys(secrets.keys).find((key) => key.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

function resolveKey(provider: string): string | null {
  const secrets = readSecretsFile();
  const fileValue = secrets.keys[provider];
  // A flat key paired with a legacy `hosts[provider]` binding was entered for
  // that host, not for the provider's fixed endpoint. Releasing it to the
  // fixed endpoint would send a key to a host the user never entered it for,
  // so it is treated as bound and refused here (`getKeyForHost` still finds
  // it for the matching host).
  if (fileValue && !secrets.hosts[provider]) return fileValue;
  return null;
}

/** A key for a fixed, provider-owned endpoint (no host binding needed). */
export function getKey(provider: string): string | null {
  return resolveKey(provider);
}

/**
 * The stored key entered for this exact host, including the committed legacy
 * shape (`keys[provider]` + `hosts[provider]`). Null when unbound.
 */
function fileKeyForHost(secrets: SecretsFile, provider: string, host: string): string | null {
  const normalized = host.toLowerCase();
  const composite = secrets.keys[boundKey(provider, normalized)];
  if (composite) return composite;
  if (secrets.hosts[provider] === normalized) return secrets.keys[provider] ?? null;
  return null;
}

/**
 * A key for a caller-supplied base URL.
 *
 * A key is returned only when it was entered for this exact host. An unbound
 * key is refused rather than guessed: the safe failure is "re-enter your key",
 * not "send it anyway".
 */
export function getKeyForHost(provider: string, host: string): string | null {
  return fileKeyForHost(readSecretsFile(), provider, host.toLowerCase());
}

export function setKey(provider: string, key: string | null, host?: string | null): void {
  const secrets = readSecretsFile();
  const normalizedHost = host?.trim().toLowerCase();

  if (key == null || key.trim() === "") {
    // Removing a key removes every binding for that provider.
    delete secrets.keys[provider];
    delete secrets.hosts[provider];
    for (const stored of Object.keys(secrets.keys)) {
      if (stored.startsWith(`${provider}@`)) delete secrets.keys[stored];
    }
  } else if (normalizedHost) {
    // Bind to this host without touching a fixed-endpoint key or another
    // role's binding for the same provider.
    secrets.keys[boundKey(provider, normalizedHost)] = key.trim();
    if (secrets.hosts[provider] === normalizedHost) {
      delete secrets.keys[provider];
      delete secrets.hosts[provider];
    }
  } else {
    secrets.keys[provider] = key.trim();
    delete secrets.hosts[provider];
  }

  writeSecretsFile(secrets);
}

export function hasKey(provider: string): boolean {
  try {
    const secrets = readSecretsFile();
    if (secrets.keys[provider]) return true;
    const prefix = `${provider}@`;
    return Object.keys(secrets.keys).some((stored) => stored.startsWith(prefix));
  } catch {
    return false;
  }
}
