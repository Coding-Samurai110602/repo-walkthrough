// web/src/sw.js — service worker for offline reading (SPEC.md "Viewer (reader)", "Offline copy").
// Served at /sw.js (scope "/", so it covers /w/<id>): web/src/viewer/vite-plugin.js serves it in
// `vite dev` and emits it into dist/ in `vite build`. Registered by the viewer in production only.
//
// It caches the app shell and the bundled modules (Firebase included, since they are bundled into
// /assets/). The walkthrough data and the code live in IndexedDB (web/src/data/), not here.
// It never touches Firestore, Auth, App Check, Remote Config, AI Logic or GitHub: only same-origin
// GETs and the two Google Fonts hosts are handled; every other request goes straight to the network.
// API: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers

// The build replaces "dev" with a hash of the bundle file names, so every deploy gets a new cache and
// activate deletes the old one (and with it every /assets/ file the new shell no longer references).
const VERSION = "rw-shell-" + "dev";
const SHELL = "/w/index.html";                       // what Hosting serves for every /w/** (firebase.json)
const FONT_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

/** Which requests this worker may answer. Everything else (Firebase, GitHub, …) is left alone. */
function handled(url) {
  if (FONT_HOSTS.has(url.hostname)) return true;
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  if (p === "/sw.js" || p.startsWith("/__/")) return false;          // Hosting's reserved auth/init URLs
  if (p.startsWith("/@") || p.startsWith("/node_modules/") || url.searchParams.has("import")) return false;   // vite dev
  return true;
}

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.add(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("rw-") && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The page lists what it loaded before this worker took control; cache those too.
self.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.type !== "precache" || !Array.isArray(d.urls)) return;
  const urls = d.urls.slice(0, 200).map(u => { try { return new URL(u, self.location.origin); } catch { return null; } })
    .filter(u => u && handled(u) && u.origin === self.location.origin && !u.pathname.startsWith("/w/"));
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(urls.map(u => c.add(u.href).catch(() => {})))));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!handled(url)) return;

  // Pages: network first; offline, any /w/<id> gets the cached viewer shell.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then(res => {
      if (res.ok && url.pathname.startsWith("/w/")) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(SHELL, copy)).catch(() => {}); }
      return res;
    }).catch(async () => {
      const c = await caches.open(VERSION);
      return (await c.match(req)) || (url.pathname.startsWith("/w/") ? await c.match(SHELL) : null) ||
        new Response("You're offline.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }));
    return;
  }

  // Hashed bundles never change: cache first. Fonts and other same-origin files: cache, refresh behind.
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req);
    if (hit && url.pathname.startsWith("/assets/")) return hit;
    const net = fetch(req).then(res => {
      if (res.ok || res.type === "opaque") c.put(req, res.clone()).catch(() => {});   // quota full: just serve it
      return res;
    });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net.catch(() => new Response("", { status: 503, statusText: "Offline" }));
  }));
});
