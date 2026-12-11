"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js in production. The worker is network-first for documents
 * and only caches successful HTML pages plus hashed static assets and the
 * offline shell. Development never registers it, so a dev page's looser CSP
 * cannot be cached and replayed on the production origin.
 */
export function ServiceWorkerRegistrar({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    // Production only. A dev document carries a looser CSP ('unsafe-inline',
    // 'unsafe-eval'); caching it on the origin production later uses would
    // replay that policy from the offline copy. The server layout decides,
    // because client modules must not read build environment variables
    // (tests/bundle-boundary).
    if (!enabled) return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Install affordances degrade silently; the app works fully without a worker.
    });
  }, [enabled]);
  return null;
}
