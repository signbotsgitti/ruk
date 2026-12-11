// Service Worker: Die App-Hülle bleibt offline verfügbar. Anfragen an die Datenbank werden nie zwischengespeichert.
const VERSION = "ruk-v1.2.0";
const BASE = self.registration.scope; // z. B. https://user.github.io/ruk/
const SHELL = ["", "index.html", "app.js", "ansichten.js", "styles.css", "config.js", "lib/schluessel.js", "lib/hybrid.js",
  "lib/rechnung.js", "lib/daten.js", "manifest.webmanifest", "fonts/instrument-sans-latin-400-normal.woff2",
  "fonts/instrument-sans-latin-500-normal.woff2", "fonts/instrument-sans-latin-600-normal.woff2",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"].map((p) => new URL(p, BASE).href);

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("ruk-") && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || !url.href.startsWith(BASE)) return; // Datenbank und Fremdes: unverändert durchlassen
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then((res) => { // immer beim Server nachfragen: Updates kommen sofort an
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match(new URL("index.html", BASE).href)))
  );
});
