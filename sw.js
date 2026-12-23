"use strict";
// Haelt die App selbst offline bereit. Hoerbuecher liegen getrennt in "buecher" und ueberleben jede neue Version.
const VERSION = "app-12b195565761";
const HUELLE = ["./", "index.html", "style.css", "lokal.js", "app.js", "berater.js", "gehirn.js", "rat.js", "player.js", "daten.json", "gehirn.json", "manifest.webmanifest", "icon-180.png", "icon-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(HUELLE.map(u => new Request(u, {cache: "reload"}))))));
// Neue Version wartet, bis eine fertig geladene Seite umschaltet. Sofort uebernehmen mischt alte Seite und neue Skripte.
self.addEventListener("message", e => { if (e.data === "umschalten") self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(alle => Promise.all(alle.filter(k => k.startsWith("app-") && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/cover/")) { // Cover aendern sich nie: einmal holen, dann auch offline zeigen
    e.respondWith(caches.open("cover").then(async c => {
      const da = await c.match(e.request);
      if (da) return da;
      const r = await fetch(e.request);
      if (r.ok) await c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (url.pathname.includes("/kapitel/")) {
    e.respondWith(caches.open("kapitel").then(async c => {
      try {
        const r = await fetch(e.request);
        if (r.ok) await c.put(e.request, r.clone());
        return r;
      } catch (fehler) { return (await c.match(e.request)) || Response.error(); }
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, {ignoreSearch: true})).then(r => r || fetch(e.request)));
});
