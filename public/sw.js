/*
 * NutriPlan — tiny production service worker.
 *
 * Goals: installability + graceful offline. Not a stale-cache trap.
 *   - navigations: network-first, falling back to the cached page, then /offline/
 *   - static build assets (/_next/static), icons, manifest: cache-first (they are hashed)
 * Registration happens from the client shell (see ServiceWorkerRegistrar).
 *
 * The fallback is a directory, not /offline.html: Cloudflare Pages answers
 * `.html` paths with a 308 redirect, and a cached redirected response cannot
 * back an offline navigation (the navigation fails with net::ERR_FAILED).
 */
const VERSION = "nutriplan-v5";
const SHELL = ["/offline/", "/icon.svg", "/favicon-32x32.png", "/manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clientsClaim()),
  );
});

/** A response that is safe and useful to replay offline: a successful HTML page. */
function cacheableDocument(response) {
  if (!response.ok) return false;
  if (response.headers.get("content-disposition")) return false;
  return (response.headers.get("content-type") || "").startsWith("text/html");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          // Only real pages are worth caching. A 403 from the gate, a 5xx or
          // a not-found body must never become the offline copy of a page.
          if (cacheableDocument(response)) {
            const copy = response.clone();
            try {
              const cache = await caches.open(VERSION);
              await cache.put(request, copy);
            } catch {
              // Quota or storage disabled: serving the page still wins.
            }
          }
          return response;
        } catch {
          const cached = await caches.match(request);
          return cached || (await caches.match("/offline/"));
        }
      })(),
    );
    return;
  }

  if (/^\/(_next\/static|icon|favicon|pwa-|apple-touch-icon|manifest\.json|offline\/)/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          }),
      ),
    );
  }
});
