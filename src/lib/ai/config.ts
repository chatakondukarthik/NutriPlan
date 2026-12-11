import type { AiConfig } from "./types";

/**
 * AI preferences are browser state, not database rows.
 *
 * The app has no server, so there is nowhere to keep a household-wide config.
 * `localStorage` is deliberately used instead of the `.sqlite` file: the
 * database is the user's health record and may be shared or archived, while a
 * model preference and an API key are device-local secrets.
 */

const CONFIG_KEY = "nutriplan.aiConfig";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readAiConfig(): AiConfig | null {
  try {
    const raw = storage()?.getItem(CONFIG_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AiConfig;
  } catch {
    return null;
  }
}

export function writeAiConfig(config: AiConfig): void {
  storage()?.setItem(CONFIG_KEY, JSON.stringify(config));
}

export function defaultAiConfig(): AiConfig {
  // `gemini-flash-latest` is Google's moving alias for the current Flash
  // model. The old pinned `gemini-2.0-flash` now returns 404, which made a
  // fresh install's first connection test fail before the user changed
  // anything. The Settings list shows exact IDs, so pinning remains easy.
  return { enabled: true, provider: "gemini", model: "gemini-flash-latest", dailyCallCap: 200 };
}
