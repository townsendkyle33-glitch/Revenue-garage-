// Caches the app's own code, icons and the offline page. Pages, API replies and anything from the database always go to the network.
const CACHE = "static-v1", SHELL = ["/offline.html", "/icons/icon.svg"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith("static-") && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (e.request.mode === "navigate") { e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html"))); return; }
  if (!u.pathname.startsWith("/_next/static/") && !u.pathname.startsWith("/icons/")) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request); if (hit) return hit;
    const r = await fetch(e.request); if (r.ok) { await c.put(e.request, r.clone()); const k = await c.keys(); if (k.length > 160) await c.delete(k[2]); } return r;
  }));
});
