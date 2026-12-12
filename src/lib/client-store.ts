"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";

/**
 * A tiny change signal for a client-rendered database.
 *
 * The app used to call `revalidatePath` + `router.refresh()` after every
 * mutation. There is no server render to invalidate now: the SQLite database
 * lives in this tab. A mutation bumps this counter, pages read the database
 * again, and a cross-tab `BroadcastChannel` tells a second tab to read too.
 */

let version = 0;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function ensureChannel(): BroadcastChannel | null {
  // Cross-tab refresh is a browser concern. Node (tests, build scripts) has
  // BroadcastChannel too, and opening one there would keep the process alive.
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    channel = new BroadcastChannel("nutriplan-data");
    channel.onmessage = (event: MessageEvent) => {
      if (event.data?.type === "changed") bump(false);
    };
  }
  return channel;
}

function bump(broadcast: boolean): void {
  version += 1;
  for (const listener of listeners) listener();
  if (broadcast) ensureChannel()?.postMessage({ type: "changed" });
}

/** Call after a successful write. Safe outside React (actions, imports). */
export function notifyDataChanged(): void {
  bump(true);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureChannel();
  return () => listeners.delete(listener);
}

function getSnapshot(): number {
  return version;
}

export function useDataVersion(): number {
  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}

/**
 * Run a database read and re-run it whenever a mutation lands. The read is
 * synchronous because the SQLite adapter is.
 */
export function useDbData<T>(read: () => T, deps: readonly unknown[] = []): T {
  const dataVersion = useDataVersion();
  return useMemo(read, [dataVersion, ...deps]);
}

/** Announce a change from a component that does not import an action. */
export function useNotifyDataChanged(): () => void {
  return notifyDataChanged;
}

/** Keep the tab title honest after a change; also gives tests a mount hook. */
export function useCrossTabRefresh(callback: () => void): void {
  useEffect(() => {
    const listener = () => callback();
    listeners.add(listener);
    ensureChannel();
    return () => {
      listeners.delete(listener);
    };
  }, [callback]);
}
