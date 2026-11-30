// Coque de l'appli en cache ; données toujours relues sur le réseau si possible.
const VERSION = "jkdm-29";
const COQUE = ["./", "index.html", "style.css", "app.js", "icone.svg", "manifest.webmanifest"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(COQUE))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  // Toujours redemander au serveur s'il y a plus récent (réponse « rien de neuf » très légère),
  // pour ne pas rester sur une ancienne version gardée par le navigateur.
  const req = e.request.mode === "navigate" ? e.request : new Request(e.request, { cache: "no-cache" });
  e.respondWith(fetch(req).then((r) => {
    const copie = r.clone();
    if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, copie));
    return r;
  }).catch(() => caches.match(e.request)));
});
