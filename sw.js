/* Service worker : garde l'application disponible hors connexion.
   Les recettes et photos sont dans IndexedDB, pas ici. */
const VERSION = "mes-recettes-v10";
const FICHIERS = ["./", "index.html", "app.js", "app.js?v=10", "style.css", "style.css?v=10", "manifest.webmanifest",
  "icone-192.png", "icone-512.png", "icone-180.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith(".json") && !url.pathname.endsWith("manifest.webmanifest")) return;
  // réseau d'abord (pour recevoir les mises à jour), cache si hors ligne
  e.respondWith(
    // "no-cache" : redemande toujours au serveur s'il y a du nouveau (évite une ancienne version gardée par le navigateur)
    fetch(e.request.url, { cache: "no-cache" }).then((rep) => {
      if (!rep.ok) throw new Error(rep.status);
      const copie = rep.clone();
      caches.open(VERSION).then((c) => c.put(e.request, copie));
      return rep;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
