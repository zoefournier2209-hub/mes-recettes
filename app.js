/* Mes recettes — application personnelle (PWA hors ligne, données sur l'appareil) */
"use strict";

/* ====================================================================== outils */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s || "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").trim();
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
    placard: { items: [], bases: true, cat: "", manqueMax: 3, tous: true, nutri: [], kcalMax: 0, saison: false, blog: "" },
    modeCourses: "preparer", // ou "magasin"
    triCourses: "rayon",     // ou "recette"
    habituels: [],       // articles ajoutés souvent : [{texte}]
    rayonsPerso: {},     // nom normalisé -> rayon choisi à la main
    tirage: { catsMidi: [], catsSoir: [], memeCats: true, tempsMax: 0, favoris: false, avec: "", sans: "",
              jours: [0, 1, 2, 3, 4, 5, 6], repas: ["midi", "soir"], remplacer: false, nutri: [], kcalMax: 0, saison: false, blog: "" },
  },
  semaine: lundi(new Date()),
  filtres: { q: "", cat: "", ing: "", tempsMax: 0, favoris: false, nutri: [], kcalMax: 0, saison: false, blog: "" },
  modeRecettes: "toutes", // ou "placard" : recettes faisables avec ce que j'ai
  placardOuvert: new Set(), // catégories dépliées dans "choisir par catégorie"
  coursesOuvert: new Set(), // sections repliables ouvertes dans la liste de courses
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

/* plusieurs blogs : chaque recette sait de quel blog elle vient */
const BLOG_HISTORIQUE = "La Fée Stéphanie";   // le premier fichier importé ne précisait pas son blog
const BLOGS_VEGANS = new Set(["La Fée Stéphanie"]);   // pour la nutrition : « lait », « beurre »… y sont végétaux
function blogDe(r) { return r.blog || (/clemfoodie\.com/.test(r.url || "") ? "Clem Foodie" : BLOG_HISTORIQUE); }
function urlBlog(b) { return ((S.infosBlogs || {})[b] || {}).url || ""; }
function categoriesDe(blog) { return blog ? ((S.infosBlogs[blog] || {}).categories || []) : S.categories; }
/* choix du blog : une carte par blog (photo, nom, nombre de recettes), affiché seulement s'il y a plusieurs blogs */
const TEINTES_BLOG = ["citron", "lilas", "peche", "ciel", "rose"];
let photosBlogs = null;
function photoBlog(b) {
  if (!photosBlogs) {
    photosBlogs = new Map();
    // une jolie photo par blog : une recette avec photo et ingrédients, prise au milieu de la liste (stable d'un affichage à l'autre)
    for (const x of S.blogs) {
      const l = S.recettes.filter((r) => r.blog === x && r.photo && r.ingredients.length);
      if (l.length) photosBlogs.set(x, l[Math.floor(l.length / 2)].id);
    }
  }
  return photosBlogs.get(b);
}
function choixBlog(actuel, fn, compact = false) {
  if (S.blogs.length < 2) return "";
  const total = S.blogs.reduce((n, b) => n + S.nbParBlog.get(b), 0);
  const carte = (b, i) => {
    const on = b === (actuel || "");
    const avatar = b ? (photoBlog(b) ? photo(photoBlog(b)) : "📖")
      : S.blogs.slice(0, 3).map((x) => `<span>${photoBlog(x) ? photo(photoBlog(x)) : ""}</span>`).join("");
    return `<button class="blog-carte ${on ? "on" : ""}" style="--t: var(--${b ? TEINTES_BLOG[i % TEINTES_BLOG.length] : "carte"})"
      data-b="${h(b)}" onclick="${fn}(this.dataset.b)" aria-pressed="${on}">
      <span class="blog-avatar ${b ? "" : "pile"}">${avatar}</span>
      <span class="blog-texte"><b>${b ? h(b) : "Tous les blogs"}</b>${compact ? "" : `<small>${(b ? S.nbParBlog.get(b) : total).toLocaleString("fr")} recettes</small>`}</span>
    </button>`;
  };
  return `<div class="blogs-choix">${carte("", 0)}${S.blogs.map((b, i) => carte(b, i)).join("")}</div>`;
}
function blogRecettes(b) { if (b && S.filtres.cat && !categoriesDe(b).includes(S.filtres.cat)) S.filtres.cat = ""; filtrer("blog", b); }
function blogTirage(b) { majTirage("blog", b); }
function blogPlacard(b) { majPlacard("blog", b); }

