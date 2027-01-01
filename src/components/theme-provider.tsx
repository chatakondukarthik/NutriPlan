"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { MotionConfig } from "motion/react";
import {
  DEFAULT_THEME,
  THEME_KEY,
  ACCENT_KEY,
  MOTION_KEY,
  SOUND_KEY,
  TRANSITION_KEY,
  type Accent,
  type ThemeMode,
  type ThemeSettings,
} from "@/lib/theme";

interface ThemeContextValue {
  settings: ThemeSettings;
  setMode: (mode: ThemeMode) => void;
  setAccent: (accent: Accent) => void;
  setMotion: (motion: boolean) => void;
  setSound: (sound: boolean) => void;
  setTransition: (transition: boolean) => void;
  reset: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredTheme(): ThemeSettings {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    const read = (key: string) => window.localStorage.getItem(key);
    return {
      mode: isMode(read(THEME_KEY)) ? (read(THEME_KEY) as ThemeMode) : DEFAULT_THEME.mode,
      accent: isAccent(read(ACCENT_KEY))
        ? (read(ACCENT_KEY) as Accent)
        : DEFAULT_THEME.accent,
      motion: read(MOTION_KEY) == null ? DEFAULT_THEME.motion : read(MOTION_KEY) !== "off",
      sound: read(SOUND_KEY) == null ? DEFAULT_THEME.sound : read(SOUND_KEY) !== "off",
      transition:
        read(TRANSITION_KEY) == null
          ? DEFAULT_THEME.transition
          : read(TRANSITION_KEY) !== "off",
    };
  } catch {
    return DEFAULT_THEME;
  }
}

function isMode(value: string | null): boolean {
  return value === "system" || value === "light" || value === "dark";
}

function isAccent(value: string | null): boolean {
  return value === "forest" || value === "ocean" || value === "plum" || value === "ember";
}

function applyToDocument(settings: ThemeSettings): void {
  const root = document.documentElement;
  root.dataset.theme = settings.mode;
  root.dataset.accent = settings.accent;
  root.dataset.motion = settings.motion ? "on" : "off";
  root.dataset.sound = settings.sound ? "on" : "off";
}

function writeStored(settings: ThemeSettings): void {
  try {
    window.localStorage.setItem(THEME_KEY, settings.mode);
    window.localStorage.setItem(ACCENT_KEY, settings.accent);
    window.localStorage.setItem(MOTION_KEY, settings.motion ? "on" : "off");
    window.localStorage.setItem(SOUND_KEY, settings.sound ? "on" : "off");
    window.localStorage.setItem(TRANSITION_KEY, settings.transition ? "on" : "off");
  } catch {
    // Private-mode storage failures only lose the preference for next time.
  }
}

/**
 * Applies appearance settings to the document and remembers them.
 *
 * A static site has no server render, so a tiny script in `<head>` applies
 * the saved attributes before first paint. This provider owns the live state:
 * a change in Settings updates the document immediately and is stored for the
 * next visit.
 */
export function ThemeProvider({
  initial,
  children,
}: {
  /** Tests and stories can pin a palette instead of reading storage. */
  initial?: ThemeSettings;
  children: ReactNode;
}) {
  const [settings, setSettings] = useState<ThemeSettings>(initial ?? DEFAULT_THEME);

  useEffect(() => {
    if (initial) return;
    const stored = readStoredTheme();
    setSettings(stored);
    applyToDocument(stored);
  }, [initial]);

  useEffect(() => {
    applyToDocument(settings);
    writeStored(settings);
  }, [settings]);

  const setMode = useCallback((mode: ThemeMode) => {
    setSettings((current) => ({ ...current, mode }));
  }, []);

  const setAccent = useCallback((accent: Accent) => {
    setSettings((current) => ({ ...current, accent }));
  }, []);

  const setMotion = useCallback((motion: boolean) => {
    setSettings((current) => ({ ...current, motion }));
  }, []);

  const setSound = useCallback((sound: boolean) => {
    setSettings((current) => ({ ...current, sound }));
  }, []);

  const setTransition = useCallback((transition: boolean) => {
    setSettings((current) => ({ ...current, transition }));
  }, []);

  const reset = useCallback(() => setSettings(DEFAULT_THEME), []);

  const value = useMemo(
    () => ({ settings, setMode, setAccent, setMotion, setSound, setTransition, reset }),
    [settings, setMode, setAccent, setMotion, setSound, setTransition, reset],
  );

  return (
    <MotionConfig reducedMotion={settings.motion ? "user" : "always"}>
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </MotionConfig>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider.");
  return value;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function useMotionEnabled(): boolean {
  const { settings } = useTheme();
  // Hydration reads the server snapshot (false) so the first client render
  // matches the static export; React then switches to the live OS preference.
  // Motion's own useReducedMotion reads matchMedia during render, which made
  // reduced-motion users hydrate a different tree and log a React error.
  const reduced = useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => false);
  return settings.motion && !reduced;
}
