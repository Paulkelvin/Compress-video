/**
 * Offline support.
 *
 * Everything already runs client-side, so once the app shell and the ffmpeg
 * core are cached there is nothing left that needs the network. That matters
 * here more than for most apps: needing to shrink a video and having a poor
 * connection are strongly correlated.
 *
 * Bump CACHE_VERSION whenever the cached assets change; the old cache is
 * dropped on activate.
 */

const CACHE_VERSION = "shrink-a-video-v3";

/** The ffmpeg core is ~32MB, so it is fetched on first use rather than during
 * install — precaching it would stall the first load badly. */
const PRECACHE_URLS = ["/", "/index.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      // A failed precache must not leave the worker permanently stuck.
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheable(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  // Same-origin only. Under COEP: require-corp a cached cross-origin response
  // would be blocked anyway, and caching opaque responses wastes quota.
  if (url.origin !== self.location.origin) return false;
  return true;
}

/** Immutable, content-addressed, or huge: serve from cache when we have it. */
function isCacheFirst(url) {
  return (
    url.pathname.startsWith("/ffmpeg/") ||
    // The image codecs, same reasoning: immutable and worth having offline.
    url.pathname.startsWith("/codecs/") ||
    url.pathname.startsWith("/_next/static/")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (!isCacheable(request)) return;

  const url = new URL(request.url);

  if (isCacheFirst(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // Everything else: try the network so updates land, fall back to cache when
  // offline. Navigations fall back to the cached shell.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          const shell = await caches.match("/");
          if (shell) return shell;
        }
        return Response.error();
      }),
  );
});
