// Service worker: lets the app open offline and load fast.
// App files: served from cache, refreshed in the background.
// Recipe details you've opened: network first, cached copy if offline.
// Search results are never cached here (the server caches them).
const VERSION = "gp-v3";
const SHELL = [
  "/", "/index.html", "/styles.css", "/app.js", "/manifest.webmanifest",
  "/icons/icon-192.png", "/icons/icon-512.png",
  "/fonts/young-serif-latin-400-normal.woff2", "/fonts/figtree-latin-400-normal.woff2",
  "/fonts/figtree-latin-500-normal.woff2", "/fonts/figtree-latin-600-normal.woff2", "/fonts/figtree-latin-700-normal.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/recipe/")) {
    e.respondWith(
      fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => caches.match(e.request).then((hit) => hit || new Response(JSON.stringify({ error: "You're offline and this recipe isn't saved on this device yet." }), { status: 503, headers: { "content-type": "application/json" } })))
    );
    return;
  }
  if (url.pathname.startsWith("/api/")) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => {
      const net = fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit || caches.match("/index.html"));
      return hit || net;
    })
  );
});