async function charger() {
  await DB.ouvrir();
  const [rec, cats, fav, plan, crs, reg] = await Promise.all([
    DB.tous("recettes"), DB.get("kv", "categories"), DB.get("kv", "favoris"),
    DB.get("kv", "planning"), DB.get("kv", "courses"), DB.get("kv", "reglages"),
  ]);
  S.recettes = rec.sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
  S.parId = new Map(rec.map((r) => [r.id, r]));
  for (const r of rec) r.blog = blogDe(r);
  // un blog par fichier importé : { nom: { url, categories } } (ancien format : une simple liste de catégories)
  S.infosBlogs = Array.isArray(cats) || !cats ? (rec.length ? { [BLOG_HISTORIQUE]: { url: "https://www.lafeestephanie.com", categories: cats || [] } } : {}) : cats;
  const nb = new Map();
  for (const r of rec) nb.set(r.blog, (nb.get(r.blog) || 0) + 1);
  S.blogs = [...nb.keys()].sort((a, b) => nb.get(b) - nb.get(a));
  S.nbParBlog = nb;
  S.categories = [...new Set(S.blogs.flatMap((b) => (S.infosBlogs[b] || {}).categories || []))];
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
      const c = canon(nomCourses(i.quantite != null ? i.nom : (i.nom || i.texte)));
      if (c.cle && !vus.has(c.cle)) vus.set(c.cle, c.nom);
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
    /^[a-zà-ÿœæ]/i.test(f.nom) && !/[!?]|\betc\b|app[ée]tit/i.test(f.nom))
    .map((f) => {
      // "Feuilles de basilic" -> "Basilic", "Dizaine d'olives noires" -> "Olives noires"
      let nom = f.nom.replace(/\s*\*+$/, "").replace(/^(feuilles?|bouquets?|dizaines?|douzaines?|poign[ée]es?|portions?|verres?|gouttes?|tranches?|brins?|branches?|morceaux?|pinc[ée]es?) d(e |['’]\s*)/i, "");
      nom = nom[0].toUpperCase() + nom.slice(1);
      const c = canon(nom);
      return { ...f, nom: c.nom, cle: c.cle };
    })
    .filter((f) => !/http/i.test(f.nom) && !PAS_INGREDIENT.test(f.cle));
  // même ingrédient sous plusieurs noms : un seul choix, avec le total des recettes
  { const m = new Map(); for (const f of candidats.splice(0)) { const x = m.get(f.cle); if (x) x.n += f.n; else m.set(f.cle, { ...f }); }
    candidats.push(...[...m.values()].sort((a, b) => b.n - a.n)); }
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
    if (l && l.length < 60 && !l.some((x) => canon(x).cle === f.cle)) l.push(f.nom);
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
  ["Huiles", "🫒"], ["Boulangerie", "🥖"], ["Viandes, poissons et œufs", "🥩"], ["Surgelés", "❄️"], ["Autres", "🛍️"], ["Placard (à vérifier)", "🧂"],
];
const REGLES_RAYONS = [
  // cuisine indienne (Swasthi's Recipes)
  ["Herbes et épices", /^(piments? rouges?\b|etoiles? (de badiane|d'anis)|(brins?|filaments?) de macis|macis|(biryani|pav bhaji|korma|chole|sandwich|kitchen king) masala|sambar powder|poudre a sambar|cardamomes? noires?|kalonji|nigelle|kala namak|(morceaux? de )?kalpasi|fleurs? de pierre|marathi moggu|epices entieres|melange d'epices|herbes$)/],
  ["Fruits et légumes", /^(gombos?|tindoras?|drumsticks?|feuilles? de gongura|chayotes?|amla|feuilles? de methi)/],
  ["Pâtes, riz et céréales", /^(poha|aval\b|sabudana|perles? de tapioca|semiya|ble concasse|jowar|makhana)/],
  ["Farines, sucres et pâtisserie", /^(chakki atta|tutti frutti|ecorces? d'agrumes confites)/],
  ["Frais (tofu, yaourts, crèmes)", /^(mawa|khoya)/],
  ["Légumineuses", /^(doliques?|haricots? cornille)/],
  ["Condiments, sauces et conserves", /^(sev\b|papdis?|boondi|achar|chutney)/],
  ["Boulangerie", /^(pavs?|parathas?|parottas?)$/],
  ["Viandes, poissons et œufs", /^hauts? de cuisse/],
  ["Légumineuses", /^(rajma|kala chana|horse gram|kadala|haricots? a oeil noir|pois verts secs)/],
  ["Fruits et légumes", /^(lauki|karela|margose|papaye|dosakaya|igname|feuilles? de moringa|haricots? de guar|piments? a bajji)/],
  ["Fruits secs et graines", /^(coprah|chironji)/],
  ["Farines, sucres et pâtisserie", /^(ragi|poudre a custard)/],
  ["Herbes et épices", /badiane|\b[a-z]+ masala$|^(cinq-epices|kabab chini|fin brin de macis)/],
  ["Herbes et épices", /^(ase fetide|hing\b|kasuri methi|feuilles? de fenugrec|fenugrec|amchur|(meat |chaat |garam |sambar |rasam |chana )?masala\b|shahi jeera|cumin noir|anis etoile|badiane|(graines? d')?ajowan|ajwain|piments? (rouges? )?seches?|piments? du cachemire|eau de kewra|eau de rose)/],
  ["Fruits et légumes", /^(piments? verts?|feuilles? de curry|feuilles? de coriandre|feuilles? de menthe|petits? pois|pois$|gingembre\b(?!.*poudre)|pate d'ail et gingembre)/],
  ["Légumineuses", /^((toor|moong|chana|urad|masoor) dal|dal\b|lentilles? (toor|corail))/],
  ["Farines, sucres et pâtisserie", /^(besan|jaggery|gond|eno\b|farine de ble complete|atta\b|maida\b|suji|rava\b)/],
  ["Frais (tofu, yaourts, crèmes)", /^(paneer|ghee)/],
  ["Viandes, poissons et œufs", /^(mouton|keema|viande hachee)/],
  ["Placard (à vérifier)", /^(gros |fleur de )?sel\b|^poivre\b|^eau\b|^sel,? (et )?poivre/],
  ["Surgelés", /surgel/],
  ["Légumineuses", /^jus de pois chiche|aquafaba/],
  ["Frais (tofu, yaourts, crèmes)", /^(appenzeller|brocciu|burratina|faisselle|petits? suisses?|suisses?$|feuilles? de brick|brick|pate filo|filo|scamorza|fontina|morbier|abondance|fourme|manouri|brousse|bleu de|cream cheese|ghee)/],
  ["Herbes et épices", /^(herbes? (aromatique|melangee|sechee)|chili en poudre|poudre de cepe)/],
  ["Frais (tofu, yaourts, crèmes)", /^matieres? grasses?/],
  ["Fruits et légumes", /^(airelle|pousses? de soja|graines? de grenade|cepe|pleurote|chanterelle|girolle|chataigne|ciboule|cebette|nectarine|mesclun|haricots? plats?|broccolini|bok choy|pak choi|radicchio|trevise|trevisana|kaki|pomelo|feuille de chene|citronnelle)/],
  ["Pâtes, riz et céréales", /^(conchiglion|fregola|orzo|risoni|riso$|crozets?|ble$|ble type|bucatini|coquillettes?|granola|corn flakes|cereales|gruau)/],
  ["Farines, sucres et pâtisserie", /^(germes? de ble|gluten de ble|levain|caramels?|bonbons? caramel|melasse|poudre a lever|biscuits?|speculoos|nocciolata|pate a tartiner)/],
  ["Condiments, sauces et conserves", /^(gomasio|guacamole|tabasco|kimchi|pickles?|dukkah|zaatar)/],
  ["Fruits secs et graines", /^(pignons?( de pin)?|chips de (noix de )?coco|copeaux de (noix de )?coco)/],
  ["Placard (à vérifier)", /^(glacons?|eau$)/],
  ["Viandes, poissons et œufs", /^(?!.*(vegeta|vegan|bouillon|sauce|fond de|cube|cornes? de b|coeurs? de b|sans oeuf|lasagne|nouille|pate))(?:.*\b)?(poulet|dinde|boeuf|bœuf|veau|porc|agneau|canard|jambon|lardons?|bacon|chorizo|pancetta|prosciutto|coppa|speck|bresaola|guanciale|saucisses?|merguez|viande|steak hache|steaks?|faux[- ]filet|bavette|entrecote|rumsteck|nuggets?|batonnets? de poisson|escalope|filet mignon|saumon|cabillaud|thon|crevettes?|gambas|poissons?|truite|sardines?|maquereau|colin|lieu|dorade|loup|\bbar\b|moules?|saint[- ]jacques|anchois|calamars?|seiche|poulpe|haddock|merlu|oeufs?|œufs?|jaunes? d'(oeuf|œuf)|blancs? d'(oeuf|œuf))\b/],
  ["Huiles", /^(l')?huiles?\b/],
  ["Herbes et épices", /graines? de (moutarde|fenouil|cumin|coriandre|carvi)|noix de muscade|(ail|oignon|gingembre)\b.*\bpoudre|^(ail|oignon) seche/],
  ["Condiments, sauces et conserves", /pesto|tomates? (pelee|sechee|concassee)|concentre de tomate|lait de coco|creme de coco/],
  ["Herbes et épices", /muscade|\b(cumin|curry|curcuma|paprika|cannelle|piment|safran|cardamome|girofle|ras el hanout|garam|herbes de provence|herbes italiennes|origan|thym|romarin|sauge|laurier|basilic|persil|ciboulette|coriandre|menthe|aneth|estragon|marjolaine|sarriette|fenugrec|5 epices|cinq epices|quatre epices|zaatar|sumac|poivre|vanille|gingembre en poudre|ail en poudre|poudre d'ail|oignon seche|ail semoule|baies roses)\b/],
  ["Fruits secs et graines", /beurre de cacahuete|beurre d'arachide|puree d'(amande|arachide|oleagineux|noisette|cajou)|puree de (cajou|sesame|noisette)/],
  ["Condiments, sauces et conserves", /levure maltee|levure nutritionnelle|lait de coco|creme de coco|\bsauce\b|tamari|shoyu|vinaigre|moutarde|ketchup|capre|olive|cornichon|concentre|coulis|passata|pulpe|tomates? (pelee|sechee|concassee)|pesto|mayonnaise|harissa|miso|bouillon|\bnori\b|algue|tahin|cube|pate de curry|sriracha|confiture|bocal|en boite|conserve/],
  ["Farines, sucres et pâtisserie", /^(chocolat|cacao|sucre|pepites)/],
  ["Fruits et légumes", /^(gouttes de )?jus d['e] ?(citron|orange|lime|pamplemousse)/],
  ["Laits végétaux et boissons", /\blait\b|boisson|\bjus\b|\bvin\b|biere|\bcafe\b|\bthe\b|limonade|eau gazeuse|sirop de (menthe|grenadine)/],
  ["Farines, sucres et pâtisserie", /farine|fecule|maizena|amidon|levure|bicarbonate|sucre|cassonade|sirop|agave|erable|\bmiel\b|chocolat|cacao|agar|gelifiant|pepites|poudre d'amande|amande en poudre|noisette en poudre|chapelure|arome|colorant|praline/],
  ["Frais (tofu, yaourts, crèmes)", /tofu|tempeh|seitan|yaourt|yogourt|creme|margarine|beurre|fromage|feta|mozzarella|ricotta|parmesan|cheddar|provolone|comte|emmental|gruyere|chevre|burrata|halloumi|roquefort|gorgonzola|pecorino|mascarpone|cheese|beaufort|mimolette|\bbrie\b|camembert|reblochon|raclette|tomme|babeurre|lait ribot|pate (feuilletee|brisee|sablee|a pizza)|skyr|kefir|steak vegetal|saucisse/],
  ["Pâtes, riz et céréales", /\bpates?\b|spaghetti|penne|trofie|orecchiette|lasagne|tagliatelle|fusilli|linguine|rigatoni|farfalle|conchiglie|paccheri|macaroni|gnocchi|\briz\b|quinoa|boulgour|semoule|couscous|polenta|flocons|avoine|sarrasin|millet|\borge\b|epeautre|vermicelle|nouille|ramen|udon|soba|freekeh|amarante/],
  ["Légumineuses", /pois chiche|lentille|haricots? (rouge|blanc|noir|azuki|cannellini|borlotti|mungo|pinto)|azuki|\bfeves?\b|pois casse|edamame|lupin|graines? de soja|soja texture|proteines de soja/],
  ["Fruits secs et graines", /amande|noisette|\bnoix\b|cajou|pistache|cacahuete|arachide|\bpignon|graine|sesame|chia|\blin\b|tournesol|raisins? secs?|\bdattes?\b|abricots? secs?|figues? seches?|noix de coco|coco rape|cranberr|oleagineu/],
  ["Fruits et légumes", /tomate|oignon|\bail\b|echalote|carotte|courgette|aubergine|poivron|\bchou|brocoli|epinard|salade|laitue|roquette|mache|concombre|pomme de terre|pommes de terre|patate|courge|potiron|butternut|potimarron|champignon|poireau|celeri|fenouil|artichaut|asperge|haricots? verts?|petits? pois|betterave|radis|navet|panais|avocat|citron|orange|pomme|poire|banane|fraise|framboise|myrtille|ananas|kiwi|mangue|peche|abricot|cerise|raisin|figue|melon|pasteque|gingembre|blette|endive|\bmais\b|cime di rape|kale|pamplemousse|grenade|mandarine|clementine|cresson|topinambour|patisson|piment frais|jeune pousse|legume|fruit|herbes fraiches|rhubarbe|coing|prune|mure|cassis|groseille|chou-fleur|bettes?/],
  ["Boulangerie", /\bpains?\b|\bbuns?\b|baguette|\bmie\b|galettes? de riz|feuilles? de riz|tortilla|wrap|piadin|pita|focaccia|brioche/],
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
  let n = String(nom || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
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

/* ====================================================================== synonymes d'ingrédients
   [motif sur la clé (cleNom), nom commun, portée] — portée "partout" : même produit (liste de courses comprise) ;
   "placard" : interchangeables pour savoir si on peut faire une recette, mais achetés séparément. */
const SYNONYMES = [
  [/^(ail (seche |semoule|granule|en semoule)|ail seche$|poudre d'ail)|^ail (seche )?en poudre/, "Ail en poudre", "partout"],
  [/^(oignon seche|poudre d'oignon|oignon (seche )?en (poudre|paillette))/, "Oignon en poudre", "partout"],
  [/^(cebette|ciboule|oignon nouveau|oignon vert|oignon de printemps)/, "Oignons nouveaux", "partout"],
  [/^(cacao amer|cacao en poudre|cacao non sucre|poudre de cacao|cacao$)/, "Cacao en poudre", "partout"],
  [/^(fecule de mai|maizena|fleur de mai|amidon de mai|fecule$)/, "Fécule de maïs", "partout"],
  [/^(beurre de cacahuete|beurre d'arachide|puree d'arachide|puree de cacahuete|pate d'arachide)/, "Beurre de cacahuète", "partout"],
  [/^(arachide|cacahuete)/, "Cacahuètes", "partout"],
  [/^(cerneau de noi|noi$|noi de grenoble)/, "Noix", "partout"],
  [/^(eclat de pistache|pistache)/, "Pistaches", "partout"],
  [/^(puree de sesame|tahini|tahin|creme de sesame)/, "Purée de sésame (tahini)", "partout"],
  [/^(graine de sesame|sesame$|sesame (blanc|noir|dore|grille))/, "Graines de sésame", "partout"],
  [/^(pate de miso|miso)/, "Miso", "partout"],
  [/^sauce (barbecue|bbq)|^barbecue sauce/, "Sauce barbecue", "partout"],
  [/^(sauce )?sriracha/, "Sriracha", "partout"],
  [/^(sauce soja|sauce tamari|tamari|shoyu|sauce shoyu)(?! sucree)/, "Sauce soja (ou tamari)", "partout"],
  [/^(extrait de vanille|vanille|gousse de vanille|arome vanille|poudre de vanille)/, "Vanille", "partout"],
  [/^(boule de burrata|burratina|burrata)/, "Burrata", "partout"],
  [/^(noisette de beurre|noi de beurre|beurre (doux|demi[- ]sel|sale|fondu|mou|ramolli)|beurre$)/, "Beurre", "partout"],
  [/^(noisette de margarine|margarine)/, "Margarine", "partout"],
  [/^(blanc d'oeuf|jaune d'oeuf|oeuf)/, "Œufs", "partout"],
  [/^(gamba|crevette)/, "Crevettes", "partout"],
  [/^(filet de poulet|blanc de poulet|escalope de poulet|aiguillette de poulet|poulet$)/, "Poulet", "partout"],
  [/^(pave de saumon|filet de saumon|saumon$|saumon frai)/, "Saumon", "partout"],
  [/^(tomate pelee|tomate concassee|pulpe de tomate|tomate en conserve|conserve de tomate|boite de tomate|tomate en boite|chair de tomate|bocal de tomate)/, "Tomates en conserve", "partout"],
  [/^(tomate sechee|tomate seche)/, "Tomates séchées", "partout"],
  [/^(pois? chiche|conserve de pois? chiche|bocal de pois? chiche|boite de pois? chiche)/, "Pois chiches", "placard"],
  [/^(gnocchi)/, "Gnocchi", "partout"],
  [/^(lasagne)/, "Lasagnes", "partout"],
  [/^(edamame)/, "Edamame", "placard"],
  [/^(epinard|pousse d'epinard)/, "Épinards", "placard"],
  [/^(petit poi|poi surgele|poi ecosse|poi frai|poi$)/, "Petits pois", "placard"],
  [/^(salade verte|laitue|mesclun|feuille de salade|salade$)/, "Salade verte", "placard"],
  [/^(tomate cerise|tomate datterini|tomate grappe|tomate$)/, "Tomates", "placard"],
  [/^(cumin|graine de cumin)/, "Cumin", "placard"],
  [/^(gousse d'ail|ail$|ail frai|tete d'ail)/, "Ail", "placard"],
  [/^levain/, "Levain", "partout"],
  [/^granola/, "Granola", "placard"],
  [/^(herbe aromatique|herbe melangee|herbe sechee|herbe fraiche|herbe$)/, "Herbes aromatiques", "placard"],
  [/^(graine de grenade|grenade)/, "Grenade", "placard"],
  [/^(flocon d'avoine|avoine)/, "Flocons d'avoine", "partout"],
];
const _canon = new Map();
/* clé commune d'un ingrédient (pour « Avec ce que j'ai » si placard=true, sinon pour la liste de courses) */
function canon(nom, placard = true) {
  const c = cleNom(nom).replace(/-/g, " "), k = c + (placard ? "|p" : "|c");
  if (_canon.has(k)) return _canon.get(k);
  const s = SYNONYMES.find(([re, , portee]) => (placard || portee === "partout") && re.test(c));
  const res = s ? { cle: cleNom(s[1]).replace(/-/g, " "), nom: s[1] } : { cle: c, nom };
  _canon.set(k, res);
  return res;
}
// intitulés lus comme des ingrédients (« Pour la sauce », « Variante »…) : jamais proposés dans les listes de choix
const PAS_INGREDIENT = /^(pour |preparation|variante|melange$|melange d'epice|filet$|sauces?$|epices?$|herbes?$|legumineuses?$|graines?$|legumes?$|pousses?$|ble$|soja$|suisses?$|garniture|au choix|gros$|boule$|carre$|cereales?$|glacon|recipient|infusion)/;

/* ====================================================================== filtres et tirage */
function correspond(r, f) {
  if (f.blog && r.blog !== f.blog) return false;
  if (f.cats && f.cats.length && !r.categories_index.some((c) => f.cats.includes(c))) return false;
  if (f.cat && !r.categories_index.includes(f.cat)) return false;
  if (f.tempsMax && !(r.temps_total_min != null && r.temps_total_min <= f.tempsMax)) return false;
  if (f.favoris && !S.favoris.has(r.id)) return false;
  if (f.avec && !norm(f.avec).split(",").map((x) => x.trim()).filter(Boolean).every((x) => r._ing.includes(x))) return false;
  if (f.ing && !norm(f.ing).split(",").map((x) => x.trim()).filter(Boolean).every((x) => r._ing.includes(x))) return false;
  if (f.sans && norm(f.sans).split(",").map((x) => x.trim()).filter(Boolean).some((x) => r._ing.includes(x))) return false;
  if (f.q && !norm(f.q).split(/\s+/).every((m) => r._q.includes(m))) return false;
  if (f.saison && !saisonRecette(r).ok) return false;
  if ((f.nutri && f.nutri.length) || f.kcalMax) {
    const n = nutriRecette(r);
    if (!n || !n.fiable) return false;
    for (const k of f.nutri || []) if (!n.reperes[k]) return false;
    if (f.kcalMax && !(n.portion && n.portion[0] <= f.kcalMax)) return false;
  }
  return true;
}

/* ====================================================================== saison (calendrier ADEME, voir saison.js) */
const MOIS_LONG = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
// surgelé, en boîte, séché, jus… : disponible toute l'année, pas jugé
const HORS_FRAIS = /surgel|congel|conserve|en boite|boite de|bocal|\bsech|\bsecs?\b|deshydrat|lyophil|confit|\bjus\b|coulis|concentre|compote|confiture|marmelade|sirop|en poudre|pelee|concasse|pulpe|passata|sauce tomate|puree de|appertis|au naturel|creme de|liqueur/;
function moisCourant() { return new Date().getMonth() + 1; }
function periode(mois) {
  // mois consécutifs (en tenant compte du passage décembre -> janvier) : « juin à septembre »
  if (mois.length >= 12) return "toute l'année";
  const debut = mois.find((m) => !mois.includes(m === 1 ? 12 : m - 1));
  const fin = mois.find((m) => !mois.includes(m === 12 ? 1 : m + 1));
  if (mois.length && debut && fin && mois.length === ((fin - debut + 12) % 12) + 1) return debut === fin ? MOIS_LONG[debut - 1] : `${MOIS_LONG[debut - 1]} à ${MOIS_LONG[fin - 1]}`;
  return mois.map((m) => MOIS_LONG[m - 1]).join(", ");
}
/* {produits: [{nom, slug, ok}], hors: [...], ok} pour le mois donné ; ok = au moins un produit frais suivi, tous de saison */
function saisonRecette(r, mois = moisCourant()) {
  if (r._saison && r._saison.mois === mois) return r._saison;
  const vus = new Map();
  for (const i of r.ingredients) {
    if (i.facultatif) continue;
    const brut = i.quantite != null ? i.nom : (i.nom || i.texte);
    const nc = nomCourses(brut), cle = cleNom(nc);
    if (!cle || PHRASE.test(nc) || /^zeste/.test(norm(i.unite || ""))) continue;
    if (HORS_FRAIS.test(norm((i.texte || "") + " " + (brut || "")))) continue;
    const regle = REGLES_SAISON.find(([m]) => m.test(cle));
    if (!regle || vus.has(regle[1])) continue;
    const [nom, ms] = SAISON[regle[1]];
    vus.set(regle[1], { nom: nc, produit: nom, slug: regle[1], mois: ms, ok: ms.includes(mois) });
  }
  const produits = [...vus.values()], hors = produits.filter((p) => !p.ok);
  return (r._saison = { mois, produits, hors, ok: produits.length > 0 && !hors.length });
}

/* filtres nutritionnels (communs à Recettes et Tirage) */
const REPERES = [["proteines", "💪 Riche en protéines"], ["fibres", "🌾 Riche en fibres"], ["sucres", "🍬 Peu de sucres"], ["glucides", "🍞 Pauvre en glucides"]];
function filtresNutri(f, basculer, choisirKcal) {
  return `<button class="puce ${f.saison ? "on" : ""}" onclick="${basculer}('saison')">🍂 De saison</button>${REPERES.map(([k, l]) => `<button class="puce ${(f.nutri || []).includes(k) ? "on" : ""}" onclick="${basculer}('${k}')">${l}</button>`).join("")}
    <select class="puce-select ${f.kcalMax ? "on" : ""}" onchange="${choisirKcal}(+this.value)">
      ${[[0, "🔥 Calories : toutes"], [400, "🔥 Moins de 400 kcal"], [600, "🔥 Moins de 600 kcal"], [800, "🔥 Moins de 800 kcal"]]
        .map(([v, l]) => `<option value="${v}" ${v === (f.kcalMax || 0) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
}
function basculerNutri(k) { if (k === "saison") return filtrer("saison", !S.filtres.saison); const l = S.filtres.nutri || (S.filtres.nutri = []), i = l.indexOf(k); if (i >= 0) l.splice(i, 1); else l.push(k); filtrer("nutri", l); }
async function basculerNutriTirage(k) { if (k === "saison") return majTirage("saison", !S.reglages.tirage.saison); const t = S.reglages.tirage, l = t.nutri || (t.nutri = []), i = l.indexOf(k); if (i >= 0) l.splice(i, 1); else l.push(k); await sauver("reglages"); rafraichir(); }
function kcalRecettes(v) { filtrer("kcalMax", v); }
function kcalTirage(v) { majTirage("kcalMax", v); }
function basculerNutriPlacard(k) {
  const p = S.reglages.placard;
  if (k === "saison") return majPlacard("saison", !p.saison);
  const l = (p.nutri || []).slice(), i = l.indexOf(k); if (i >= 0) l.splice(i, 1); else l.push(k);
  majPlacard("nutri", l);
}
function kcalPlacard(v) { majPlacard("kcalMax", v); }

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
  return { cats, tempsMax: t.tempsMax, favoris: t.favoris, avec: t.avec, sans: t.sans, nutri: t.nutri, kcalMax: t.kcalMax, saison: t.saison, blog: t.blog };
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
  gererEcran();
  const catOn = $(".cat-rond.on"); if (catOn && catOn.previousElementSibling) catOn.parentNode.scrollLeft = catOn.offsetLeft - 120;
  $("#vue").scrollTop = 0;
  window.scrollTo(0, 0);
  if (v.apres) v.apres();
  brancherPhotos($("#vue"));
}
function rafraichir() { const y = window.scrollY; aller(vueCourante); window.scrollTo(0, y); }

function ecranAccueilVide() {
  return `<section class="carte vide-accueil">
    <p class="slogan"><span style="background:var(--lilas)">Planifier</span><span style="background:var(--peche)">sa semaine</span>
      <span style="background:var(--citron)">sans</span><span style="background:var(--ciel)">se prendre la tête</span></p>
    <h2>Bienvenue 👋</h2>
    <p>Pour commencer, importez le fichier de recettes <b>recettes-fee-stephanie.json</b>.
    Il ne sera demandé qu'une seule fois : ensuite tout reste sur votre téléphone, même hors connexion.</p>
    <label class="bouton principal">📥 Importer le fichier de recettes
      <input type="file" accept=".json,application/json" hidden onchange="importerRecettes(this.files[0])"></label>
  </section>`;
}

/* ---------------------------------------------------------------------- Semaine */
/* ====================================================================== valeurs nutritionnelles (estimation) */
/* Poids par défaut des unités quand la règle de l'aliment n'en donne pas (en g, ou en ml pour les liquides) */
const UNITES_G = { pincee: 0.4, gousse: 5, verre: 200, bol: 250, "tasse a cafe": 100, tasse: 240, filet: 5, zeste: 2, bouquet: 25,
  botte: 150, branche: 3, brin: 1, poignee: 30, feuille: 1, tranche: 30, morceau: 15, sachet: 10, bloc: 250, cube: 10, cm: 5,
  paquet: 250, tete: 300, pot: 125, boite: 240, barquette: 250, brique: 200, rouleau: 230, goutte: 0.05, noisette: 5, carre: 5 };
const VOLUMES = { ml: 1, cl: 10, dl: 100, l: 1000 };
const SANS_IMPORTANCE = /^(sel|poivre|eau|fleur de sel|herbe|persil|coriandre|ciboulette|basilic|menthe|aneth|thym|romarin|laurier|origan|epice|piment|muscade|cannelle|cumin|curcuma|paprika|zeste|glacon|levure chimique|bicarbonate|garniture|decoration)/;

function regleNutri(cle) {
  for (const r of REGLES_NUTRI) if (r[0].test(cle)) return r;
  // "morceau de gingembre", "feuille de basilic" : on retire le contenant
  const sans = cle.replace(/^(feuille|brin|branche|bouquet|tranche|morceau|botte|poignee|tige|cube|filet|pincee|goutte|grain|quartier|rondelle|dizaine|douzaine|petit|gros|grosse|belle|demi) (de |d')?/, "");
  if (sans !== cle) for (const r of REGLES_NUTRI) if (r[0].test(sans)) return r;
  return null;
}

/* grammes d'un ingrédient, ou null si on ne sait pas convertir */
function grammes(q, unite, regle, cle) {
  const [, , piece, cs, u] = regle;
  const k = norm(unite || "").replace(/\./g, "").replace(/\s+/g, " ").trim();
  const densite = /^huile/.test(cle) ? 0.92 : /^(sirop|melasse|agave)/.test(cle) ? 1.35 : 1;
  if (!k) return piece != null ? q * piece : null;
  if (k === "g") return q;
  if (k === "kg") return q * 1000;
  if (k === "mg") return q / 1000;
  // en ml : la densité se déduit du poids d'une c. à s. (15 ml) quand on le connaît (farine, fromage râpé…)
  if (VOLUMES[k]) return q * VOLUMES[k] * (cs != null ? cs / 15 : densite);
  if (k === "c a s" || k === "cas" || k === "cs") return q * (cs ?? 15 * densite);
  if (k === "c a c" || k === "cac" || k === "cc") return q * (cs ?? 15 * densite) / 3;
  const cleU = k.replace(/s$/, "").replace(/^boite$/, "boite");
  if (u[cleU] != null) return q * u[cleU];
  if (cleU === "tasse" || cleU === "verre" || cleU === "bol" || cleU === "tasse a cafe") return q * UNITES_G[cleU] * densite;
  if (UNITES_G[cleU] != null) return q * UNITES_G[cleU];
  return null;
}

/* estimation pour une recette entière, puis par portion (mémorisée) */
function nutriRecette(r) {
  if (r._nutri !== undefined) return r._nutri;
  const tot = [0, 0, 0, 0, 0, 0, 0];   // kcal, prot, gluc, sucres, lip, fib, sel
  let poids = 0, lignes = 0, comptees = 0;
  const manquants = [], details = [];
  for (const i of r.ingredients) {
    if (i.facultatif) continue;
    let brut = i.quantite != null ? i.nom : (i.nom || i.texte), unite = i.unite;
    const g = !unite && /^(?:petites? |grosses? |belles? )?gousses? d['’]\s*(.*)$/i.exec(brut || "");
    if (g) { brut = g[1]; unite = "gousse"; }
    let cle = cleNom(nomCourses(brut));
    if (!cle || PHRASE.test(nomCourses(brut))) continue;
    // « vingtaine de tomates cerises », « verre de vin », « bouquet de persil » : la quantité ou l'unité est dans le nom
    let mult = 1;
    const nb = /^(?:une? )?(dizaine|douzaine|quinzaine|vingtaine|trentaine)s? (?:de |d')/.exec(norm(brut || ""));
    if (nb) { mult = { dizaine: 10, douzaine: 12, quinzaine: 15, vingtaine: 20, trentaine: 30 }[nb[1]]; cle = cleNom(nomCourses(norm(brut).slice(nb[0].length))); }
    const pre = /^(verre|bouquet|boite|cuillere|tasse a cafe|tasse|pincee|toute petite pincee|poignee|brin|branche|bol|sachet|cube|bloc|pot|botte|tranche|portion|recipient) (?:de |d')/.exec(cle);
    if (pre && !unite) {
      unite = { cuillere: "c. à s.", "toute petite pincee": "pincée", portion: "", recipient: "" }[pre[1]] ?? pre[1];
      cle = cle.slice(pre[0].length);
    }
    const regle = regleNutri(cle);
    const fixe = regle && regle[4]._fixe;
    if (i.quantite == null && !fixe) {
      if (!SANS_IMPORTANCE.test(cle)) manquants.push(nomCourses(brut) + " (quantité non indiquée)");
      continue;
    }
    lignes++;
    if (!regle) { manquants.push(nomCourses(brut)); continue; }
    const q = (i.quantite == null ? 1 : i.quantite_max ? (i.quantite + i.quantite_max) / 2 : i.quantite) * mult;
    let gr = fixe || grammes(q, unite, regle, cle);
    if (gr == null) { manquants.push(`${nomCourses(brut)} (${unite || "pièce"} : poids inconnu)`); continue; }
    // « 500 l de lait » : unité mal lue sur le site, c'étaient des ml (ou des g)
    if (gr > 5000 && /^(l|kg)$/.test(norm(unite || ""))) gr /= 1000;
    let note = "";
    // « 1 kg de fèves en cosse » : environ un quart est comestible
    if (/en cosse|non ecosse|avec cosse/.test(norm(i.texte || "")) && /^(feve|petit poi|poi\b|haricot)/.test(cle)) { gr *= 0.25; note = " (écossé ~25 %)"; }
    // huile de friture : seule une petite partie est absorbée
    if (/^huile/.test(cle) && (gr > 250 || /friture|frire|bain d'huile/.test(norm(i.texte || "")))) { gr *= 0.1; note = " (friture : ~10 % compté)"; }
    comptees++;
    let code = regle[1];
    // blog non végan : « lait », « crème », « beurre », « yaourt » sont des produits laitiers
    if (regle[4]._animal && !BLOGS_VEGANS.has(r.blog)) code = regle[4]._animal;
    const txt = norm(i.texte || brut);
    if (/\b(cuit|cuite|cuits|cuites|en boite|en conserve|egoutte|egouttes|precuit)/.test(txt) && regle[4].cuit) code = regle[4].cuit;
    else if (/\b(sec|secs|seche|seches|a faire tremper|trempes?)\b/.test(txt) && regle[4].sec) code = regle[4].sec;
    const uk = norm(unite || "").replace(/s$/, "");
    if (uk === "zeste" && regle[4]._zeste_code) code = regle[4]._zeste_code;
    if (uk === "cube" && regle[4]._cube_code) code = regle[4]._cube_code;
    poids += gr;
    details.push({ nom: nomCourses(brut) + note, g: Math.round(gr), aliment: code ? CIQUAL[code][0] : "sans apport" });
    if (!code) continue;
    const v = CIQUAL[code];
    for (let k = 0; k < 7; k++) tot[k] += v[k + 1] * gr / 100;
  }
  // « pour 4 personnes » → par portion ; « pour 25 boulettes » → par pièce ; « 1 moule » → recette entière
  const pt = norm(r.portions_texte || "");
  const parPersonne = !!r.portions && (/personne|portion|\bparts?\b|assiette|\bbols?\b|burger|sandwich|wrap/.test(pt) || /^(personnes\s*:\s*)?[\d\s,.-]+$/.test(pt));
  const piece = !!r.portions && !parPersonne && /(?:pour|personnes\s*:)\s*(?:environ\s*)?[\d,.-]+\s*([a-zà-ÿ]+(?: [a-zà-ÿ]+)?)/.exec(pt);
  const res = lignes ? {
    total: tot, poids, lignes, comptees, manquants, details,
    fiable: comptees / lignes >= 0.8 && comptees >= 2,
    portion: parPersonne ? tot.map((x) => x / r.portions) : null,
    piece: piece && !/^(moule|pot|plaque|terrine|cake|gateau|tarte|grand|petit|grande|petite|bocal)/.test(piece[1])
      ? { n: r.portions, nom: piece[1], valeurs: tot.map((x) => x / r.portions) } : null,
  } : null;
  // repères (mentions nutritionnelles européennes, adaptées) ; null si non calculable
  if (res && res.fiable) {
    const [kcal, prot, gluc, sucres, , fib] = tot;
    res.reperes = {
      proteines: kcal > 0 && prot * 4 / kcal >= 0.2,               // ≥ 20 % des calories
      fibres: kcal > 0 && fib / kcal * 100 >= 3,                   // ≥ 3 g pour 100 kcal
      sucres: poids > 0 && sucres / poids * 100 <= 5,              // ≤ 5 g pour 100 g
      glucides: res.portion ? res.portion[2] <= 20 : null,         // ≤ 20 g par portion
    };
  }
  return (r._nutri = res);
}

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
      <div class="sous">${r.temps_total_min != null ? `<span class="pill lilas">🕒 ${dureeLisible(r.temps_total_min)}</span>` : ""}</div></div>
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
    const puces = (sel, groupe) => categoriesDe(t.blog).map((c) =>
      `<button class="puce ${sel.includes(c) ? "on" : ""}" onclick="basculerCat('${groupe}', this.dataset.c)" data-c="${h(c)}">${h(c)}</button>`).join("");
    const nbMidi = S.recettes.filter((r) => r.ingredients.length && correspond(r, filtreTirage("midi"))).length;
    const nbSoir = S.recettes.filter((r) => r.ingredients.length && correspond(r, filtreTirage("soir"))).length;
    return `
    ${S.blogs.length > 1 ? `<section class="carte"><h2>Blog</h2>${choixBlog(t.blog, "blogTirage")}</section>` : ""}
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
      <h4>Saison et nutrition <small>(nutrition : estimations par portion)</small></h4>
      <div class="puces">${filtresNutri(t, "basculerNutriTirage", "kcalTirage")}</div>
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

/* une photo par catégorie : la première recette de la catégorie */
let photoCats = null;
function ronds(cat) {
  if (!photoCats) {
    photoCats = new Map();
    // une photo différente pour chaque catégorie quand c'est possible
    const prises = new Set();
    for (const c of S.categories) {
      const r = S.recettes.find((x) => x.ingredients.length && x.categories_index.includes(c) && !prises.has(x.id))
        || S.recettes.find((x) => x.categories_index.includes(c));
      if (r) { photoCats.set(c, r.id); prises.add(r.id); }
    }
  }
  const rond = (c, contenu, lib) => `<button class="cat-rond ${c === cat ? "on" : ""}" onclick="filtrer('cat', '${h(c)}'); window.scrollTo(0, 0)">
    <span class="rond-img">${contenu}</span><span class="lib">${h(lib)}</span></button>`;
  return rond("", "📖", "Toutes") + categoriesDe(S.filtres.blog).map((c) => rond(c, photoCats.has(c) ? photo(photoCats.get(c)) : "🍽", c)).join("");
}

function vueToutes() {
    const f = S.filtres;
    const liste = S.recettes.filter((r) => correspond(r, f));
    return `${choixBlog(f.blog, "blogRecettes")}
      <div class="cats-rond">${ronds(f.cat)}</div>
      <div class="recherche">
        <input id="q" type="search" placeholder="Rechercher une recette…" value="${h(f.q)}" oninput="filtrer('q', this.value)">
        <div class="filtres trois">
          <select onchange="filtrer('tempsMax', +this.value)">${optionsTemps(f.tempsMax).replace("Peu importe", "Tout temps")}</select>
          <input type="search" placeholder="Ingrédient" value="${h(f.ing)}" onchange="filtrer('ing', this.value)">
          <button class="puce ${f.favoris ? "on" : ""}" onclick="filtrer('favoris', ${!f.favoris})">★ Favoris</button>
        </div>
        <div class="puces-ligne">${filtresNutri(f, "basculerNutri", "kcalRecettes")}</div>
      </div>
      <h2 class="grand-titre">${liste.length} recette${liste.length > 1 ? "s" : ""}${f.cat ? ` <small>${h(f.cat)}</small>` : ""}</h2>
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
  const termes = p.items.map((x) => canon(x).cle).filter(Boolean);
  if (!termes.length) return [];
  const res = [];
  for (const r of S.recettes) {
    if (!r._besoins.length) continue;
    if (p.cat && !r.categories_index.includes(p.cat)) continue;
    if (!correspond(r, { nutri: p.nutri, kcalMax: p.kcalMax, saison: p.saison, blog: p.blog })) continue;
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
  const cles = new Set(p.items.map((x) => canon(x).cle));
  const parCategorie = RAYONS.filter(([r]) => !r.startsWith("Placard") && (S.parRayon.get(r) || []).length).map(([r, e]) => {
    const l = S.parRayon.get(r);
    const n = l.filter((x) => cles.has(canon(x).cle)).length;
    return `<details ${S.placardOuvert.has(r) ? "open" : ""} ontoggle="basculerOuvert(this, '${h(r)}')">
      <summary>${e} ${h(r)}${n ? ` <span class="compte">${n}</span>` : ""}</summary>
      <div class="puces">${l.map((x) => `<button class="puce ${cles.has(canon(x).cle) ? "on" : ""}" data-n="${h(x)}" onclick="basculerPlacard(this.dataset.n)">${h(x)}</button>`).join("")}</div>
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
          ${categoriesDe(p.blog).map((c) => `<option ${c === p.cat ? "selected" : ""}>${h(c)}</option>`).join("")}</select>
        <select onchange="majPlacard('manqueMax', +this.value)">
          ${[[0, "Rien ne manque"], [1, "Il manque 1 ingrédient au plus"], [2, "2 au plus"], [3, "3 au plus"], [5, "5 au plus"], [-1, "Peu importe"]]
            .map(([v, l]) => `<option value="${v}" ${v === p.manqueMax ? "selected" : ""}>${l}</option>`).join("")}</select>
      </div>
      <div class="puces-ligne">${filtresNutri(p, "basculerNutriPlacard", "kcalPlacard")}</div>
      ${choixBlog(p.blog, "blogPlacard")}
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
    if (!p.items.some((y) => canon(y).cle === canon(x).cle)) p.items.push(x);
  }
  VUES.recettes._focusPlacard = true;
  await sauver("reglages"); rafraichir();
}
async function basculerPlacard(nom) {
  const p = S.reglages.placard, c = canon(nom).cle;
  const i = p.items.findIndex((x) => canon(x).cle === c);
  if (i >= 0) p.items.splice(i, 1); else p.items.push(nom);
  await sauver("reglages"); rafraichir();
}
function basculerOuvert(el, r) { if (el.open) S.placardOuvert.add(r); else S.placardOuvert.delete(r); }
async function retirerPlacard(i) { S.reglages.placard.items.splice(i, 1); await sauver("reglages"); rafraichir(); }
async function viderPlacard() { if (!confirm("Effacer tous vos ingrédients ?")) return; S.reglages.placard.items = []; await sauver("reglages"); rafraichir(); }
async function majPlacard(k, v) { S.reglages.placard[k] = v; limiteListe = 40; await sauver("reglages"); rafraichir(); }

const TEINTES = ["lilas", "peche", "rose", "ciel", "citron"];
function teinte(id) { let n = 0; for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0; return TEINTES[n % TEINTES.length]; }

function carteRecette(r, extra = "") {
  const fav = S.favoris.has(r.id);
  const nbIng = r.ingredients.filter((i) => !i.facultatif).length;
  return `<div class="carte-recette" onclick="${S.choix ? `choisirRecette('${h(r.id)}')` : `ouvrirRecette('${h(r.id)}')`}">
    <div class="visuel" style="--teinte: var(--${teinte(r.id)})">${photo(r.id)}
      ${r.categories_index[0] ? `<span class="tag-coin">🍴 ${h(r.categories_index[0])}</span>` : ""}
      ${fav ? `<span class="badge-fav">★</span>` : ""}</div>
    <div class="titre-recette">${h(r.titre)}</div>
    ${S.blogs.length > 1 ? `<div class="source-blog">${h(r.blog)}</div>` : ""}
    <div class="pills">${r.temps_total_min != null ? `<span class="pill lilas">🕒 ${dureeLisible(r.temps_total_min)}</span>` : ""}
      ${nbIng ? `<span class="pill peche">🥕 ${nbIng} ingrédient${nbIng > 1 ? "s" : ""}</span>` : ""}
      ${r.portions ? `<span class="pill citron">👤 ${r.portions}</span>` : ""}</div>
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
  $("#feuille-contenu").className = "";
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
    ings += `<li>${q ? `<b>${h(q)}</b> ` : ""}${h(q ? i.nom : i.texte || i.nom)}${i.facultatif && !/facultati/i.test(q ? i.nom : i.texte || i.nom) ? " <i>(facultatif)</i>" : ""}</li>`;
  }
  const temps = [["Préparation", r.temps_preparation_min], ["Cuisson", r.temps_cuisson_min], ["Repos", r.temps_repos_min]]
    .filter(([, v]) => v != null).map(([l, v]) => `${l} ${dureeLisible(v)}`).join(" · ");
  const nbIng = r.ingredients.filter((i) => !i.facultatif).length;
  const infos = [["préparation", r.temps_preparation_min], ["cuisson", r.temps_cuisson_min], ["repos", r.temps_repos_min]].filter(([, v]) => v != null)
    .map(([l, v]) => [l, dureeLisible(v)]);
  if (!infos.length && r.temps_total_min != null) infos.push(["temps total", dureeLisible(r.temps_total_min)]);
  infos.push(["ingrédients", nbIng || "–"]);
  ouvrirFeuille(`
    ${photo(r.id, "grande")}
    <h2>${h(r.titre)}</h2>
    <p class="sous">${h([...r.categories_index, ...(S.blogs.length > 1 ? [r.blog] : [])].join(" · "))}</p>
    ${r.traduit ? `<p class="avertissement">Traduit de l'anglais (titre d'origine : « ${h(r.titre_original)} »), mesures converties en grammes, ml et °C. En cas de doute, vérifiez sur le site.</p>` : ""}
    <div class="infos" style="grid-template-columns: repeat(${Math.min(infos.length, 4)}, 1fr)">${infos.slice(0, 4).map(([l, v]) => `<div><small>${l}</small><b>${h(v)}</b></div>`).join("")}</div>
    ${!temps && r.temps_texte.length ? `<p class="sous">${h(r.temps_texte.join(" · "))}</p>` : ""}
    <div class="actions">
      <button class="bouton ${fav ? "on" : ""}" onclick="basculerFavori('${h(r.id)}')">${fav ? "★ Favori" : "☆ Favori"}</button>
      ${cleCreneau ? "" : `<button class="bouton principal" onclick="ajouterAuPlanning('${h(r.id)}')">📅 Planifier</button>`}
    </div>
    ${ligneSaison(r)}
    <button class="bouton bouton-nutri" onclick="basculerNutriFiche('${h(r.id)}')">📊 Valeurs nutritionnelles</button>
    <div id="nutri-fiche"></div>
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
    <p><a href="${h(r.url)}" target="_blank" rel="noopener">Voir la recette sur le site de ${h(r.blog)} ↗</a></p>`);
  $("#feuille-contenu").classList.add("fiche-recette");
}
function ligneSaison(r) {
  const z = saisonRecette(r), m = MOIS_LONG[z.mois - 1];
  if (!z.produits.length) return "";
  if (z.ok) return `<p class="saison ok">🍂 De saison en ${m} : ${h(z.produits.map((p) => p.produit.toLowerCase()).join(", "))}</p>`;
  return `<p class="saison">🗓️ Pas de saison en ${m} : ${h(z.hors.map((p) => `${p.produit.toLowerCase()} (${periode(p.mois)})`).join(", "))}</p>`;
}
function fmtN(x, u) {
  if (u === "kcal") return Math.round(x) + " kcal";
  return (x >= 10 ? Math.round(x) : x >= 1 ? Math.round(x * 10) / 10 : Math.round(x * 100) / 100).toString().replace(".", ",") + " g";
}
function basculerNutriFiche(id) {
  const zone = $("#nutri-fiche");
  if (zone.innerHTML) { zone.innerHTML = ""; return; }
  const r = S.parId.get(id), n = nutriRecette(r);
  if (!n) { zone.innerHTML = `<p class="sous">Pas d'ingrédients lisibles pour cette recette.</p>`; return; }
  const manq = n.manquants.length ? `<p class="sous">Non comptés : ${h(n.manquants.join(" · "))}</p>` : "";
  if (!n.fiable) {
    zone.innerHTML = `<div class="nutri"><p><b>Estimation impossible</b> : seulement ${n.comptees} ingrédient${n.comptees > 1 ? "s" : ""} sur ${n.lignes} reconnu${n.comptees > 1 ? "s" : ""} avec sa quantité.</p>${manq}</div>`;
    return;
  }
  const colonnes = [];
  if (n.portion) colonnes.push(["par portion", n.portion]);
  if (n.piece) colonnes.push([`par pièce`, n.piece.valeurs]);
  colonnes.push(["recette entière", n.total]);
  const lignes = [["Calories", 0, "kcal"], ["Protéines", 1], ["Glucides", 2], ["dont sucres", 3, "", "sous-ligne"], ["Lipides", 4], ["Fibres", 5], ["Sel", 6]];
  const badges = n.reperes ? REPERES.filter(([k]) => n.reperes[k]).map(([, l]) => `<span class="pill citron">${l}</span>`).join("") : "";
  zone.innerHTML = `<div class="nutri">
    ${badges ? `<div class="pills">${badges}</div>` : ""}
    <table><thead><tr><th></th>${colonnes.map(([l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>
    ${lignes.map(([l, k, u, cls]) => `<tr class="${cls || ""}"><td>${l}</td>${colonnes.map(([, v]) => `<td>${fmtN(v[k], u)}</td>`).join("")}</tr>`).join("")}
    </tbody></table>
    ${!n.portion && !n.piece ? `<p class="sous">Le nombre de portions n'est pas indiqué${r.portions_texte ? ` (« ${h(r.portions_texte)} »)` : ""} : valeurs pour toute la recette.</p>` : ""}
    ${n.piece ? `<p class="sous">« ${h(r.portions_texte)} » : la colonne « par pièce » divise la recette par ${n.piece.n}.</p>` : ""}
    <p class="sous">Estimation calculée sur ${n.comptees} ingrédient${n.comptees > 1 ? "s" : ""} sur ${n.lignes}, d'après la table Ciqual de l'Anses
      (ingrédients crus, avant cuisson). Comptez une marge d'environ ± 20 %.</p>
    ${manq}
    <details><summary>Détail du calcul</summary><ul class="detail-nutri">${n.details.map((d) =>
      `<li><span>${h(d.nom)}</span><b>${d.g} g</b><small>${h(d.aliment)}</small></li>`).join("")}</ul></details>
  </div>`;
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
/* « Coupez le concombre en rondelles. », « À l'aide d'un emporte-pièce » : pas des articles à acheter */
const PHRASE = /^(?:(?:à|a) l['’]aide|(?:coupez|ajoutez|ajouter|mélangez|versez|faites|mettez|laissez|réservez|réserver|servez|disposez|préchauffez|placez|retirez|égouttez|egouttez|rincez|lavez|épluchez|émincez|hachez|râpez|incorporez|répartissez|découpez|choisir|mixer|verser)\b|pour (?:la|le|les|l['’]|accompagner|servir|décorer)\b|\d+\s*\.\s*\p{Lu}|[«_]|le robot |mes p['’]tites |est |aussi |trouverez )/iu;

function listeCourses(semaine) {
  const items = new Map();   // clé -> {nom, rayon, familles:{fam:total}, autres:{unite:total}, sansQte, recettes:Set}
  const p = S.planning[semaine] || {};
  for (const [creneau, c] of Object.entries(p)) {
    const r = S.parId.get(c.id);
    if (!r) continue;
    const f = facteur(r, c.portions);
    for (const i of r.ingredients) {
      let brut = i.quantite != null ? i.nom : (i.nom || i.texte), unite = i.unite;
      const g = !unite && /^(?:petites? |grosses? |belles? )?gousses? d['’]\s*(.*)$/i.exec(brut);
      if (g) { brut = g[1]; unite = "gousse"; }   // "1 petite gousse d'ail" = 1 gousse d'ail
      const brutNom = nomCourses(brut);
      if (i.quantite == null && PHRASE.test(brutNom.trim())) continue;   // phrase de la recette lue comme un ingrédient
      const { cle, nom } = canon(brutNom, false);   // « ail semoule » et « ail en poudre » : une seule ligne
      if (!cle) continue;
      let it = items.get(cle);
      if (!it) items.set(cle, it = { cle, nom, rayon: rayonDe(nom), familles: {}, autres: {}, sansQte: false, recettes: new Set(), details: [] });
      it.recettes.add(r.titre);
      if (i.quantite == null) { it.sansQte = true; it.details.push({ titre: r.titre, id: r.id, creneau, portions: c.portions, txt: "selon recette" }); continue; }
      let q = (i.quantite_max || i.quantite) * f;   // fourchette : on prend le haut pour ne pas en manquer
      if (/^(une )?dizaines? de/i.test(brut)) q *= 10;
      if (/^(une )?douzaines? de/i.test(brut)) q *= 12;
      { const qa = FAMILLES[unite] ? (q < 10 ? Math.round(q * 10) / 10 : Math.round(q)) : arrondiCompte(q);   // ½ avocat plutôt que 0,1
        it.details.push({ titre: r.titre, id: r.id, creneau, portions: c.portions, txt: fmtQte(qa, null, unite ? pluriel(unite, qa) : "") }); }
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

/* ---- état d'une semaine de courses : cochés (dans le panier), déjà à la maison, ajouts manuels, quantités modifiées */
function etatCourses(sem) {
  const e = S.courses[sem] || (S.courses[sem] = {});
  e.coches ||= {}; e.manuels ||= []; e.maison ||= {}; e.qtePerso ||= {};
  return e;
}

/* tous les articles de la semaine, avec leur statut ; gardés dans ARTICLES pour les boutons (par numéro) */
let ARTICLES = [];
function articlesCourses(sem) {
  const etat = etatCourses(sem);
  const termes = S.reglages.placard.items.map(cleNom).filter(Boolean);
  const l = listeCourses(sem);
  for (const m of etat.manuels) l.push({ cle: "m:" + m.id, nom: m.texte, qte: "", rayon: m.rayon, manuel: m.id, recettes: new Set(), details: [] });
  for (const it of l) {
    if (etat.qtePerso[it.cle] != null) { it.qteCalc = it.qte; it.qte = etat.qtePerso[it.cle]; }
    // déjà à la maison : choix fait ici, sinon d'après « Avec ce que j'ai »
    it.maison = it.cle in etat.maison ? (etat.maison[it.cle] ? "oui" : "")
      : !it.manuel && termes.length && disponible(it.cle, termes, false) ? "placard" : "";
    it.coche = !!etat.coches[it.cle];
    it.base = it.rayon.startsWith("Placard");
  }
  l.sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  ARTICLES = l;
  return { etat, l };
}

function ligneArticle(it, bouton, qteRecette) {
  const i = ARTICLES.indexOf(it);
  const titres = [...new Set(it.details.map((d) => d.titre))];
  const sousLigne = qteRecette != null
    ? (titres.length > 1 ? `<small class="recettes-art">aussi dans ${titres.length - 1} autre${titres.length > 2 ? "s" : ""} recette${titres.length > 2 ? "s" : ""} · total ${h(it.qte)}</small>` : "")
    : titres.length ? `<small class="recettes-art">🍽 ${h(titres.join(" · "))}</small>` : "";
  const qte = qteRecette != null ? h(qteRecette)
    : `${h(it.qte)}${it.sansQte && it.qte ? " <i>+ selon recette</i>" : !it.qte && it.sansQte ? "<i>selon recette</i>" : ""}`;
  return `<li class="${it.coche ? "coche" : ""} ${it.maison ? "a-maison" : ""}"><button class="art-btn" onclick="detailArticle(${i})"><span class="nom-art">${h(it.nom)}</span>
      <b class="qte">${qte}</b>${sousLigne}</button>
    ${bouton(i)}</li>`;
}

/* vue « par recette » : un bloc par repas du planning, avec ses ingrédients */
const ORDRE_REPAS = { midi: 0, soir: 1 };
function blocsRecettes(liste, bouton) {
  const parRepas = new Map();
  for (const it of liste) for (const d of it.details) {
    if (!parRepas.has(d.creneau)) parRepas.set(d.creneau, { d, lignes: [] });
    parRepas.get(d.creneau).lignes.push([it, d.txt]);
  }
  const cles = [...parRepas.keys()].sort((a, b) => {
    const [ja, ra] = a.split("-"), [jb, rb] = b.split("-");
    return ja - jb || ORDRE_REPAS[ra] - ORDRE_REPAS[rb];
  });
  let html = "";
  for (const k of cles) {
    const { d, lignes } = parRepas.get(k);
    const [j, rp] = k.split("-");
    lignes.sort((a, b) => a[0].nom.localeCompare(b[0].nom, "fr"));
    html += `<section class="rayon bloc-recette">
      <button class="entete-recette" onclick="ouvrirRecette('${h(d.id)}', '${k}', ${d.portions})">
        ${photo(d.id, "mini")}<span><small>${JOURS[+j]} ${rp === "midi" ? "midi" : "soir"} · ${d.portions} pers.</small>
        <b>${h(d.titre)}</b><span class="voir">Voir la recette ›</span></span></button>
      <ul>${lignes.map(([it, txt]) => ligneArticle(it, bouton, txt)).join("")}</ul></section>`;
  }
  const autres = liste.filter((it) => !it.details.length);
  if (autres.length) html += `<section class="rayon"><h3>🧺 Autres articles <span class="nb">${autres.length}</span></h3>
    <ul>${autres.map((it) => ligneArticle(it, bouton)).join("")}</ul></section>`;
  return html;
}

function choixTri() {
  const parRecette = S.reglages.triCourses === "recette";
  return `<div class="segments petit tri-courses">
    <button class="${parRecette ? "" : "on"}" onclick="trierCourses('rayon')">🥕 Par ingrédient</button>
    <button class="${parRecette ? "on" : ""}" onclick="trierCourses('recette')">🍽 Par recette</button></div>`;
}
async function trierCourses(t) { S.reglages.triCourses = t; await sauver("reglages"); rafraichir(); }

function blocsRayons(liste, bouton) {
  let html = "";
  for (const [rayon, emoji] of RAYONS) {
    const l = liste.filter((x) => (RAYONS.some(([r]) => r === x.rayon) ? x.rayon : "Autres") === rayon);
    if (!l.length) continue;
    html += `<section class="rayon"><h3>${emoji} ${h(rayon)} <span class="nb">${l.length}</span></h3><ul>${l.map((it) => ligneArticle(it, bouton)).join("")}</ul></section>`;
  }
  return html;
}

VUES.courses = {
  titre: "Liste de courses",
  rendu() {
    const sem = S.semaine;
    const { etat, l } = articlesCourses(sem);
    const nbRepas = Object.keys(S.planning[sem] || {}).length;
    const magasin = S.reglages.modeCourses === "magasin";
    let html = `<div class="nav-semaine">
      <button class="icone" onclick="changerSemaine(-7)" aria-label="Semaine précédente">‹</button><b>${h(titreSemaine(sem))}</b>
      <button class="icone" onclick="changerSemaine(7)" aria-label="Semaine suivante">›</button></div>
      <div class="barre-courses">
        <div class="segments">
          <button class="${magasin ? "" : "on"}" onclick="modeCourses('preparer')">🏠 Préparer</button>
          <button class="${magasin ? "on" : ""}" onclick="modeCourses('magasin')">🛒 Au magasin</button>
        </div>
        <button class="icone menu-courses" onclick="menuCourses()" aria-label="Plus d'options">⋯</button>
      </div>`;
    if (!l.length) {
      return html + `<p class="sous">${nbRepas ? "Les repas de la semaine n'ont pas d'ingrédients." : "Aucun repas au planning cette semaine : ajoutez-en dans 📅 Semaine, ou des articles ci-dessous."}</p>`
        + (magasin ? "" : formAjout() + puceHabituels(l));
    }
    return html + (magasin ? vueMagasin(l) : vuePreparer(l, nbRepas));
  },
};

function formAjout() {
  const sugg = [...new Set([...S.reglages.habituels.map((x) => x.texte), ...S.suggestions])];
  return `<form class="ajout-courses" onsubmit="ajouterManuel(event)">
      <input name="texte" list="sugg-courses" placeholder="Ajouter un article (ex. papier toilette)" autocomplete="off" required>
      <button class="bouton principal" aria-label="Ajouter">＋</button></form>
    <datalist id="sugg-courses">${sugg.map((n) => `<option value="${h(n)}">`).join("")}</datalist>`;
}

function puceHabituels(l) {
  const hab = S.reglages.habituels;
  if (!hab.length) return `<p class="sous astuce">💡 Pour retrouver chaque semaine le papier toilette, le café… : touchez un article ajouté, puis « ☆ Mes habituels ».</p>`;
  const dans = new Set(l.filter((x) => x.manuel).map((x) => cleNom(x.nom)));
  return `<div class="habituels"><span class="titre-hab">Mes habituels</span><div class="puces">${hab.map((x, i) => dans.has(cleNom(x.texte))
    ? `<span class="puce on">✓ ${h(x.texte)}</span>`
    : `<button class="puce" onclick="ajouterHabituel(${i})">＋ ${h(x.texte)}</button>`).join("")}</div></div>`;
}

function vuePreparer(l, nbRepas) {
  const aAcheter = l.filter((x) => !x.maison && !x.base);
  const aVerifier = l.filter((x) => !x.maison && x.base);
  const maison = l.filter((x) => x.maison);
  const jai = (i) => `<button class="bouton petit jai" onclick="basculerMaison(${i}, true)">🏠 J'ai déjà</button>`;
  return `<p class="sous">${nbRepas} repas planifié${nbRepas > 1 ? "s" : ""}. Touchez <b>🏠 J'ai déjà</b> pour ce que vous avez à la maison,
      et un article pour voir le détail. Puis passez en <b>🛒 Au magasin</b>.</p>
    ${formAjout()}${puceHabituels(l)}
    <p class="resume">🛒 <b>${aAcheter.length}</b> à acheter${aVerifier.length ? ` · 🧂 ${aVerifier.length} à vérifier` : ""}${maison.length ? ` · 🏠 ${maison.length} déjà à la maison` : ""}</p>
    ${choixTri()}
    ${S.reglages.triCourses === "recette" ? `<p class="sous">Un ingrédient marqué « J'ai déjà » l'est pour toutes les recettes qui l'utilisent.</p>
      ${blocsRecettes(l, (i) => ARTICLES[i].maison
        ? `<button class="bouton petit" onclick="basculerMaison(${i}, false)">🏠 Remettre</button>`
        : `<button class="bouton petit jai" onclick="basculerMaison(${i}, true)">🏠 J'ai déjà</button>`)}` : `${blocsRayons(aAcheter, jai)}
    ${aVerifier.length ? `<details class="pliable" ${S.coursesOuvert.has("verif") ? "open" : ""} ontoggle="basculerPli(this,'verif')">
      <summary>🧂 À vérifier dans vos placards <span class="nb">${aVerifier.length}</span></summary>
      <p class="sous">Sel, épices, huile… souvent déjà là. Il en manque ? Laissez-le : il sera aussi dans la liste du magasin.</p>
      <ul class="liste-simple">${aVerifier.map((it) => ligneArticle(it, jai)).join("")}</ul></details>` : ""}
    ${maison.length ? `<details class="pliable" ${S.coursesOuvert.has("maison") ? "open" : ""} ontoggle="basculerPli(this,'maison')">
      <summary>🏠 Déjà à la maison <span class="nb">${maison.length}</span></summary>
      <ul class="liste-simple">${maison.map((it) => ligneArticle(it, (i) =>
        `${it.maison === "placard" ? `<small class="source">d'après 🧺</small>` : ""}<button class="bouton petit" onclick="basculerMaison(${i}, false)">Remettre</button>`)).join("")}</ul></details>` : ""}`}`;
}

function vueMagasin(l) {
  const restants = l.filter((x) => !x.maison && !x.coche);
  const panier = l.filter((x) => !x.maison && x.coche);
  const total = restants.length + panier.length;
  const pct = total ? Math.round(panier.length / total * 100) : 0;
  const coche = (i) => `<button class="rond" onclick="mettreAuPanier(${i}, this)" aria-label="Dans le panier"></button>`;
  return `<div class="progression"><div style="width:${pct}%"></div></div>
    <p class="resume">${restants.length ? `Il reste <b>${restants.length}</b> article${restants.length > 1 ? "s" : ""} · ${panier.length}/${total} dans le panier`
      : "🎉 Tout est dans le panier !"}${"wakeLock" in navigator ? ` · <span class="sous">écran toujours allumé</span>` : ""}</p>
    ${choixTri()}
    ${S.reglages.triCourses === "recette" ? `<div class="magasin par-recette">${blocsRecettes(l.filter((x) => !x.maison), (i) => ARTICLES[i].coche
        ? `<button class="rond plein" onclick="retirerDuPanier(${i})" aria-label="Retirer du panier">✓</button>`
        : `<button class="rond" onclick="mettreAuPanier(${i})" aria-label="Dans le panier"></button>`)}</div>` : `
    <div class="magasin">${blocsRayons(restants.filter((x) => !x.base), coche)}
    ${restants.some((x) => x.base) ? `<section class="rayon"><h3>🧂 Si vous en manquez <span class="nb">${restants.filter((x) => x.base).length}</span></h3>
      <ul>${restants.filter((x) => x.base).map((it) => ligneArticle(it, coche)).join("")}</ul></section>` : ""}</div>`}
    <button class="bouton large" onclick="ajoutRapide()">＋ Ajouter un article</button>
    ${panier.length ? `<details class="pliable" ${S.coursesOuvert.has("panier") ? "open" : ""} ontoggle="basculerPli(this,'panier')">
      <summary>🧺 Dans le panier <span class="nb">${panier.length}</span></summary>
      <ul class="liste-simple panier">${panier.map((it) => ligneArticle(it, (i) =>
        `<button class="bouton petit" onclick="retirerDuPanier(${i})">Retirer</button>`)).join("")}</ul></details>` : ""}`;
}

/* ---- actions */
function basculerPli(el, k) { if (el.open) S.coursesOuvert.add(k); else S.coursesOuvert.delete(k); }

async function modeCourses(m) {
  S.reglages.modeCourses = m;
  await sauver("reglages"); aller("courses"); window.scrollTo(0, 0);
}

/* écran allumé pendant les courses (si le téléphone le permet) */
let verrouEcran = null;
async function gererEcran() {
  const veut = vueCourante === "courses" && S.reglages.modeCourses === "magasin" && document.visibilityState === "visible";
  try {
    if (veut && !verrouEcran && navigator.wakeLock) {
      verrouEcran = await navigator.wakeLock.request("screen");
      verrouEcran.addEventListener("release", () => { verrouEcran = null; });
    } else if (!veut && verrouEcran) { await verrouEcran.release(); verrouEcran = null; }
  } catch (e) { verrouEcran = null; }
}
document.addEventListener("visibilitychange", gererEcran);

async function basculerMaison(i, v) {
  const it = ARTICLES[i]; if (!it) return;
  const e = etatCourses(S.semaine);
  e.maison[it.cle] = v;
  await sauver("courses"); rafraichir();
  if (v) toastAnnuler(`« ${it.nom} » : déjà à la maison`, async () => { delete e.maison[it.cle]; await sauver("courses"); rafraichir(); });
}

async function mettreAuPanier(i, bouton) {
  const it = ARTICLES[i]; if (!it) return;
  const li = bouton && bouton.closest("li");
  if (li) { li.classList.add("sort"); await new Promise((r) => setTimeout(r, 220)); }
  const e = etatCourses(S.semaine);
  e.coches[it.cle] = true;
  await sauver("courses"); rafraichir();
  toastAnnuler(`✓ ${it.nom}`, async () => { delete e.coches[it.cle]; await sauver("courses"); rafraichir(); });
}
async function retirerDuPanier(i) {
  const it = ARTICLES[i]; if (!it) return;
  delete etatCourses(S.semaine).coches[it.cle];
  await sauver("courses"); rafraichir();
}

function toastAnnuler(msg, annuler) {
  const t = $("#toast");
  t.innerHTML = `<span>${h(msg)}</span><button class="annuler">Annuler</button>`;
  t.querySelector("button").onclick = () => { t.classList.add("cache"); annuler(); };
  t.classList.remove("cache");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("cache"), 4000);
}

async function ajouterArticle(texte) {
  texte = texte.trim(); if (!texte) return;
  const e = etatCourses(S.semaine);
  if (e.manuels.some((m) => cleNom(m.texte) === cleNom(texte))) return toast(`« ${texte} » est déjà dans la liste.`);
  e.manuels.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), texte, rayon: rayonDe(texte) });
  await sauver("courses");
}
async function ajouterManuel(ev) {
  ev.preventDefault();
  for (const x of ev.target.texte.value.split(",")) await ajouterArticle(x);
  rafraichir();
  const champ = $(".ajout-courses input"); if (champ) champ.focus();
}
async function ajouterHabituel(i) { const x = S.reglages.habituels[i]; if (x) { await ajouterArticle(x.texte); rafraichir(); } }
function ajoutRapide() {
  ouvrirFeuille(`<h2>Ajouter un article</h2>
    <form onsubmit="ajouterManuel(event); fermerFeuille()" class="ajout-courses">
      <input name="texte" placeholder="ex. papier toilette" autocomplete="off" required><button class="bouton principal">＋</button></form>
    <p class="sous">Le rayon est choisi automatiquement ; vous pourrez le changer en touchant l'article.</p>`);
  setTimeout(() => $("#feuille-contenu input").focus(), 50);
}

/* ---- fiche détail d'un article */
function detailArticle(i) {
  const it = ARTICLES[i]; if (!it) return;
  const hab = it.manuel && S.reglages.habituels.some((x) => cleNom(x.texte) === cleNom(it.nom));
  ouvrirFeuille(`<h2>${h(it.nom)}</h2>
    ${it.details.length ? `<h3>Pour quelles recettes</h3><ul class="detail-recettes">${it.details.map((d) =>
      `<li><button onclick="ouvrirRecette('${h(d.id)}', '${d.creneau}', ${d.portions})">${photo(d.id, "mini")}<span>${h(d.titre)}
        <small>${JOURS[+d.creneau.split("-")[0]]} ${d.creneau.endsWith("midi") ? "midi" : "soir"} · voir la recette ›</small></span><b>${h(d.txt)}</b></button></li>`).join("")}</ul>
      <p class="sous">Total calculé : <b>${h(it.qteCalc ?? it.qte) || "selon recette"}</b></p>` : ""}
    <h3>Quantité à acheter</h3>
    <form class="ajout-courses" onsubmit="fixerQuantite(event, ${i})">
      <input name="q" value="${h(it.qte)}" placeholder="ex. 1 boîte, 500 g…" autocomplete="off">
      <button class="bouton principal">OK</button></form>
    ${it.qteCalc != null ? `<button class="bouton lien" onclick="fixerQuantite(null, ${i})">Revenir à la quantité calculée (${h(it.qteCalc)})</button>` : ""}
    <h3>Rayon</h3>
    <select onchange="changerRayonArticle(${i}, this.value)">${RAYONS.map(([r, e]) =>
      `<option value="${h(r)}" ${r === it.rayon ? "selected" : ""}>${e} ${h(r)}</option>`).join("")}</select>
    <div class="actions">
      ${it.maison ? `<button class="bouton" onclick="fermerFeuille(); basculerMaison(${i}, false)">Remettre dans la liste</button>`
        : `<button class="bouton" onclick="fermerFeuille(); basculerMaison(${i}, true)">🏠 Je l'ai déjà</button>`}
      ${it.manuel ? `<button class="bouton" onclick="basculerHabituel(${i})">${hab ? "★ Retirer de mes habituels" : "☆ Mes habituels"}</button>
        <button class="bouton danger" onclick="supprimerManuel(${i})">🗑 Supprimer</button>` : ""}
    </div>`);
}
async function fixerQuantite(ev, i) {
  if (ev) ev.preventDefault();
  const it = ARTICLES[i]; if (!it) return;
  const e = etatCourses(S.semaine), v = ev ? ev.target.q.value.trim() : "";
  if (!v || v === it.qteCalc) delete e.qtePerso[it.cle]; else e.qtePerso[it.cle] = v;
  await sauver("courses"); fermerFeuille(); rafraichir();
}
async function changerRayonArticle(i, r) {
  const it = ARTICLES[i]; if (!it) return;
  if (it.manuel) etatCourses(S.semaine).manuels.find((m) => m.id === it.manuel).rayon = r;
  S.reglages.rayonsPerso[cleNom(it.nom)] = r;   // retenu pour les prochaines listes
  await sauver("courses", "reglages"); fermerFeuille(); rafraichir();
  toast(`Rangé dans « ${r} »`);
}
async function basculerHabituel(i) {
  const it = ARTICLES[i]; if (!it) return;
  const hab = S.reglages.habituels, k = hab.findIndex((x) => cleNom(x.texte) === cleNom(it.nom));
  if (k >= 0) hab.splice(k, 1); else hab.push({ texte: it.nom });
  await sauver("reglages"); detailArticle(i); rafraichir();
}
async function supprimerManuel(i) {
  const it = ARTICLES[i]; if (!it) return;
  const e = etatCourses(S.semaine);
  e.manuels = e.manuels.filter((m) => m.id !== it.manuel);
  delete e.coches[it.cle]; delete e.maison[it.cle];
  await sauver("courses"); fermerFeuille(); rafraichir();
}

/* ---- menu ⋯ */
function menuCourses() {
  const hab = S.reglages.habituels;
  ouvrirFeuille(`<h2>Liste de courses</h2>
    <div class="liste-rayons">
      <button class="bouton large" onclick="fermerFeuille(); partagerCourses()">📤 Partager ce qui reste à acheter</button>
      <button class="bouton large" onclick="viderPanier()">🧺 Vider le panier (tout décocher)</button>
      <button class="bouton large" onclick="oublierMaison()">🏠 Tout remettre dans la liste</button>
    </div>
    <h3>Mes habituels</h3>
    ${hab.length ? `<div class="puces">${hab.map((x, k) =>
      `<span class="puce on">${h(x.texte)} <button onclick="retirerHabituel(${k})" aria-label="Retirer">✕</button></span>`).join("")}</div>`
      : `<p class="sous">Aucun pour l'instant. Touchez un article ajouté à la main, puis « ☆ Mes habituels ».</p>`}`);
}
async function retirerHabituel(k) { S.reglages.habituels.splice(k, 1); await sauver("reglages"); menuCourses(); rafraichir(); }
async function viderPanier() { etatCourses(S.semaine).coches = {}; await sauver("courses"); fermerFeuille(); rafraichir(); toast("Panier vidé"); }
async function oublierMaison() {
  if (!confirm("Remettre dans la liste tous les articles marqués « déjà à la maison » ?\n(Ceux venant de 🧺 Avec ce que j'ai resteront marqués.)")) return;
  etatCourses(S.semaine).maison = {}; await sauver("courses"); fermerFeuille(); rafraichir();
}

async function partagerCourses() {
  const { l } = articlesCourses(S.semaine);
  const reste = l.filter((x) => !x.maison && !x.coche);
  if (!reste.length) return toast("Rien à acheter : tout est coché ou déjà à la maison.");
  let txt = `🛒 Courses — ${titreSemaine(S.semaine)}\n`;
  for (const [rayon, emoji] of RAYONS) {
    const r = reste.filter((i) => (RAYONS.some(([x]) => x === i.rayon) ? i.rayon : "Autres") === rayon);
    if (r.length) txt += `\n${emoji} ${rayon.startsWith("Placard") ? "Si vous en manquez" : rayon}\n${r.map((i) => `☐ ${i.nom}${i.qte ? " : " + i.qte : ""}`).join("\n")}\n`;
  }
  if (navigator.share) { try { await navigator.share({ title: "Liste de courses", text: txt }); } catch (e) { /* annulé */ } }
  else { await navigator.clipboard.writeText(txt); toast("Liste copiée : vous pouvez la coller dans un message."); }
}

/* ---------------------------------------------------------------------- Réglages / sauvegarde */
const VERSION_APPLI = "18 (Swasthi : 901 recettes, rayons et nutrition)";

async function forcerMiseAJour() {
  if (!navigator.onLine) return toast("Connectez-vous à Internet pour mettre à jour.");
  toast("Mise à jour…", 10000);
  // on vérifie d'abord que le site répond : sinon on garde la version hors ligne intacte
  try {
    const ctrl = new AbortController(); setTimeout(() => ctrl.abort(), 8000);
    const rep = await fetch("index.html?verif=" + Date.now(), { cache: "no-store", signal: ctrl.signal });
    if (!rep.ok) throw new Error(rep.status);
    const app = await fetch("app.js?verif=" + Date.now(), { cache: "no-store" });
    if (!app.ok) throw new Error(app.status);
  } catch (e) {
    return toast("Le site ne répond pas pour l'instant : rien n'a été changé, l'appli marche toujours. Réessayez plus tard.", 6000);
  }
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
      ${S.blogs.length ? `<ul class="liste-blogs">${S.blogs.map((b) => `<li><span><b>${h(b)}</b> · ${S.nbParBlog.get(b)} recettes</span>
        ${S.blogs.length > 1 ? `<button class="bouton petit" data-b="${h(b)}" onclick="retirerBlog(this.dataset.b)">Retirer</button>` : ""}</li>`).join("")}</ul>` : ""}
      <label class="bouton">📥 ${S.recettes.length ? "Ajouter ou mettre à jour un blog" : "Importer le fichier de recettes"}
        <input type="file" accept=".json,application/json" hidden onchange="importerRecettes(this.files[0])"></label>
      <p class="sous">Choisissez le fichier de recettes d'un blog : il s'ajoute aux autres blogs, ou remplace l'ancienne version du même blog.
      Votre planning, vos favoris et vos listes sont conservés.</p>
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
      <p class="sous">Recettes de ${(S.blogs.length ? S.blogs : [BLOG_HISTORIQUE]).map((b) => urlBlog(b) ? `<a href="${h(urlBlog(b))}" target="_blank" rel="noopener">${h(b)}</a>` : h(b)).join(" et ")},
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
    const n = await installerPaquet(data);
    toast(`✅ ${n} recettes importées (${data.blog || BLOG_HISTORIQUE})`);
    location.hash = "#semaine"; aller("semaine");
  } catch (e) {
    toast("Import impossible : " + e.message, 6000);
  }
}

/* un fichier = un blog : ses recettes remplacent celles du même blog, les autres blogs restent */
async function installerPaquet(data) {
  const blog = data.blog || BLOG_HISTORIQUE;
  await enleverBlog(blog);
  await DB.tx("recettes", "readwrite", (o) => { for (const r of data.recettes) o.put({ ...r, blog }); });
  await DB.tx("photos", "readwrite", (o) => { for (const [k, v] of Object.entries(data.photos || {})) o.put(v, k); });
  const infos = { ...(S.infosBlogs || {}) };
  infos[blog] = { url: data.url_blog || (blog === BLOG_HISTORIQUE ? "https://www.lafeestephanie.com" : ""), categories: data.categories || [] };
  await DB.put("kv", infos, "categories");
  photoCats = null; photosBlogs = null; cachePhotos.clear();
  await charger();
  return data.recettes.length;
}
async function enleverBlog(blog) {
  const ids = S.recettes.filter((r) => r.blog === blog).map((r) => r.id);
  await DB.tx("recettes", "readwrite", (o) => { for (const id of ids) o.delete(id); });
  await DB.tx("photos", "readwrite", (o) => { for (const id of ids) o.delete(id); });
  if (S.infosBlogs) { const infos = { ...S.infosBlogs }; delete infos[blog]; await DB.put("kv", infos, "categories"); }
}
async function retirerBlog(blog) {
  if (!confirm(`Retirer les ${S.nbParBlog.get(blog)} recettes de ${blog} de cet appareil ? Vous pourrez les réimporter plus tard.`)) return;
  await enleverBlog(blog);
  for (const o of [S.filtres, S.reglages.tirage, S.reglages.placard]) if (o.blog === blog) o.blog = "";
  await sauver("reglages");
  photoCats = null; photosBlogs = null; cachePhotos.clear();
  await charger();
  toast(`${blog} retiré`); rafraichir();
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
