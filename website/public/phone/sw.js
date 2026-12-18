// Only the phone page and its immutable build assets. Never cache a pairing request.
const cacheName = "minividcut-phone-v1";
const home = new URL("./", self.registration.scope);
const assets = new URL("../_next/static/", home);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add(home.href)));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== home.origin || url.search) return;
  const page = request.mode === "navigate" && url.pathname === home.pathname;
  if (!page && !url.pathname.startsWith(assets.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = page ? home.href : request;
    const stored = await cache.match(key);
    if (!page && stored) return stored;
    try {
      const response = await fetch(request);
      if (response.ok && !response.redirected) await cache.put(key, response.clone()).catch(() => {});
      return response;
    } catch (error) {
      if (stored) return stored;
      throw error;
    }
  })());
});
