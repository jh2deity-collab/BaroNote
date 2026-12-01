// BaroNote service worker: makes the phone app installable and lets its shell open offline.
// Works at the site root (local app) and under a sub-path (GitHub Pages): every path is relative to the scope.
// Network-first: fresh content whenever online; the cache is only used when the network fails.
const CACHE = "baronote-shell-v3";
const BASE = self.registration.scope; // e.g. "https://host/" or "https://user.github.io/BaroNote/"

self.addEventListener("install", (event) => {
  const shell = ["mobile/", "brand.svg", "icons/icon-192.png", "icons/icon-512.png", "manifest.webmanifest"].map((p) => BASE + p);
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(shell)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only same-origin app files are cached. API traffic (recordings, sync) is never cached and
  // cross-origin backends (GitHub Pages phone app -> your server) pass straight through.
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit ?? caches.match(BASE + "mobile/")))
  );
});
