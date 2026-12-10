/* Service worker : garde l'application disponible hors connexion.
   Les recettes et photos sont dans IndexedDB, pas ici. */
const VERSION = "mes-recettes-v13";
const FICHIERS = ["./", "index.html", "nutrition.js", "nutrition.js?v=13", "saison.js", "saison.js?v=13", "app.js", "app.js?v=13", "style.css", "style.css?v=13", "manifest.webmanifest",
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
  if (url.searchParams.has("verif")) return;   // vérification du bouton « Mettre à jour » : toujours le vrai site
  // réseau d'abord (pour recevoir les mises à jour) ; si le site ne répond pas en 3 s, la copie hors ligne
  const secours = () => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html"));
  const reseau = fetch(e.request.url, { cache: "no-cache" }).then((rep) => {   // "no-cache" : redemande s'il y a du nouveau
    if (!rep.ok) throw new Error(rep.status);
    const copie = rep.clone();
    caches.open(VERSION).then((c) => c.put(e.request, copie));
    return rep;
  });
  e.respondWith(new Promise((repondre) => {
    let fini = false;
    const fin = (r) => { if (!fini && r) { fini = true; repondre(r); } };
    const minuteur = setTimeout(() => secours().then(fin), 3000);
    reseau.then((r) => { clearTimeout(minuteur); fin(r); })
      .catch(() => { clearTimeout(minuteur); secours().then((r) => { fin(r); if (!fini) { fini = true; repondre(Response.error()); } }); });
  }));
});
