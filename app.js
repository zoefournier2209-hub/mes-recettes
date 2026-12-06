/* Mes recettes — application personnelle (PWA hors ligne, données sur l'appareil) */
"use strict";

/* ====================================================================== outils */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").trim();
const JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const REPAS = [["midi", "Midi"], ["soir", "Soir"]];
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("cache");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("cache"), ms);
}

/* ====================================================================== stockage (IndexedDB) */
const DB = {
  db: null,
  ouvrir() {
    return new Promise((ok, ko) => {
      const rq = indexedDB.open("mes-recettes", 1);
      rq.onupgradeneeded = () => {
        const d = rq.result;
        d.createObjectStore("recettes", { keyPath: "id" });
        d.createObjectStore("photos");
        d.createObjectStore("kv");
      };
      rq.onsuccess = () => { DB.db = rq.result; ok(); };
      rq.onerror = () => ko(rq.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((ok, ko) => {
      const t = DB.db.transaction(store, mode);
      const res = fn(t.objectStore(store));
      t.oncomplete = () => ok(res && "result" in res ? res.result : res);
      t.onerror = () => ko(t.error);
      t.onabort = () => ko(t.error);
    });
  },
  get: (s, k) => DB.tx(s, "readonly", (o) => o.get(k)),
  put: (s, v, k) => DB.tx(s, "readwrite", (o) => (k === undefined ? o.put(v) : o.put(v, k))),
  tous: (s) => DB.tx(s, "readonly", (o) => o.getAll()),
  vider: (s) => DB.tx(s, "readwrite", (o) => o.clear()),
};

/* ====================================================================== état */
const S = {
  recettes: [],
  parId: new Map(),
  categories: [],
  favoris: new Set(),
  planning: {},          // { "2026-12-07": { "0-midi": {id, portions, verrou} } }
  courses: {},           // { "2026-12-07": { coches: {cle:true}, manuels: [{id, texte, rayon}] } }
  reglages: {
    portions: 2,
    placard: { items: [], bases: true, cat: "", manqueMax: 3, tous: true },
    rayonsPerso: {},     // nom normalisé -> rayon choisi à la main
    tirage: { catsMidi: [], catsSoir: [], memeCats: true, tempsMax: 0, favoris: false, avec: "", sans: "",
              jours: [0, 1, 2, 3, 4, 5, 6], repas: ["midi", "soir"], remplacer: false },
  },
  semaine: lundi(new Date()),
  filtres: { q: "", cat: "", ing: "", tempsMax: 0, favoris: false },
  modeRecettes: "toutes", // ou "placard" : recettes faisables avec ce que j'ai
  placardOuvert: new Set(), // catégories dépliées dans "choisir par catégorie"
  parRayon: new Map(),
  suggestions: [],
  choix: null,           // { semaine, cle } quand on choisit une recette pour un créneau
};

async function sauver(...cles) {
  for (const c of cles) {
    const v = c === "favoris" ? [...S.favoris] : S[c];
    await DB.put("kv", v, c);
  }
}

async function charger() {
  await DB.ouvrir();
  const [rec, cats, fav, plan, crs, reg] = await Promise.all([
    DB.tous("recettes"), DB.get("kv", "categories"), DB.get("kv", "favoris"),
    DB.get("kv", "planning"), DB.get("kv", "courses"), DB.get("kv", "reglages"),
  ]);
  S.recettes = rec.sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
  S.parId = new Map(rec.map((r) => [r.id, r]));
  S.categories = cats || [];
  S.favoris = new Set(fav || []);
  S.planning = plan || {};
  S.courses = crs || {};
  if (reg) S.reglages = { ...S.reglages, ...reg, tirage: { ...S.reglages.tirage, ...(reg.tirage || {}) },
    placard: { ...S.reglages.placard, ...(reg.placard || {}) } };
  preparerRecherche();
}

function preparerRecherche() {
  const freq = new Map();
  for (const r of S.recettes) {
    r._q = norm(r.titre + " " + r.ingredients.map((i) => i.nom).join(" "));
    r._ing = norm(r.ingredients.map((i) => i.nom).join(" | "));
    // ingrédients nécessaires (hors facultatifs), sous forme simplifiée pour la recherche "avec ce que j'ai"
    const vus = new Map();
    for (const i of r.ingredients) {
      if (i.facultatif) continue;
      const nom = nomCourses(i.quantite != null ? i.nom : (i.nom || i.texte));
      const cle = cleNom(nom);
      if (cle && !vus.has(cle)) vus.set(cle, nom);
    }
    r._besoins = [...vus].map(([cle, nom]) => ({ cle, nom }));
    for (const { cle, nom } of r._besoins) {
      const f = freq.get(cle) || { nom, n: 0 };
      f.n++; freq.set(cle, f);
    }
  }
  const tries = [...freq.values()].filter((f) => f.n > 1 && f.nom.length < 40 && !/\d/.test(f.nom))
    .sort((a, b) => b.n - a.n);
  S.suggestions = tries.slice(0, 600).map((f) => f.nom);
  // ingrédients les plus courants, rangés par rayon, pour les choisir sans taper
  S.parRayon = new Map(RAYONS.map(([r]) => [r, []]));
  const candidats = tries.filter((f) => f.n >= 3 && f.nom.length >= 3 && f.nom.length <= 28 &&
    /^[a-zà-ÿ]/i.test(f.nom) && !/[!?]|\betc\b|app[ée]tit/i.test(f.nom))
    .map((f) => {
      // "Feuilles de basilic" -> "Basilic", "Dizaine d'olives noires" -> "Olives noires"
      let nom = f.nom.replace(/^(feuilles?|bouquets?|dizaines?|douzaines?|poign[ée]es?|portions?|verres?|gouttes?|tranches?|brins?|branches?|morceaux?|pinc[ée]es?) d(e |['’]\s*)/i, "");
      nom = nom[0].toUpperCase() + nom.slice(1);
      return { ...f, nom, cle: cleNom(nom).replace(/-/g, " ") };
    })
    .filter((f) => !/http/i.test(f.nom));
  const rayonCle = new Map(candidats.map((f) => [f.cle, rayonDe(f.nom)]));
  // "Farine" couvre déjà "Farine blanche", "Farine complète"… (la recherche se fait sur le début du nom) : on garde la forme courte
  const courtes = new Set(candidats.map((f) => f.cle));
  for (const f of candidats.sort((a, b) => a.cle.length - b.cle.length)) {
    const mots = f.cle.split(" ");
    let couvert = false;
    const r = rayonDe(f.nom);
    for (let k = 1; k < mots.length && !couvert; k++) {
      const debut = mots.slice(0, k).join(" ");   // "Pois" (légumes) ne couvre pas "Pois chiches" (légumineuses)
      couvert = courtes.has(debut) && rayonCle.get(debut) === r;
    }
    if (couvert) { courtes.delete(f.cle); continue; }
    const l = S.parRayon.get(rayonDe(f.nom));
    if (l && l.length < 40 && !l.some((x) => cleNom(x).replace(/-/g, " ") === f.cle)) l.push(f.nom);
  }
  for (const l of S.parRayon.values()) l.sort((a, b) => a.localeCompare(b, "fr"));
}

/* ====================================================================== photos (chargées à l'affichage) */
const cachePhotos = new Map();
const obsPhotos = "IntersectionObserver" in window ? new IntersectionObserver((ents) => {
  for (const e of ents) if (e.isIntersecting) { obsPhotos.unobserve(e.target); afficherPhoto(e.target); }
}, { rootMargin: "300px" }) : null;

const SANS_PHOTO = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="#e7f0e4"/><circle cx="60" cy="45" r="20" fill="none" stroke="#a9c7a3" stroke-width="3"/><circle cx="60" cy="45" r="12" fill="none" stroke="#c4d9bf" stroke-width="2"/><path d="M30 28v34M27 28v10q3 4 6 0V28M90 28q-5 8 0 18v16" fill="none" stroke="#a9c7a3" stroke-width="3" stroke-linecap="round"/></svg>');
async function afficherPhoto(img) {
  const id = img.dataset.photo;
  let src = cachePhotos.get(id);
  if (src === undefined) {
    src = (await DB.get("photos", id)) || "";
    cachePhotos.set(id, src);
  }
  if (!src) {
    const r = S.parId.get(id);
    if (r && r.photo && navigator.onLine) src = r.photo; // en ligne : photo du site
  }
  img.onerror = () => { img.onerror = null; img.src = SANS_PHOTO; };
  img.src = src || SANS_PHOTO;
}

function photo(id, cls = "") {
  return `<img class="photo ${cls}" data-photo="${h(id)}" alt="" loading="lazy">`;
}

function brancherPhotos(racine) {
  for (const img of $$("img[data-photo]:not([src])", racine)) {
    if (obsPhotos) obsPhotos.observe(img); else afficherPhoto(img);
  }
}

/* ====================================================================== dates / semaines */
function lundi(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return cleDate(x);
}
function cleDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function versDate(cle) { const [a, m, j] = cle.split("-").map(Number); return new Date(a, m - 1, j); }
function decaler(cle, jours) { const d = versDate(cle); d.setDate(d.getDate() + jours); return cleDate(d); }
function jourCourt(cle, i) { const d = versDate(decaler(cle, i)); return `${d.getDate()} ${MOIS[d.getMonth()]}`; }
function titreSemaine(cle) {
  const actuelle = lundi(new Date());
  const lib = cle === actuelle ? "Cette semaine" : cle === decaler(actuelle, 7) ? "Semaine prochaine"
    : cle === decaler(actuelle, -7) ? "Semaine dernière" : "Semaine";
  return `${lib} · ${jourCourt(cle, 0)} – ${jourCourt(cle, 6)}`;
}

/* ====================================================================== quantités */
const FAMILLES = { g: ["g", 1], kg: ["g", 1000], mg: ["g", 0.001], ml: ["ml", 1], cl: ["ml", 10], dl: ["ml", 100], l: ["ml", 1000],
  "c. à s.": ["cuil", 3], "c. à c.": ["cuil", 1] };

function fmtNombre(x, entier) {
  if (x == null) return "";
  if (entier) return x >= 100 ? String(Math.round(x / 5) * 5) : String(Math.max(1, Math.round(x)));
  const frac = { 0.25: "¼", 0.5: "½", 0.75: "¾", 0.33: "⅓", 0.67: "⅔" };
  const e = Math.floor(x + 1e-9), r = Math.round((x - e) * 100) / 100;
  if (x < 20 && frac[r] !== undefined) return (e ? e + " " : "") + frac[r];
  if (x >= 100) return String(Math.round(x / 5) * 5);
  if (x >= 20) return String(Math.round(x));
  return String(Math.round(x * 10) / 10).replace(".", ",");
}

function fmtQte(q, qmax, unite) {
  if (q == null) return "";
  let txt = fmtNombre(q) + (qmax ? "–" + fmtNombre(qmax) : "");
  return unite ? `${txt} ${unite}` : txt;
}

/* Affiche une quantité additionnée dans sa famille d'unités, de façon lisible */
function fmtFamille(fam, total) {
  if (fam === "g") return total >= 1000 ? fmtNombre(total / 1000) + " kg" : fmtNombre(total, true) + " g";
  if (fam === "ml") return total >= 1000 ? fmtNombre(total / 1000) + " l" : total >= 100 ? fmtNombre(total / 10, true) + " cl" : fmtNombre(total, true) + " ml";
  if (fam === "cuil") return total >= 3 ? fmtNombre(Math.ceil(total / 3 * 4 - 0.01) / 4) + " c. à s." : fmtNombre(Math.ceil(total * 4 - 0.01) / 4) + " c. à c.";
  return "";
}

/* courses : on arrondit vers le haut ce qui se compte (½ citron, 3 gousses…) */
function arrondiCompte(x) { return x < 2 ? Math.ceil(x * 2 - 0.01) / 2 : Math.ceil(x - 0.01); }
const PLURIELS = { morceau: "morceaux", rouleau: "rouleaux", "c. à s.": "c. à s.", "c. à c.": "c. à c.", "tasse à café": "tasses à café" };
function pluriel(u, x) { return !u || x <= 1 ? u : PLURIELS[u] || u + "s"; }

function facteur(r, portions) {
  return r.portions ? portions / r.portions : 1;
}

/* ====================================================================== rayons */
const RAYONS = [
  ["Fruits et légumes", "🥕"], ["Herbes et épices", "🌿"], ["Frais (tofu, yaourts, crèmes)", "🧊"],
  ["Laits végétaux et boissons", "🥛"], ["Pâtes, riz et céréales", "🍝"], ["Légumineuses", "🫘"],
  ["Farines, sucres et pâtisserie", "🧁"], ["Fruits secs et graines", "🥜"], ["Condiments, sauces et conserves", "🥫"],
  ["Huiles", "🫒"], ["Boulangerie", "🥖"], ["Surgelés", "❄️"], ["Autres", "🛍️"], ["Placard (à vérifier)", "🧂"],
];
const REGLES_RAYONS = [
  ["Placard (à vérifier)", /^(gros |fleur de )?sel\b|^poivre\b|^eau\b|^sel,? (et )?poivre/],
  ["Surgelés", /surgel/],
  ["Huiles", /^(l')?huiles?\b/],
  ["Herbes et épices", /graines? de (moutarde|fenouil|cumin|coriandre|carvi)|noix de muscade|(ail|oignon|gingembre)\b.*\bpoudre|^(ail|oignon) seche/],
  ["Condiments, sauces et conserves", /pesto|tomates? (pelee|sechee|concassee)|concentre de tomate|lait de coco|creme de coco/],
  ["Herbes et épices", /muscade|\b(cumin|curry|curcuma|paprika|cannelle|piment|safran|cardamome|girofle|ras el hanout|garam|herbes de provence|origan|thym|romarin|sauge|laurier|basilic|persil|ciboulette|coriandre|menthe|aneth|estragon|marjolaine|sarriette|fenugrec|5 epices|cinq epices|quatre epices|zaatar|sumac|poivre|vanille|gingembre en poudre|ail en poudre|poudre d'ail|oignon seche|ail semoule|baies roses)\b/],
  ["Fruits secs et graines", /beurre de cacahuete|beurre d'arachide|puree d'(amande|arachide|oleagineux|noisette|cajou)|puree de (cajou|sesame|noisette)/],
  ["Condiments, sauces et conserves", /levure maltee|levure nutritionnelle|lait de coco|creme de coco|\bsauce\b|tamari|shoyu|vinaigre|moutarde|ketchup|capre|olive|cornichon|concentre|coulis|passata|pulpe|tomates? (pelee|sechee|concassee)|pesto|mayonnaise|harissa|miso|bouillon|\bnori\b|algue|tahin|cube|pate de curry|sriracha|confiture|bocal|en boite|conserve/],
  ["Farines, sucres et pâtisserie", /^(chocolat|cacao|sucre|pepites)/],
  ["Fruits et légumes", /^(gouttes de )?jus d['e] ?(citron|orange|lime|pamplemousse)/],
  ["Laits végétaux et boissons", /\blait\b|boisson|\bjus\b|\bvin\b|biere|\bcafe\b|\bthe\b|limonade|eau gazeuse|sirop de (menthe|grenadine)/],
  ["Farines, sucres et pâtisserie", /farine|fecule|maizena|amidon|levure|bicarbonate|sucre|cassonade|sirop|agave|erable|\bmiel\b|chocolat|cacao|agar|gelifiant|pepites|poudre d'amande|amande en poudre|noisette en poudre|chapelure|arome|colorant|praline/],
  ["Frais (tofu, yaourts, crèmes)", /tofu|tempeh|seitan|yaourt|yogourt|creme|margarine|beurre|fromage|feta|mozzarella|ricotta|parmesan|pate (feuilletee|brisee|sablee|a pizza)|skyr|kefir|steak vegetal|saucisse/],
  ["Pâtes, riz et céréales", /\bpates?\b|spaghetti|penne|trofie|orecchiette|lasagne|tagliatelle|fusilli|linguine|rigatoni|farfalle|conchiglie|paccheri|macaroni|gnocchi|\briz\b|quinoa|boulgour|semoule|couscous|polenta|flocons|avoine|sarrasin|millet|\borge\b|epeautre|vermicelle|nouille|ramen|udon|soba|freekeh|amarante/],
  ["Légumineuses", /pois chiche|lentille|haricots? (rouge|blanc|noir|azuki|cannellini|borlotti|mungo|pinto)|azuki|\bfeves?\b|pois casse|edamame|lupin|graines? de soja|soja texture|proteines de soja/],
  ["Fruits secs et graines", /amande|noisette|\bnoix\b|cajou|pistache|cacahuete|arachide|\\bpignon|graine|sesame|chia|\blin\b|tournesol|raisins? secs?|datte|abricots? secs?|figues? seches?|noix de coco|coco rape|cranberr|oleagineu/],
  ["Fruits et légumes", /tomate|oignon|\bail\b|echalote|carotte|courgette|aubergine|poivron|\bchou|brocoli|epinard|salade|laitue|roquette|mache|concombre|pomme de terre|pommes de terre|patate|courge|potiron|butternut|potimarron|champignon|poireau|celeri|fenouil|artichaut|asperge|haricots? verts?|petits? pois|betterave|radis|navet|panais|avocat|citron|orange|pomme|poire|banane|fraise|framboise|myrtille|ananas|kiwi|mangue|peche|abricot|cerise|raisin|figue|melon|pasteque|gingembre|blette|endive|\bmais\b|cime di rape|kale|pamplemousse|grenade|mandarine|clementine|cresson|topinambour|patisson|piment frais|jeune pousse|legume|fruit|herbes fraiches|rhubarbe|coing|prune|mure|cassis|groseille|chou-fleur|bettes?/],
  ["Boulangerie", /\bpain\b|baguette|\bmie\b|galettes? de riz|feuilles? de riz|tortilla|wrap|piadin|pita|focaccia|brioche/],
];

function rayonDe(nom) {
  const n = norm(nom);
  const perso = S.reglages.rayonsPerso[cleNom(nom)];
  if (perso) return perso;
  for (const [r, re] of REGLES_RAYONS) if (re.test(n)) return r;
  return "Autres";
}

/* nom de base pour la liste de courses : "2 petites gousses d'ail hachées (facultatif)" -> "gousses d'ail" */
const ADJ = /^(petite?s?|gros(se)?s?|grosses|beaux?|belles?|grande?s?|bonne?s?|jeunes?|demi|moyenne?s?)\s+/i;
const QUALIF = /\s+(frais|fra[iî]che?s?|fra[iî]chement|hach[ée]e?s?|cisel[ée]e?s?|[ée]minc[ée]e?s?|press[ée]e?s?|r[âa]p[ée]e?s?|coup[ée]e?s?|moulue?s?|nature|non sucr[ée]e?s?|bio|au choix|extra[- ]vierge|en morceaux|en d[ée]s|fin|finement|lav[ée]e?s?|cuite?s?|crue?s?|s[eè]che?s?|mûre?s?|bien|entiere?s?|du moulin|séchée?s?|pel[ée]e?s?|m[uû]re?s?|d[ée]j[àa]|grill[ée]e?s?|non sal[ée]e?s?|blanc|tiède|chaude?)$/i;
function nomCourses(nom) {
  let n = String(nom || "").replace(/\s+/g, " ").trim();
  n = n.split(/\s\(|,|\s+ou\s+|:|\s\+\s?|\.\s|\ssoit\s|\spour\s|\spar\s|\sà défaut|\sselon\s|\scomme\s|\s[–-]\s/i)[0].trim();
  for (let k = 0; k < 4; k++) {
    n = n.replace(/^(de la |de l['’]|du |des |de |d['’]|quelques |un peu d['’e] ?|une? |dizaines? de |douzaines? de |poign[ée]es? de )/i, "").replace(ADJ, "").trim();
  }
  for (let k = 0; k < 4; k++) n = n.replace(QUALIF, "").trim();
  const c = norm(n);
  if (/^sel\b/.test(c) && /poivre/.test(c)) n = "Sel et poivre";
  else if (/^sel\b/.test(c)) n = "Sel";
  else if (/^poivre\b/.test(c)) n = "Poivre";
  return n ? n[0].toUpperCase() + n.slice(1) : String(nom || "");
}
const LIQUIDES = /^(eau|lait|boisson|bouillon|jus|vin|creme)/;

/* clé de regroupement : minuscules, sans accents, sans parenthèses, singulier approximatif */
function cleNom(nom) {
  return norm(nom).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9' -]/g, " ")
    .split(/\s+/).filter(Boolean).map((m) => (m.length > 3 ? m.replace(/(s|x)$/, "") : m)).join(" ");
}

/* ====================================================================== filtres et tirage */
function correspond(r, f) {
  if (f.cats && f.cats.length && !r.categories_index.some((c) => f.cats.includes(c))) return false;
  if (f.cat && !r.categories_index.includes(f.cat)) return false;
  if (f.tempsMax && !(r.temps_total_min != null && r.temps_total_min <= f.tempsMax)) return false;
  if (f.favoris && !S.favoris.has(r.id)) return false;
  if (f.avec && !norm(f.avec).split(",").map((x) => x.trim()).filter(Boolean).every((x) => r._ing.includes(x))) return false;
  if (f.ing && !norm(f.ing).split(",").map((x) => x.trim()).filter(Boolean).every((x) => r._ing.includes(x))) return false;
  if (f.sans && norm(f.sans).split(",").map((x) => x.trim()).filter(Boolean).some((x) => r._ing.includes(x))) return false;
  if (f.q && !norm(f.q).split(/\s+/).every((m) => r._q.includes(m))) return false;
  return true;
}

/* recettes déjà au planning dans la fenêtre de 3 semaines autour de la semaine visée */
function dejaPrevues(semaine, sauf) {
  const ids = new Set();
  for (let d = -14; d <= 14; d += 7) {
    const sem = decaler(semaine, d), p = S.planning[sem] || {};
    for (const [cle, c] of Object.entries(p)) if (!(sem === semaine && cle === sauf)) ids.add(c.id);
  }
  return ids;
}

function filtreTirage(repas) {
  const t = S.reglages.tirage;
  const cats = t.memeCats || repas === "midi" ? t.catsMidi : t.catsSoir;
  return { cats, tempsMax: t.tempsMax, favoris: t.favoris, avec: t.avec, sans: t.sans };
}

/* tire une recette hors exclusions ; renvoie {recette} ou null */
function tirer(repas, exclus) {
  const f = filtreTirage(repas);
  // une page sans ingrédients (e-book, menu, conseils) ne peut pas faire un repas
  const candidats = S.recettes.filter((r) => r.ingredients.length && correspond(r, f));
  const pool = candidats.filter((r) => !exclus.has(r.id));
  return pool.length ? { recette: pool[Math.floor(Math.random() * pool.length)] } : null;
}

function tirerCreneau(semaine, cle) {
  const exclus = dejaPrevues(semaine, cle);
  const res = tirer(cle.split("-")[1], exclus);
  if (!res) { toast("Aucune recette disponible avec ces filtres (sans répétition sur 3 semaines)."); return false; }
  const ancien = (S.planning[semaine] || {})[cle];
  S.planning[semaine] = S.planning[semaine] || {};
  S.planning[semaine][cle] = { id: res.recette.id, portions: ancien ? ancien.portions : S.reglages.portions, verrou: false };
  return true;
}

function remplirSemaine(semaine) {
  const t = S.reglages.tirage;
  let n = 0, manque = 0;
  S.planning[semaine] = S.planning[semaine] || {};
  for (const j of t.jours) for (const rp of t.repas) {
    const cle = `${j}-${rp}`, c = S.planning[semaine][cle];
    if (c && (c.verrou || !t.remplacer)) continue;
    if (tirerCreneau(semaine, cle)) n++; else manque++;
  }
  return { n, manque };
}

/* ====================================================================== vues */
const VUES = {};
let vueCourante = "semaine";

function aller(vue) {
  if (!VUES[vue]) vue = "semaine";
  vueCourante = vue;
  $$("#onglets a").forEach((a) => a.classList.toggle("actif", a.dataset.vue === vue));
  const v = VUES[vue];
  $("#titre-vue").textContent = v.titre;
  $("#vue").innerHTML = S.recettes.length || vue === "reglages" ? v.rendu() : ecranAccueilVide();
  $("#vue").scrollTop = 0;
  window.scrollTo(0, 0);
  if (v.apres) v.apres();
  brancherPhotos($("#vue"));
}
function rafraichir() { const y = window.scrollY; aller(vueCourante); window.scrollTo(0, y); }

function ecranAccueilVide() {
  return `<section class="carte vide-accueil">
    <h2>Bienvenue 👋</h2>
    <p>Pour commencer, importez le fichier de recettes <b>recettes-fee-stephanie.json</b>.
    Il ne sera demandé qu'une seule fois : ensuite tout reste sur votre téléphone, même hors connexion.</p>
    <label class="bouton principal">📥 Importer le fichier de recettes
      <input type="file" accept=".json,application/json" hidden onchange="importerRecettes(this.files[0])"></label>
  </section>`;
}

/* ---------------------------------------------------------------------- Semaine */
VUES.semaine = {
  titre: "Ma semaine",
  rendu() {
    const sem = S.semaine, p = S.planning[sem] || {};
    const nb = Object.keys(p).length;
    let html = `<div class="nav-semaine">
      <button class="icone" onclick="changerSemaine(-7)" aria-label="Semaine précédente">‹</button>
      <b>${h(titreSemaine(sem))}</b>
      <button class="icone" onclick="changerSemaine(7)" aria-label="Semaine suivante">›</button></div>
      <div class="actions">
        <button class="bouton principal" onclick="ouvrirTirageSemaine()">🎲 Tirer la semaine</button>
        <button class="bouton" onclick="location.hash='#courses'">🛒 Courses${nb ? ` (${nb})` : ""}</button>
      </div>`;
    for (let j = 0; j < 7; j++) {
      html += `<section class="jour"><h3>${JOURS[j]} <small>${jourCourt(sem, j)}</small></h3>`;
      for (const [rp, lib] of REPAS) html += creneau(sem, `${j}-${rp}`, lib, p[`${j}-${rp}`]);
      html += `</section>`;
    }
    if (nb) html += `<button class="bouton lien danger" onclick="viderSemaine()">Vider cette semaine</button>`;
    return html;
  },
};

function creneau(sem, cle, lib, c) {
  const r = c && S.parId.get(c.id);
  if (!r) {
    return `<div class="creneau vide"><span class="lib-repas">${lib}</span>
      <button class="bouton petit" onclick="choisirPour('${cle}')">＋ Choisir</button>
      <button class="bouton petit" onclick="tirerUn('${cle}')">🎲</button></div>`;
  }
  return `<div class="creneau ${c.verrou ? "verrouille" : ""}">
    <span class="lib-repas">${lib}</span>
    <div class="creneau-recette" onclick="ouvrirRecette('${h(r.id)}', '${cle}')">
      ${photo(r.id, "mini")}
      <div><div class="titre-recette">${h(r.titre)}</div>
      <div class="sous">${r.temps_total_min != null ? "⏱ " + r.temps_total_min + " min" : ""}</div></div>
    </div>
    <div class="outils-creneau">
      <div class="portions"><button onclick="changerPortions('${cle}',-1)" aria-label="Moins">−</button>
        <span>${c.portions} pers.</span><button onclick="changerPortions('${cle}',1)" aria-label="Plus">+</button></div>
      <button class="icone ${c.verrou ? "on" : ""}" onclick="basculerVerrou('${cle}')" aria-label="Verrouiller">${c.verrou ? "🔒" : "🔓"}</button>
      <button class="icone" onclick="tirerUn('${cle}')" ${c.verrou ? "disabled" : ""} aria-label="Retirer au sort">🎲</button>
      <button class="icone" onclick="retirer('${cle}')" aria-label="Retirer">✕</button>
    </div></div>`;
}

function changerSemaine(d) { S.semaine = decaler(S.semaine, d); rafraichir(); }
function choisirPour(cle) { S.choix = { semaine: S.semaine, cle }; location.hash = "#recettes"; }
async function tirerUn(cle) { if (tirerCreneau(S.semaine, cle)) { await sauver("planning"); rafraichir(); } }
async function changerPortions(cle, d) {
  const c = S.planning[S.semaine][cle];
  c.portions = Math.max(1, Math.min(20, c.portions + d));
  await sauver("planning"); rafraichir();
}
async function basculerVerrou(cle) { const c = S.planning[S.semaine][cle]; c.verrou = !c.verrou; await sauver("planning"); rafraichir(); }
async function retirer(cle) { delete S.planning[S.semaine][cle]; await sauver("planning"); rafraichir(); }
async function viderSemaine() {
  const p = S.planning[S.semaine] || {};
  const verr = Object.entries(p).filter(([, c]) => c.verrou);
  if (!confirm(verr.length ? "Vider la semaine ? Les repas verrouillés 🔒 sont conservés." : "Vider toute la semaine ?")) return;
  S.planning[S.semaine] = Object.fromEntries(verr);
  await sauver("planning"); rafraichir();
}
function ouvrirTirageSemaine() { location.hash = "#tirage"; }

/* ---------------------------------------------------------------------- Tirage */
VUES.tirage = {
  titre: "Tirage au sort",
  rendu() {
    const t = S.reglages.tirage;
    const puces = (sel, groupe) => S.categories.map((c) =>
      `<button class="puce ${sel.includes(c) ? "on" : ""}" onclick="basculerCat('${groupe}', this.dataset.c)" data-c="${h(c)}">${h(c)}</button>`).join("");
    const nbMidi = S.recettes.filter((r) => r.ingredients.length && correspond(r, filtreTirage("midi"))).length;
    const nbSoir = S.recettes.filter((r) => r.ingredients.length && correspond(r, filtreTirage("soir"))).length;
    return `
    <section class="carte">
      <h2>Catégories de l'index</h2>
      <label class="ligne"><input type="checkbox" ${t.memeCats ? "checked" : ""} onchange="majTirage('memeCats', this.checked)"> Mêmes catégories le midi et le soir</label>
      <h4>${t.memeCats ? "Pour tous les repas" : "Pour les midis"} <small>${t.catsMidi.length ? "" : "(aucune cochée = toutes)"}</small></h4>
      <div class="puces">${puces(t.catsMidi, "catsMidi")}</div>
      ${t.memeCats ? "" : `<h4>Pour les soirs <small>${t.catsSoir.length ? "" : "(aucune cochée = toutes)"}</small></h4>
      <div class="puces">${puces(t.catsSoir, "catsSoir")}</div>`}
    </section>
    <section class="carte">
      <h2>Autres filtres</h2>
      <label class="champ">Temps total maximum
        <select onchange="majTirage('tempsMax', +this.value)">${optionsTemps(t.tempsMax)}</select></label>
      <label class="champ">Avec l'ingrédient <small>(plusieurs : séparer par des virgules)</small>
        <input type="search" value="${h(t.avec)}" placeholder="ex. courgette" onchange="majTirage('avec', this.value)"></label>
      <label class="champ">Sans l'ingrédient
        <input type="search" value="${h(t.sans)}" placeholder="ex. champignon, tofu" onchange="majTirage('sans', this.value)"></label>
      <label class="ligne"><input type="checkbox" ${t.favoris ? "checked" : ""} onchange="majTirage('favoris', this.checked)"> Seulement mes favoris ★</label>
      <p class="sous">${t.memeCats ? `${nbMidi} recettes possibles` : `${nbMidi} recettes possibles le midi, ${nbSoir} le soir`}
       · aucune recette ne revient à moins de 3 semaines d'écart.</p>
    </section>
    <section class="carte">
      <h2>Une recette</h2>
      <div class="actions"><button class="bouton principal" onclick="tirerUneRecette('midi')">🎲 Tirer ${t.memeCats ? "une recette" : "pour un midi"}</button>
      ${t.memeCats ? "" : `<button class="bouton principal" onclick="tirerUneRecette('soir')">🎲 Pour un soir</button>`}</div>
      <div id="resultat-tirage"></div>
    </section>
    <section class="carte">
      <h2>Toute la semaine</h2>
      <p class="sous">${h(titreSemaine(S.semaine))} <button class="bouton lien" onclick="changerSemaine(7)">semaine suivante ›</button></p>
      <h4>Jours</h4>
      <div class="puces">${JOURS.map((j, i) => `<button class="puce ${t.jours.includes(i) ? "on" : ""}" onclick="basculerJour(${i})">${j.slice(0, 3)}</button>`).join("")}</div>
      <h4>Repas</h4>
      <div class="puces">${REPAS.map(([k, l]) => `<button class="puce ${t.repas.includes(k) ? "on" : ""}" onclick="basculerRepas('${k}')">${l}</button>`).join("")}</div>
      <label class="ligne"><input type="checkbox" ${t.remplacer ? "checked" : ""} onchange="majTirage('remplacer', this.checked)"> Remplacer aussi les repas déjà choisis (sauf verrouillés 🔒)</label>
      <button class="bouton principal large" onclick="lancerSemaine()">🎲 Remplir la semaine</button>
    </section>`;
  },
};

function optionsTemps(v) {
  return [[0, "Peu importe"], [15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 h"], [90, "1 h 30"], [120, "2 h"]]
    .map(([x, l]) => `<option value="${x}" ${x === v ? "selected" : ""}>${l}</option>`).join("");
}
async function majTirage(k, v) { S.reglages.tirage[k] = v; await sauver("reglages"); rafraichir(); }
async function basculerCat(groupe, c) {
  const l = S.reglages.tirage[groupe], i = l.indexOf(c);
  if (i >= 0) l.splice(i, 1); else l.push(c);
  await sauver("reglages"); rafraichir();
}
async function basculerJour(i) {
  const l = S.reglages.tirage.jours, k = l.indexOf(i);
  if (k >= 0) l.splice(k, 1); else l.push(i);
  l.sort(); await sauver("reglages"); rafraichir();
}
async function basculerRepas(r) {
  const l = S.reglages.tirage.repas, k = l.indexOf(r);
  if (k >= 0) l.splice(k, 1); else l.push(r);
  await sauver("reglages"); rafraichir();
}
async function lancerSemaine() {
  const { n, manque } = remplirSemaine(S.semaine);
  await sauver("planning");
  toast(manque ? `${n} repas tirés, ${manque} sans recette disponible (élargissez les filtres).` : `${n} repas tirés au sort 🎲`);
  location.hash = "#semaine";
}
function tirerUneRecette(repas) {
  const res = tirer(repas, dejaPrevues(S.semaine));
  const zone = $("#resultat-tirage");
  if (!res) { zone.innerHTML = `<p class="sous">Aucune recette ne correspond.</p>`; return; }
  const r = res.recette;
  zone.innerHTML = `<div class="tirage-res" onclick="ouvrirRecette('${h(r.id)}')">${photo(r.id)}
    <div><div class="titre-recette">${h(r.titre)}</div><div class="sous">${h(r.categories_index.join(" · "))}</div></div></div>
    <div class="actions"><button class="bouton" onclick="tirerUneRecette('${repas}')">🔄 Une autre</button>
    <button class="bouton principal" onclick="ajouterAuPlanning('${h(r.id)}')">📅 Ajouter au planning</button></div>`;
  brancherPhotos(zone);
}

/* ---------------------------------------------------------------------- Recettes */
let limiteListe = 40;
VUES.recettes = {
  titre: "Recettes",
  rendu() {
    const onglets = `<div class="segments">
      <button class="${S.modeRecettes === "toutes" ? "on" : ""}" onclick="modeRecettes('toutes')">📖 Toutes</button>
      <button class="${S.modeRecettes === "placard" ? "on" : ""}" onclick="modeRecettes('placard')">🧺 Avec ce que j'ai</button></div>`;
    if (S.modeRecettes === "placard") return bandeauChoix() + onglets + vuePlacard();
    return bandeauChoix() + onglets + vueToutes();
  },
  apres() {
    const q = $("#q");
    if (q && S.filtres.q && document.activeElement !== q && VUES.recettes._focus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    const p = $("#ajout-placard");
    if (p && VUES.recettes._focusPlacard) { p.focus(); VUES.recettes._focusPlacard = false; }
  },
};

function bandeauChoix() {
  return S.choix ? `<div class="bandeau-choix"><span>Choisissez la recette pour <b>${JOURS[+S.choix.cle[0]]} ${S.choix.cle.endsWith("midi") ? "midi" : "soir"}</b></span>
      <button class="bouton petit" onclick="annulerChoix()">Annuler</button></div>` : "";
}
function modeRecettes(m) { S.modeRecettes = m; limiteListe = 40; rafraichir(); }

function vueToutes() {
    const f = S.filtres;
    const liste = S.recettes.filter((r) => correspond(r, f));
    return `
      <div class="recherche">
        <input id="q" type="search" placeholder="Rechercher une recette…" value="${h(f.q)}" oninput="filtrer('q', this.value)">
        <div class="filtres">
          <select onchange="filtrer('cat', this.value)"><option value="">Toutes catégories</option>
            ${S.categories.map((c) => `<option ${c === f.cat ? "selected" : ""}>${h(c)}</option>`).join("")}</select>
          <select onchange="filtrer('tempsMax', +this.value)">${optionsTemps(f.tempsMax).replace("Peu importe", "Tout temps")}</select>
          <input type="search" placeholder="Ingrédient" value="${h(f.ing)}" onchange="filtrer('ing', this.value)">
          <button class="puce ${f.favoris ? "on" : ""}" onclick="filtrer('favoris', ${!f.favoris})">★ Favoris</button>
        </div>
      </div>
      <p class="sous">${liste.length} recette${liste.length > 1 ? "s" : ""}</p>
      <div class="grille">${liste.slice(0, limiteListe).map(carteRecette).join("")}</div>
      ${liste.length > limiteListe ? `<button class="bouton large" onclick="limiteListe+=60;rafraichir()">Afficher plus</button>` : ""}`;
}

/* ---------------------------------------------------------------------- Avec ce que j'ai */
const BASES = /^(sel|poivre|eau|sel et poivre|huile|huile d'olive|huile d'olive extra|fleur de sel|gros sel|eau froide|eau chaude)$/;

function disponible(cle, termes, bases) {
  if (bases && BASES.test(cle)) return "base";
  // "feuilles de basilic" = basilic, "jus de citron" = citron ; mais "farine de pois chiche" n'est pas "pois chiche"
  const tete = cle.replace(/^(feuille|brin|branche|bouquet|tranche|morceau|zeste|jus|botte|poignee|tige|cube|filet|gousse|grain|quartier|rondelle|de) (de |d'|du |des )?/, "") + " ";
  return termes.some((t) => tete.startsWith(t + " ")) ? "oui" : "";
}

/* pour chaque recette : ce que j'ai, ce qui manque ; triées de la plus faisable à la moins faisable */
function recettesFaisables() {
  const p = S.reglages.placard;
  const termes = p.items.map(cleNom).filter(Boolean);
  if (!termes.length) return [];
  const res = [];
  for (const r of S.recettes) {
    if (!r._besoins.length) continue;
    if (p.cat && !r.categories_index.includes(p.cat)) continue;
    let utilises = 0;
    const manque = [], trouves = new Set();
    for (const b of r._besoins) {
      const d = disponible(b.cle, termes, p.bases);
      if (d === "oui") { utilises++; termes.forEach((t, i) => { if (disponible(b.cle, [t], false)) trouves.add(i); }); }
      else if (!d) manque.push(b.nom);
    }
    if (!utilises) continue;                          // aucun de mes ingrédients : sans intérêt
    if (p.tous && trouves.size < termes.length) continue;   // doit contenir chacun des ingrédients choisis
    if (p.manqueMax >= 0 && manque.length > p.manqueMax) continue;
    res.push({ r, utilises, manque });
  }
  return res.sort((a, b) => a.manque.length - b.manque.length || b.utilises - a.utilises || a.r.titre.localeCompare(b.r.titre, "fr"));
}

function vuePlacard() {
  const p = S.reglages.placard;
  const liste = recettesFaisables();
  // mes ingrédients, rangés par catégorie
  const groupes = new Map();
  p.items.forEach((x, i) => {
    const r = rayonDe(x);
    if (!groupes.has(r)) groupes.set(r, []);
    groupes.get(r).push(`<span class="puce on">${h(x)} <button onclick="retirerPlacard(${i})" aria-label="Retirer">✕</button></span>`);
  });
  const puces = RAYONS.filter(([r]) => groupes.has(r)).map(([r, e]) =>
    `<div class="groupe-placard"><h4>${e} ${h(r)}</h4><div class="puces">${groupes.get(r).join("")}</div></div>`).join("");
  // choisir sans taper : une catégorie dépliée = ses ingrédients les plus courants, à toucher
  const cles = new Set(p.items.map(cleNom));
  const parCategorie = RAYONS.filter(([r]) => !r.startsWith("Placard") && (S.parRayon.get(r) || []).length).map(([r, e]) => {
    const l = S.parRayon.get(r);
    const n = l.filter((x) => cles.has(cleNom(x))).length;
    return `<details ${S.placardOuvert.has(r) ? "open" : ""} ontoggle="basculerOuvert(this, '${h(r)}')">
      <summary>${e} ${h(r)}${n ? ` <span class="compte">${n}</span>` : ""}</summary>
      <div class="puces">${l.map((x) => `<button class="puce ${cles.has(cleNom(x)) ? "on" : ""}" data-n="${h(x)}" onclick="basculerPlacard(this.dataset.n)">${h(x)}</button>`).join("")}</div>
    </details>`;
  }).join("");
  return `
    <section class="carte placard-saisie">
      <form onsubmit="ajouterPlacard(event)" class="ajout-placard">
        <input id="ajout-placard" name="ing" list="liste-ingredients" placeholder="Ajouter un ingrédient (ex. courgette)" autocomplete="off">
        <button class="bouton principal">＋</button>
      </form>
      <datalist id="liste-ingredients">${S.suggestions.map((n) => `<option value="${h(n)}">`).join("")}</datalist>
      <p class="sous">Astuce : séparez par des virgules pour en ajouter plusieurs d'un coup (« riz, pois chiches, épinards »).</p>
      ${puces || `<p class="sous">Aucun ingrédient pour l'instant.</p>`}
      ${p.items.length ? `<button class="bouton lien" onclick="viderPlacard()">Tout effacer</button>` : ""}
      <h4 class="titre-choix">Choisir par catégorie</h4>
      <div class="choix-categories">${parCategorie}</div>
      <label class="ligne"><input type="checkbox" ${p.bases ? "checked" : ""} onchange="majPlacard('bases', this.checked)"> J'ai toujours sel, poivre, huile et eau</label>
      <div class="segments petit">
        <button class="${p.tous ? "on" : ""}" onclick="majPlacard('tous', true)">Avec tous mes ingrédients</button>
        <button class="${p.tous ? "" : "on"}" onclick="majPlacard('tous', false)">Avec au moins un</button>
      </div>
      <div class="filtres">
        <select onchange="majPlacard('cat', this.value)"><option value="">Toutes catégories</option>
          ${S.categories.map((c) => `<option ${c === p.cat ? "selected" : ""}>${h(c)}</option>`).join("")}</select>
        <select onchange="majPlacard('manqueMax', +this.value)">
          ${[[0, "Rien ne manque"], [1, "Il manque 1 ingrédient au plus"], [2, "2 au plus"], [3, "3 au plus"], [5, "5 au plus"], [-1, "Peu importe"]]
            .map(([v, l]) => `<option value="${v}" ${v === p.manqueMax ? "selected" : ""}>${l}</option>`).join("")}</select>
      </div>
    </section>
    ${p.items.length ? `<p class="sous">${liste.length} recette${liste.length > 1 ? "s" : ""}${p.tous && p.items.length > 1 ? " contenant tous vos ingrédients" : ""} · les plus faciles à faire d'abord. Les ingrédients facultatifs ne sont pas comptés.</p>
    ${!liste.length ? `<p class="sous">Aucune recette ne correspond. Essayez de retirer un ingrédient${p.manqueMax >= 0 ? ", de choisir « Peu importe » pour ce qui manque" : ""}${p.tous ? " ou « Avec au moins un »" : ""}.</p>` : ""}
    <div class="grille">${liste.slice(0, limiteListe).map(({ r, utilises, manque }) => carteRecette(r,
      `<div class="faisable ${manque.length ? "" : "complet"}">${manque.length
        ? `Il manque ${manque.length} : ${h(manque.slice(0, 4).join(", "))}${manque.length > 4 ? "…" : ""}`
        : "✓ Vous avez tout"}<small>${utilises} de vos ingrédients</small></div>`)).join("")}</div>
    ${liste.length > limiteListe ? `<button class="bouton large" onclick="limiteListe+=60;rafraichir()">Afficher plus</button>` : ""}`
    : `<p class="sous">Ajoutez ce que vous avez dans le frigo et les placards : l'appli vous propose les recettes qui les utilisent, en commençant par celles où il manque le moins de choses.</p>`}`;
}

async function ajouterPlacard(ev) {
  ev.preventDefault();
  const v = ev.target.ing.value;
  const p = S.reglages.placard;
  for (const x of v.split(",").map((t) => t.trim()).filter(Boolean)) {
    if (!p.items.some((y) => cleNom(y) === cleNom(x))) p.items.push(x);
  }
  VUES.recettes._focusPlacard = true;
  await sauver("reglages"); rafraichir();
}
async function basculerPlacard(nom) {
  const p = S.reglages.placard, c = cleNom(nom);
  const i = p.items.findIndex((x) => cleNom(x) === c);
  if (i >= 0) p.items.splice(i, 1); else p.items.push(nom);
  await sauver("reglages"); rafraichir();
}
function basculerOuvert(el, r) { if (el.open) S.placardOuvert.add(r); else S.placardOuvert.delete(r); }
async function retirerPlacard(i) { S.reglages.placard.items.splice(i, 1); await sauver("reglages"); rafraichir(); }
async function viderPlacard() { if (!confirm("Effacer tous vos ingrédients ?")) return; S.reglages.placard.items = []; await sauver("reglages"); rafraichir(); }
async function majPlacard(k, v) { S.reglages.placard[k] = v; limiteListe = 40; await sauver("reglages"); rafraichir(); }

function carteRecette(r, extra = "") {
  const fav = S.favoris.has(r.id);
  return `<div class="carte-recette" onclick="${S.choix ? `choisirRecette('${h(r.id)}')` : `ouvrirRecette('${h(r.id)}')`}">
    ${photo(r.id)}
    ${fav ? `<span class="badge-fav">★</span>` : ""}
    <div class="titre-recette">${h(r.titre)}</div>
    <div class="sous">${r.temps_total_min != null ? "⏱ " + r.temps_total_min + " min · " : ""}${h(r.categories_index[0] || "")}</div>
    ${extra}
  </div>`;
}

let minuteurFiltre;
function filtrer(k, v) {
  S.filtres[k] = v;
  limiteListe = 40;
  clearTimeout(minuteurFiltre);
  VUES.recettes._focus = k === "q";
  minuteurFiltre = setTimeout(() => { rafraichir(); }, k === "q" ? 250 : 0);
}

function annulerChoix() { S.choix = null; location.hash = "#semaine"; }
async function choisirRecette(id) {
  const { semaine, cle } = S.choix;
  S.planning[semaine] = S.planning[semaine] || {};
  const ancien = S.planning[semaine][cle];
  S.planning[semaine][cle] = { id, portions: ancien ? ancien.portions : S.reglages.portions, verrou: ancien ? ancien.verrou : false };
  S.choix = null;
  await sauver("planning");
  location.hash = "#semaine";
}

/* ---------------------------------------------------------------------- Fiche recette */
function ouvrirFeuille(html) {
  $("#feuille-contenu").innerHTML = `<button class="fermer icone" onclick="fermerFeuille()" aria-label="Fermer">✕</button>` + html;
  $("#feuille").classList.remove("cache");
  $("#feuille-contenu").scrollTop = 0;
  document.body.classList.add("fige");
  brancherPhotos($("#feuille-contenu"));
}
function fermerFeuille() { $("#feuille").classList.add("cache"); document.body.classList.remove("fige"); }

function ouvrirRecette(id, cleCreneau, portions) {
  const r = S.parId.get(id);
  if (!r) return;
  const c = cleCreneau && (S.planning[S.semaine] || {})[cleCreneau];
  const pers = portions || (c ? c.portions : r.portions || S.reglages.portions);
  const f = facteur(r, pers);
  const fav = S.favoris.has(r.id);
  let groupe = null, ings = "";
  for (const i of r.ingredients) {
    if ((i.groupe || "") !== groupe) { groupe = i.groupe || ""; if (groupe) ings += `<li class="groupe">${h(groupe)}</li>`; }
    const q = i.quantite != null ? fmtQte(i.quantite * f, i.quantite_max ? i.quantite_max * f : null, i.unite) : "";
    ings += `<li>${q ? `<b>${h(q)}</b> ` : ""}${h(q ? i.nom : i.texte || i.nom)}${i.facultatif ? " <i>(facultatif)</i>" : ""}</li>`;
  }
  const temps = [["Préparation", r.temps_preparation_min], ["Cuisson", r.temps_cuisson_min], ["Repos", r.temps_repos_min]]
    .filter(([, v]) => v != null).map(([l, v]) => `${l} ${dureeLisible(v)}`).join(" · ");
  ouvrirFeuille(`
    ${photo(r.id, "grande")}
    <h2>${h(r.titre)}</h2>
    <p class="sous">${h(r.categories_index.join(" · "))}</p>
    <p>${temps || (r.temps_texte.length ? h(r.temps_texte.join(" · ")) : "<span class='sous'>Temps non indiqué</span>")}</p>
    <div class="actions">
      <button class="bouton ${fav ? "on" : ""}" onclick="basculerFavori('${h(r.id)}')">${fav ? "★ Favori" : "☆ Favori"}</button>
      ${cleCreneau ? "" : `<button class="bouton principal" onclick="ajouterAuPlanning('${h(r.id)}')">📅 Planifier</button>`}
    </div>
    <div class="portions grande">
      <button onclick="ouvrirRecette('${h(r.id)}', ${cleCreneau ? `'${cleCreneau}'` : "null"}, ${Math.max(1, pers - 1)})">−</button>
      <span>${pers} personne${pers > 1 ? "s" : ""}</span>
      <button onclick="ouvrirRecette('${h(r.id)}', ${cleCreneau ? `'${cleCreneau}'` : "null"}, ${pers + 1})">+</button>
    </div>
    <p class="sous">${r.portions ? `Recette d'origine : ${h(r.portions_texte || r.portions + " personnes")}` :
      `Nombre de portions non indiqué sur le site${r.portions_texte ? ` (« ${h(r.portions_texte)} »)` : ""} : quantités d'origine.`}</p>
    ${r.lecture === "texte" ? `<p class="avertissement">Recette lue depuis le texte de l'article : en cas de doute, vérifiez sur le site.</p>` : ""}
    <h3>Ingrédients</h3><ul class="ingredients">${ings || "<li class='sous'>Non trouvés sur la page</li>"}</ul>
    <h3>Préparation</h3><ol class="etapes">${r.etapes.map((e) => `<li>${h(e)}</li>`).join("") || "<li class='sous'>Non trouvée sur la page</li>"}</ol>
    ${r.notes ? `<h3>Notes</h3><p>${h(r.notes)}</p>` : ""}
    <p><a href="${h(r.url)}" target="_blank" rel="noopener">Voir la recette sur le site de la Fée Stéphanie ↗</a></p>`);
}
function dureeLisible(m) { return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + String(m % 60).padStart(2, "0") : ""}` : `${m} min`; }

async function basculerFavori(id) {
  if (S.favoris.has(id)) S.favoris.delete(id); else S.favoris.add(id);
  await sauver("favoris");
  ouvrirRecette(id);
  if (vueCourante === "recettes") rafraichir();
}

function ajouterAuPlanning(id) {
  const p = S.planning[S.semaine] || {};
  let html = `<h2>Ajouter au planning</h2>
    <div class="nav-semaine"><button class="icone" onclick="S.semaine=decaler(S.semaine,-7);ajouterAuPlanning('${h(id)}')">‹</button>
    <b>${h(titreSemaine(S.semaine))}</b><button class="icone" onclick="S.semaine=decaler(S.semaine,7);ajouterAuPlanning('${h(id)}')">›</button></div>
    <div class="grille-choix">`;
  for (let j = 0; j < 7; j++) {
    html += `<div class="jc">${JOURS[j].slice(0, 3)}</div>`;
    for (const [rp, lib] of REPAS) {
      const c = p[`${j}-${rp}`], r = c && S.parId.get(c.id);
      html += `<button class="case ${r ? "prise" : ""}" onclick="placer('${h(id)}','${j}-${rp}')">${lib}${r ? `<small>${h(r.titre.slice(0, 22))}…</small>` : ""}</button>`;
    }
  }
  ouvrirFeuille(html + `</div>`);
}
async function placer(id, cle) {
  S.planning[S.semaine] = S.planning[S.semaine] || {};
  const ancien = S.planning[S.semaine][cle];
  if (ancien && !confirm("Remplacer la recette déjà prévue ?")) return;
  S.planning[S.semaine][cle] = { id, portions: ancien ? ancien.portions : S.reglages.portions, verrou: false };
  await sauver("planning");
  fermerFeuille();
  toast(`Ajouté : ${JOURS[+cle[0]]} ${cle.endsWith("midi") ? "midi" : "soir"}`);
  if (vueCourante === "semaine") rafraichir();
}

/* ---------------------------------------------------------------------- Courses */
function listeCourses(semaine) {
  const items = new Map();   // clé -> {nom, rayon, familles:{fam:total}, autres:{unite:total}, sansQte, recettes:Set}
  const p = S.planning[semaine] || {};
  for (const c of Object.values(p)) {
    const r = S.parId.get(c.id);
    if (!r) continue;
    const f = facteur(r, c.portions);
    for (const i of r.ingredients) {
      let brut = i.quantite != null ? i.nom : (i.nom || i.texte), unite = i.unite;
      const g = !unite && /^(?:petites? |grosses? |belles? )?gousses? d['’]\s*(.*)$/i.exec(brut);
      if (g) { brut = g[1]; unite = "gousse"; }   // "1 petite gousse d'ail" = 1 gousse d'ail
      const nom = nomCourses(brut);
      const cle = cleNom(nom);
      if (!cle) continue;
      let it = items.get(cle);
      if (!it) items.set(cle, it = { cle, nom, rayon: rayonDe(nom), familles: {}, autres: {}, sansQte: false, recettes: new Set() });
      it.recettes.add(r.titre);
      if (i.quantite == null) { it.sansQte = true; continue; }
      let q = (i.quantite_max || i.quantite) * f;   // fourchette : on prend le haut pour ne pas en manquer
      if (/^(une )?dizaines? de/i.test(brut)) q *= 10;
      if (/^(une )?douzaines? de/i.test(brut)) q *= 12;
      let fam = FAMILLES[unite];
      if (fam && fam[0] === "g" && LIQUIDES.test(cleNom(nom))) fam = ["ml", fam[1]];  // 1 g d'eau ou de lait = 1 ml
      if (fam) it.familles[fam[0]] = (it.familles[fam[0]] || 0) + q * fam[1];
      else it.autres[unite || ""] = (it.autres[unite || ""] || 0) + q;
    }
  }
  for (const it of items.values()) {
    const parts = Object.entries(it.familles).map(([fam, t]) => fmtFamille(fam, t))
      .concat(Object.entries(it.autres).map(([u, t]) => { const a = arrondiCompte(t); return fmtQte(a, null, pluriel(u, a)); }));
    it.qte = parts.join(" + ");
  }
  return [...items.values()];
}

VUES.courses = {
  titre: "Liste de courses",
  rendu() {
    const sem = S.semaine;
    const etat = S.courses[sem] || (S.courses[sem] = { coches: {}, manuels: [], masquer: false });
    const items = listeCourses(sem);
    const nbRepas = Object.keys(S.planning[sem] || {}).length;
    const parRayon = new Map(RAYONS.map(([r]) => [r, []]));
    for (const it of items) parRayon.get(it.rayon)?.push({ ...it, auto: true }) ?? parRayon.get("Autres").push(it);
    for (const m of etat.manuels) parRayon.get(m.rayon)?.push({ cle: "m:" + m.id, nom: m.texte, qte: "", manuel: m.id, recettes: new Set() });
    const total = items.length + etat.manuels.length;
    const coches = [...items.map((i) => i.cle), ...etat.manuels.map((m) => "m:" + m.id)].filter((k) => etat.coches[k]).length;
    let html = `<div class="nav-semaine">
      <button class="icone" onclick="changerSemaine(-7)">‹</button><b>${h(titreSemaine(sem))}</b>
      <button class="icone" onclick="changerSemaine(7)">›</button></div>
      <p class="sous">${nbRepas ? `Générée à partir des ${nbRepas} repas du planning, quantités ajustées au nombre de personnes.` : "Aucun repas au planning cette semaine."}
      ${total ? ` · ${coches}/${total} cochés` : ""}</p>
      <form class="ajout-manuel" onsubmit="ajouterManuel(event)">
        <input name="texte" placeholder="Ajouter un article (ex. papier toilette)" required>
        <select name="rayon">${RAYONS.map(([r, e]) => `<option ${r === "Autres" ? "selected" : ""} value="${h(r)}">${e} ${h(r)}</option>`).join("")}</select>
        <button class="bouton principal">＋</button>
      </form>
      <div class="actions">
        <label class="ligne"><input type="checkbox" ${etat.masquer ? "checked" : ""} onchange="masquerCoches(this.checked)"> Masquer les articles cochés</label>
        ${total ? `<button class="bouton petit" onclick="partagerCourses()">📤 Partager</button>
        <button class="bouton petit" onclick="decocherTout()">Tout décocher</button>` : ""}
      </div>`;
    for (const [rayon, emoji] of RAYONS) {
      let l = parRayon.get(rayon);
      if (!l.length) continue;
      l.sort((a, b) => (!!etat.coches[a.cle] - !!etat.coches[b.cle]) || a.nom.localeCompare(b.nom, "fr"));
      if (etat.masquer) l = l.filter((x) => !etat.coches[x.cle]);
      if (!l.length) continue;
      html += `<section class="rayon ${rayon.startsWith("Placard") ? "placard" : ""}"><h3>${emoji} ${h(rayon)}</h3><ul>`;
      for (const it of l) {
        const fait = !!etat.coches[it.cle];
        html += `<li class="${fait ? "fait" : ""}">
          <label><input type="checkbox" ${fait ? "checked" : ""} onchange="cocher('${h(it.cle)}', this.checked)">
          <span class="art"><span class="nom-art">${h(it.nom)}</span><b class="qte">${h(it.qte)}${it.sansQte && it.qte ? " <i>+ selon recette</i>" : ""}</b>
          ${it.recettes.size ? `<small>${h([...it.recettes].join(" · "))}</small>` : ""}</span></label>
          ${it.manuel ? `<button class="icone" onclick="supprimerManuel('${it.manuel}')" aria-label="Supprimer">✕</button>`
            : `<button class="icone petit-rayon" onclick="changerRayon('${h(it.cle)}', '${h(it.nom)}')" aria-label="Changer de rayon">⇄</button>`}
        </li>`;
      }
      html += `</ul></section>`;
    }
    return html;
  },
};

async function cocher(cle, v) {
  const e = S.courses[S.semaine];
  if (v) e.coches[cle] = true; else delete e.coches[cle];
  await sauver("courses"); rafraichir();
}
async function masquerCoches(v) { S.courses[S.semaine].masquer = v; await sauver("courses"); rafraichir(); }
async function decocherTout() { S.courses[S.semaine].coches = {}; await sauver("courses"); rafraichir(); }
async function ajouterManuel(ev) {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  S.courses[S.semaine].manuels.push({ id: Date.now().toString(36), texte: fd.get("texte").trim(), rayon: fd.get("rayon") });
  await sauver("courses"); rafraichir();
}
async function supprimerManuel(id) {
  const e = S.courses[S.semaine];
  e.manuels = e.manuels.filter((m) => m.id !== id);
  delete e.coches["m:" + id];
  await sauver("courses"); rafraichir();
}
function changerRayon(cle, nom) {
  ouvrirFeuille(`<h2>Rayon pour « ${h(nom)} »</h2><p class="sous">Ce choix sera retenu pour les prochaines listes.</p>
    <div class="liste-rayons">${RAYONS.map(([r, e]) => `<button class="bouton large" onclick="fixerRayon('${h(cle)}', this.dataset.r)" data-r="${h(r)}">${e} ${h(r)}</button>`).join("")}</div>`);
}
async function fixerRayon(cle, r) { S.reglages.rayonsPerso[cle] = r; await sauver("reglages"); fermerFeuille(); rafraichir(); }

async function partagerCourses() {
  const sem = S.semaine, etat = S.courses[sem];
  const items = listeCourses(sem);
  let txt = `Courses — ${titreSemaine(sem)}\n`;
  for (const [rayon] of RAYONS) {
    const l = items.filter((i) => i.rayon === rayon && !etat.coches[i.cle]).map((i) => `- ${i.nom}${i.qte ? " : " + i.qte : ""}`)
      .concat(etat.manuels.filter((m) => m.rayon === rayon && !etat.coches["m:" + m.id]).map((m) => `- ${m.texte}`));
    if (l.length) txt += `\n${rayon}\n${l.join("\n")}\n`;
  }
  if (navigator.share) { try { await navigator.share({ title: "Liste de courses", text: txt }); } catch (e) { /* annulé */ } }
  else { await navigator.clipboard.writeText(txt); toast("Liste copiée : vous pouvez la coller dans un message."); }
}

/* ---------------------------------------------------------------------- Réglages / sauvegarde */
const VERSION_APPLI = "6 (tous les ingrédients choisis)";

async function forcerMiseAJour() {
  if (!navigator.onLine) return toast("Connectez-vous à Internet pour mettre à jour.");
  toast("Mise à jour…", 10000);
  try {
    if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  } catch (e) { /* on recharge quand même */ }
  location.replace(location.pathname + "?maj=" + Date.now() + "#reglages");
}

VUES.reglages = {
  titre: "Réglages",
  rendu() {
    const nbPlan = Object.values(S.planning).reduce((n, p) => n + Object.keys(p).length, 0);
    return `
    <section class="carte">
      <h2>Recettes</h2>
      <p>${S.recettes.length ? `<b>${S.recettes.length}</b> recettes enregistrées sur cet appareil.` : "Aucune recette importée."}</p>
      <label class="bouton">📥 ${S.recettes.length ? "Remplacer par un nouveau fichier de recettes" : "Importer le fichier de recettes"}
        <input type="file" accept=".json,application/json" hidden onchange="importerRecettes(this.files[0])"></label>
      <p class="sous">Votre planning, vos favoris et vos listes sont conservés lors d'un remplacement.</p>
    </section>
    <section class="carte">
      <h2>Préférences</h2>
      <label class="champ">Nombre de personnes par défaut pour un nouveau repas
        <select onchange="S.reglages.portions=+this.value;sauver('reglages')">
        ${[1, 2, 3, 4, 5, 6, 8].map((n) => `<option ${n === S.reglages.portions ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    </section>
    <section class="carte">
      <h2>Mes données</h2>
      <p>${S.favoris.size} favori(s) · ${nbPlan} repas planifiés · ${Object.keys(S.courses).length} liste(s) de courses.</p>
      <p class="sous">Tout est enregistré uniquement sur ce téléphone. Exportez de temps en temps une sauvegarde
      (par exemple vers Google Drive ou par e-mail) pour ne rien perdre si vous changez d'appareil.</p>
      <div class="actions">
        <button class="bouton principal" onclick="exporterDonnees()">📤 Exporter une sauvegarde</button>
        <label class="bouton">📥 Restaurer une sauvegarde
          <input type="file" accept=".json,application/json" hidden onchange="importerDonnees(this.files[0])"></label>
      </div>
    </section>
    <section class="carte">
      <h2>À propos</h2>
      <p class="sous">Recettes de <a href="https://www.lafeestephanie.com" target="_blank" rel="noopener">La Fée Stéphanie</a>,
      extraites pour un usage personnel. Fonctionne hors connexion une fois installée.</p>
      <p class="sous">Version de l'appli : <b>${VERSION_APPLI}</b></p>
      <button class="bouton" onclick="forcerMiseAJour()">🔄 Mettre à jour l'appli</button>
      <p class="sous">Vos recettes, votre planning et vos listes sont conservés.</p>
    </section>`;
  },
};

async function importerRecettes(fichier) {
  if (!fichier) return;
  toast("Import en cours… (quelques secondes)", 60000);
  try {
    const data = JSON.parse(await fichier.text());
    if (data.format !== "recettes-perso" || !Array.isArray(data.recettes)) throw new Error("Ce fichier n'est pas un fichier de recettes.");
    await installerPaquet(data);
    toast(`✅ ${S.recettes.length} recettes importées`);
    location.hash = "#semaine"; aller("semaine");
  } catch (e) {
    toast("Import impossible : " + e.message, 6000);
  }
}

async function installerPaquet(data) {
  await DB.vider("recettes"); await DB.vider("photos");
  await DB.tx("recettes", "readwrite", (o) => { for (const r of data.recettes) o.put(r); });
  await DB.tx("photos", "readwrite", (o) => { for (const [k, v] of Object.entries(data.photos || {})) o.put(v, k); });
  await DB.put("kv", data.categories || [], "categories");
  cachePhotos.clear();
  await charger();
}

function telecharger(nom, contenu) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contenu], { type: "application/json" }));
  a.download = nom;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function exporterDonnees() {
  const data = { format: "recettes-perso-donnees", version: 1, date: new Date().toISOString(),
    favoris: [...S.favoris], planning: S.planning, courses: S.courses, reglages: S.reglages };
  const nom = `mes-recettes-sauvegarde-${cleDate(new Date())}.json`;
  const json = JSON.stringify(data, null, 1);
  const f = new File([json], nom, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: "Sauvegarde Mes recettes" }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  telecharger(nom, json);
}

async function importerDonnees(fichier) {
  if (!fichier) return;
  try {
    const d = JSON.parse(await fichier.text());
    if (d.format !== "recettes-perso-donnees") throw new Error("ce fichier n'est pas une sauvegarde de l'application.");
    if (!confirm("Remplacer vos favoris, votre planning et vos listes par cette sauvegarde ?")) return;
    S.favoris = new Set(d.favoris || []); S.planning = d.planning || {}; S.courses = d.courses || {};
    S.reglages = { ...S.reglages, ...(d.reglages || {}) };
    await sauver("favoris", "planning", "courses", "reglages");
    toast("✅ Sauvegarde restaurée"); rafraichir();
  } catch (e) { toast("Restauration impossible : " + e.message, 6000); }
}

/* ====================================================================== démarrage */
async function demarrer() {
  await charger();
  // Si l'appli est hébergée avec le fichier de recettes à côté, on le charge automatiquement.
  if (!S.recettes.length) {
    try {
      const rep = await fetch("recettes-fee-stephanie.json", { cache: "no-store" });
      if (rep.ok) await installerPaquet(await rep.json());
    } catch (e) { /* pas de fichier : import manuel */ }
  }
  $("#btn-reglages").onclick = () => { location.hash = "#reglages"; };
  $("#feuille-fond").onclick = fermerFeuille;
  window.addEventListener("hashchange", () => { fermerFeuille(); aller(location.hash.slice(1)); });
  aller(location.hash.slice(1) || "semaine");
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
}
demarrer();
