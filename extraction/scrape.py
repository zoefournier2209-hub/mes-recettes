#!/usr/bin/env python3
"""Extraction des recettes de lafeestephanie.com (usage personnel).

Usage :
  python3 scrape.py decouvrir          # construit urls.json (index + compléments)
  python3 scrape.py test 15            # extrait 15 recettes variées -> test.json
  python3 scrape.py tout               # extrait tout -> recettes.json (reprise auto)
  python3 scrape.py tout --reessayer   # relance aussi les pages en échec

Règles : robots.txt respecté, >= 1,2 s entre deux requêtes, rien d'inventé
(champ vide/null si l'info manque), pages mal lues listées dans echecs.json.
"""
import json, os, re, sys, time, random, html as htmlmod
import urllib.robotparser
import requests
from bs4 import BeautifulSoup

BASE = "https://www.lafeestephanie.com"
INDEX = BASE + "/index-recettes"
UA = "recettes-perso/1.0 (extraction personnelle, 1 requete/s)"
PAUSE = 1.2
DIR = os.path.dirname(os.path.abspath(__file__))
F_URLS = os.path.join(DIR, "urls.json")
F_RECETTES = os.path.join(DIR, "recettes.json")
F_ECHECS = os.path.join(DIR, "echecs.json")
F_TEST = os.path.join(DIR, "test.json")

# ---------------------------------------------------------------- réseau poli
_session = requests.Session()
_session.headers["User-Agent"] = UA
_last = [0.0]
_robots = urllib.robotparser.RobotFileParser(BASE + "/robots.txt")


def get(url, **kw):
    if not _robots.can_fetch(UA, url):
        raise PermissionError("interdit par robots.txt : " + url)
    for essai in range(4):
        attente = PAUSE - (time.time() - _last[0])
        if attente > 0:
            time.sleep(attente)
        _last[0] = time.time()
        try:
            r = _session.get(url, timeout=30, **kw)
        except requests.RequestException as e:
            err = e
        else:
            if r.status_code in (429, 500, 502, 503, 504):
                err = "HTTP %s" % r.status_code
            else:
                return r
        time.sleep(5 * (essai + 1))
    raise RuntimeError("échec réseau %s : %s" % (url, err))


def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)  # écriture atomique : pas de fichier corrompu si interruption


def load_json(path, defaut):
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return defaut


def norm_url(u):
    return u.split("#")[0].split("?")[0].rstrip("/")


# ---------------------------------------------------------------- découverte
def decouvrir():
    _robots.read()
    soup = BeautifulSoup(get(INDEX).text, "html.parser")
    urls = {}  # url -> {"titre_index", "categories_index": [...]}
    categories = []
    for ancre in soup.select("span.anchor[id]"):
        h2 = ancre.find_next("h2")
        ul = ancre.find_next("ul", class_="aa-recettes")
        nom = h2.get_text(" ", strip=True)
        liens = ul.select("a[href]") if ul else []
        categories.append({"ancre": ancre["id"], "nom": nom, "dans_index": len(liens)})
        for a in liens:
            u = norm_url(a["href"])
            e = urls.setdefault(u, {"titre_index": a.get_text(" ", strip=True),
                                    "categories_index": [], "source": "index"})
            if nom not in e["categories_index"]:
                e["categories_index"].append(nom)

    # Compléments : l'index s'arrête à 100 recettes par catégorie.
    wp = get(BASE + "/wp-json/wp/v2/categories",
             params={"per_page": 100, "_fields": "id,name,slug,count"}).json()
    par_nom = {htmlmod.unescape(c["name"]).strip().lower(): c for c in wp}
    for cat in categories:
        c = par_nom.get(cat["nom"].lower())
        cat["sur_le_site"] = c["count"] if c else None
        if not c or c["count"] <= cat["dans_index"]:
            continue
        page = 1
        while True:
            r = get(BASE + "/wp-json/wp/v2/posts",
                    params={"categories": c["id"], "per_page": 100, "page": page,
                            "_fields": "link,title"})
            if r.status_code != 200:
                break
            lot = r.json()
            for p in lot:
                u = norm_url(p["link"])
                e = urls.setdefault(u, {"titre_index": htmlmod.unescape(p["title"]["rendered"]),
                                        "categories_index": [], "source": "categorie"})
                if cat["nom"] not in e["categories_index"]:
                    e["categories_index"].append(cat["nom"])
            if len(lot) < 100:
                break
            page += 1
    save_json(F_URLS, {"categories": categories, "urls": urls})
    print("Catégories :")
    for c in categories:
        print("  %-40s index %3d / site %s" % (c["nom"], c["dans_index"], c["sur_le_site"]))
    n_idx = sum(1 for v in urls.values() if v["source"] == "index")
    print("URLs uniques : %d (dont %d via l'index, %d ajoutées depuis les catégories)"
          % (len(urls), n_idx, len(urls) - n_idx))


# ---------------------------------------------------------------- analyse
NOMBRES = {"un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6,
           "sept": 7, "huit": 8, "neuf": 9, "dix": 10, "douze": 12, "demi": 0.5, "demie": 0.5}
FRACTIONS = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3}

# (motif, unité normalisée) — l'ordre compte : les plus longs d'abord
UNITES = [
    (r"cuill?[eè]res? [àa] soupe|cuill?\.? [àa] soupe|c\.? ?[àa] ?s\.?|c\.? ?s\.?|càs|cs|cas", "c. à s."),
    (r"cuill?[eè]res? [àa] caf[ée]|cuill?\.? [àa] caf[ée]|c\.? ?[àa] ?c\.?|c\.? ?c\.?|càc|cc|cac", "c. à c."),
    (r"kg|kilos?", "kg"), (r"mg", "mg"), (r"grammes?|gr\.?|g", "g"),
    (r"ml|millilitres?", "ml"), (r"cl", "cl"), (r"dl", "dl"), (r"litres?|l", "l"),
    (r"pinc[ée]es?", "pincée"), (r"gousses?", "gousse"), (r"brins?", "brin"),
    (r"bottes?", "botte"), (r"bouquets?", "bouquet"), (r"sachets?", "sachet"),
    (r"cubes?", "cube"), (r"tranches?", "tranche"), (r"feuilles?", "feuille"),
    (r"poign[ée]es?", "poignée"), (r"pots?", "pot"), (r"bo[iî]tes?", "boîte"),
    (r"tasses? [àa] caf[ée]", "tasse à café"), (r"tasses?", "tasse"), (r"verres?", "verre"), (r"bols?", "bol"),
    (r"morceaux?", "morceau"), (r"branches?", "branche"), (r"tiges?", "tige"),
    (r"b[aâ]tons?", "bâton"), (r"t[eê]tes?", "tête"), (r"filets?", "filet"),
    (r"traits?", "trait"), (r"zestes?", "zeste"), (r"cm", "cm"), (r"rouleaux?", "rouleau"),
    (r"paquets?", "paquet"), (r"plaques?", "plaque"), (r"blocs?", "bloc"),
]
RE_NUM = (r"(?:\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?|[½¼¾⅓⅔]|(?:"
          + "|".join(sorted(NOMBRES, key=len, reverse=True)) + r")\b)")
RE_QTE = re.compile(r"^\s*(?:environ\s+)?(" + RE_NUM + r"(?:\s*[½¼¾⅓⅔])?)"
                    r"(?:\s*(?:-|à|ou)\s*(" + RE_NUM + r"))?(?=[\s\d]|$|[a-zA-Z])", re.I)
RE_UNITE = re.compile(r"^\s*(" + "|".join("(?:%s)" % m for m, _ in UNITES) + r")(?![a-zà-ÿ])\.?(?:\s?\(\s?s\s?\))?", re.I)


def nombre(txt):
    t = txt.strip().lower().replace(",", ".")
    total = 0.0
    for ch, v in FRACTIONS.items():
        if ch in t:
            total += v
            t = t.replace(ch, "").strip()
    if not t:
        return total
    if t in NOMBRES:
        return total + NOMBRES[t]
    if "/" in t:
        a, b = t.split("/")
        return total + float(a) / float(b)
    return total + float(t)


def analyser_ingredient(texte):
    """Découpe '200 g de farine T55' -> quantité 200, unité g, nom 'farine T55'.
    Si la quantité ou l'unité n'est pas reconnue, elle reste null/vide."""
    t = re.sub(r"\s+", " ", texte).strip()
    res = {"texte": t, "quantite": None, "quantite_max": None, "unite": "", "nom": t,
           "facultatif": bool(re.search(r"facultati|optionnel", t, re.I))}
    t = re.sub(r"^\(?(facultatif|optionnel)\)?\s*:?\s*", "", t, flags=re.I)
    res["nom"] = t
    m = RE_QTE.match(t)
    if not m:
        return res
    try:
        q = nombre(m.group(1))
        qmax = nombre(m.group(2)) if m.group(2) else None
    except (ValueError, ZeroDivisionError):
        return res
    reste = t[m.end():]
    # "un peu" : pas une quantité : seul "un"/"une" suivi d'une unité compte comme quantité
    mu = RE_UNITE.match(reste)
    unite = ""
    if mu:
        brut = mu.group(1)
        for motif, u in UNITES:
            if re.fullmatch(motif, brut, re.I):
                unite = u
                break
        reste = reste[mu.end():]
        reste = re.sub(r"^\s*(rases?|bomb[ée]es?|bien pleines?|pleines?)\b", "", reste, flags=re.I)
    elif m.group(1).lower() in NOMBRES and re.match(r"\s*(peu|soupçon|reste)\b", reste, re.I):
        return res
    nom = re.sub(r"^\s*(?:de |d'|d’|des |du )", "", reste.strip(), flags=re.I).strip()
    if not nom:
        return res
    res.update(quantite=round(q, 3), quantite_max=round(qmax, 3) if qmax else None,
               unite=unite, nom=nom)
    return res


def minutes(txt):
    """'1 h 05' -> 65 ; '45 min' -> 45 ; rien de reconnu -> None"""
    t = txt.lower()
    h = re.search(r"(\d+)\s*(?:h|heures?)\s*(\d+)?", t)
    if h:
        return int(h.group(1)) * 60 + (int(h.group(2)) if h.group(2) else 0)
    m = re.search(r"(\d+)\s*(?:min|minutes?|mn)", t)
    return int(m.group(1)) if m else None


def texte(el):
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() if el else ""


def analyser_page(url, html, infos_index):
    soup = BeautifulSoup(html, "html.parser")
    pb = []  # problèmes de lecture
    carte = soup.select_one("div.sp-recipe")
    og = soup.find("meta", property="og:image")
    h1 = soup.select_one("h1.entry-title, h1")

    titre = ""
    if carte and carte.select_one(".recipe-title-header h2"):
        titre = texte(carte.select_one(".recipe-title-header h2"))
    if not titre:
        titre = texte(h1) or infos_index.get("titre_index", "")

    photo = ""
    if carte and carte.select_one(".recipe-image img[src]"):
        photo = carte.select_one(".recipe-image img[src]")["src"]
    elif og and og.get("content"):
        photo = og["content"]

    cats_site = [texte(a) for a in soup.select('a[rel~="tag"][rel~="category"]')]
    cats_site = list(dict.fromkeys(c for c in cats_site
                                   if c.lower() not in ("uncategorized", "non classé")))

    r = {"titre": titre, "url": url,
         "categories": list(dict.fromkeys(infos_index.get("categories_index", []) + cats_site)),
         "categories_index": infos_index.get("categories_index", []),
         "portions": None, "portions_texte": "",
         "temps_preparation_min": None, "temps_cuisson_min": None, "temps_repos_min": None,
         "temps_total_min": None, "temps_texte": [],
         "ingredients": [], "etapes": [], "notes": "", "photo": photo,
         "lecture": "fiche" if carte else "texte", "problemes": pb}

    if carte:
        lire_fiche(carte, r)
        corps = soup.select_one(".post-entry")
        if not r["ingredients"] and corps:
            # fiche vide : la recette est écrite dans le texte de l'article
            import copy
            c2 = copy.copy(corps)
            for x in c2.select("div.sp-recipe"):
                x.decompose()
            r2 = dict(r, ingredients=[], etapes=[], problemes=[], temps_texte=list(r["temps_texte"]))
            lire_texte_libre(c2, r2)
            if r2["ingredients"]:
                for k in ("ingredients", "temps_texte", "portions", "portions_texte", "temps_preparation_min",
                          "temps_cuisson_min", "temps_repos_min", "temps_total_min"):
                    if not r.get(k):
                        r[k] = r2[k]
                if not r["etapes"]:
                    r["etapes"], r["notes"] = r2["etapes"], r["notes"] or r2["notes"]
                r["lecture"] = "texte"
                pb.append("fiche recette vide : lu depuis le texte de l'article (à vérifier)")
    else:
        corps = soup.select_one(".post-entry")
        if corps:
            lire_texte_libre(corps, r)
        else:
            pb.append("contenu de l'article introuvable")

    if r["temps_total_min"] is None:
        parts = [r[k] for k in ("temps_preparation_min", "temps_cuisson_min", "temps_repos_min")]
        if any(p is not None for p in parts):
            # total = somme des temps indiqués (calculé, pas inventé)
            r["temps_total_min"] = sum(p for p in parts if p is not None)
            r["temps_total_calcule"] = True
    if not r["ingredients"]:
        pb.append("aucun ingrédient trouvé")
    if not r["etapes"]:
        pb.append("aucune étape trouvée")
    if not photo:
        pb.append("pas de photo")
    return r


def lire_portions(r, t):
    """'Pour 4 personnes' -> 4 ; 'pour une boîte de 600 g' -> null (texte gardé)."""
    r["portions_texte"] = t
    m = re.search(r"(\d+)(?:\s*(?:à|-|ou)\s*\d+)?\s*([a-zà-ÿ.]*)", t.lower())
    if m and m.group(2).rstrip(".") not in ("g", "gr", "kg", "ml", "cl", "dl", "l", "cm", "litres", "litre", "grammes"):
        r["portions"] = int(m.group(1))


def lire_meta(r, t):
    """Range une info de type temps/portions. Renvoie False si non reconnue."""
    tl = t.lower().strip()
    tl = re.sub(r"^temps\s+(?:de\s+|d['’]\s*)?", "", tl)
    if re.match(r"(portions?|pour\b|personnes?|parts?|rendement|quantité)", tl):
        lire_portions(r, t); return True
    for motif, cle in ((r"(préparation|prép)", "temps_preparation_min"),
                       (r"(cuisson|four)", "temps_cuisson_min"),
                       (r"(repos|trempage|attente|réfrigération|fermentation|levée|pousse|congélation|marinade)", "temps_repos_min"),
                       (r"total", "temps_total_min")):
        if re.match(motif, tl):
            r["temps_texte"].append(t)
            if r[cle] is None:
                r[cle] = minutes(t)
            return True
    if t.lower().startswith("temps"):
        r["temps_texte"].append(t)  # ex. "Temps dans la sorbetière" : gardé tel quel
        return True
    return False


def lire_fiche(carte, r):
    for item in carte.select(".recipe-meta-item"):
        t = texte(item)
        if t.lower().startswith("par "):
            continue
        if not lire_meta(r, t):
            r["problemes"].append("info non reconnue dans l'en-tête : " + t)

    groupe = ""
    bloc = carte.select_one(".recipe-ingredients")
    if bloc:
        for el in bloc.find_all(["li", "h4", "h5", "strong", "p"], recursive=True):
            if el.name == "li":
                t = texte(el)
                if t.endswith(":") and len(t) < 60 and not RE_QTE.match(t):
                    groupe = t.rstrip(" :")
                elif t:
                    ing = analyser_ingredient(t)
                    ing["groupe"] = groupe
                    r["ingredients"].append(ing)
            elif el.find_parent("li") is None and el.name != "h3":
                g = texte(el)
                if g:
                    groupe = g.rstrip(" :")

    for st in carte.select(".recipe-method .step-content"):
        t = texte(st)
        if t:
            r["etapes"].append(t)
    r["notes"] = texte(carte.select_one(".recipe-notes p")) if carte.select_one(".recipe-notes") else ""


BLOCS = ["p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "div", "figure", "ul", "ol",
         "blockquote", "table", "tr"]
RE_T_INGR = re.compile(r"^ingr[ée]dients?\b\s*(.*?)\s*:?\s*$", re.I)
RE_T_ETAPES = re.compile(r"^(pr[ée]paration|instructions?|r[ée]alisation|[ée]tapes|proc[ée]d[ée]|m[ée]thode|la recette)\b", re.I)
RE_T_MATERIEL = re.compile(r"^mat[ée]riel", re.I)
RE_FIN = re.compile(r"^(vous aimerez aussi|à lire aussi|partager|imprimer|la recette vous a plu|le blog vous aide)", re.I)


def lignes_article(corps):
    """Découpe le corps de l'article en lignes en respectant les blocs (p, li, br...)."""
    import copy
    c = copy.copy(corps)
    for x in c.select("script, style, noscript, .jp-relatedposts, .sharedaddy, .post-share"):
        x.decompose()
    for br in c.find_all("br"):
        br.replace_with("\n")
    for el in c.find_all(BLOCS):
        el.insert_before("\n")
        el.append("\n")
    out = []
    for l in c.get_text("").split("\n"):
        l = re.sub(r"\s+", " ", l).strip()
        if l:
            out.append(l)
    return out


def lire_texte_libre(corps, r):
    """Articles sans fiche : on suit les intitulés 'Temps de…', 'Ingrédients…',
    'Préparation…'. Rien n'est deviné : sans intitulé, rien n'est extrait."""
    pb = r["problemes"]
    section, groupe, en_attente = None, "", None
    etapes = []  # (texte, numerotee)
    titre_etape = ""
    for l in lignes_article(corps):
        court = len(l) <= 90
        if RE_FIN.match(l) and section is not None:
            break
        if court and re.match(r"^temps\b", l, re.I):
            lire_meta(r, l); en_attente = l if l.rstrip().endswith(":") else None
            continue
        if en_attente is not None and section is None and len(l) <= 40:
            # valeur du temps sur la ligne suivante ("Temps de cuisson:" / "15 minutes")
            r["temps_texte"].remove(en_attente) if en_attente in r["temps_texte"] else None
            lire_meta(r, en_attente + " " + l); en_attente = None
            continue
        en_attente = None
        m = RE_T_INGR.match(l) if court else None
        if m:
            section, groupe = "ingredients", ""
            reste = m.group(1)
            if reste.lower().startswith("pour") and not r["portions_texte"]:
                lire_portions(r, reste)
            continue
        if RE_T_MATERIEL.match(l):
            section = "materiel"; continue
        if court and RE_T_ETAPES.match(l) and not re.match(r"^pr[ée]paration\s*:\s*\d", l, re.I):
            section = "etapes"
            sous = re.sub(r"^(pr[ée]paration|r[ée]alisation)\s*(?:de |du |des |d['’])?", "", l, flags=re.I).strip(" :")
            titre_etape = l.strip(" :") if sous else ""
            continue
        # "Pour 2 personnes :" sans intitulé "Ingrédients" : la liste commence ici
        if court and section != "ingredients" and re.match(
                r"^pour\s+(\d+|une?|deux|trois|quatre|cinq|six|huit|dix|douze|environ)\b.*:\s*$"
                if section is None else r"^pour\s+\d+\b.*:\s*$", l, re.I):
            if not r["portions_texte"]:
                lire_portions(r, l.rstrip(" :"))
            section, groupe = "ingredients", ""
            continue
        if section is None and court and re.match(r"^pour \d+", l, re.I):
            lire_portions(r, l); continue
        if section == "ingredients":
            if court and (l.endswith(":") or re.match(r"^pour (le|la|les|l['’])\b.*:", l, re.I)):
                groupe = l.split(":")[0].strip(); continue
            if re.fullmatch(r"\(.*\)", l) or len(l) > 160:
                continue  # parenthèse seule ou paragraphe de texte : pas un ingrédient
            ing = analyser_ingredient(l)
            ing["groupe"] = groupe
            r["ingredients"].append(ing)
        elif section == "etapes":
            if court and l.endswith(":") and not re.match(r"^\d+[.)]", l):
                titre_etape = l.strip(" :"); continue
            num = bool(re.match(r"^\d+\s*[.)-]\s*", l))
            t = re.sub(r"^(\d+\s*[.)-]|[_•*–-])\s*", "", l)
            if titre_etape:
                t = titre_etape + " : " + t; titre_etape = ""
            etapes.append((t, num))
    # si les étapes sont numérotées, ce qui suit la dernière étape numérotée = notes
    if sum(n for _, n in etapes) >= 2:
        der = max(i for i, (_, n) in enumerate(etapes) if n)
        r["etapes"] = [t for t, _ in etapes[:der + 1]]
        r["notes"] = " ".join(t for t, _ in etapes[der + 1:])
    else:
        r["etapes"] = [t for t, _ in etapes]
    pb.append("pas de fiche recette : lu depuis le texte de l'article (à vérifier)")


F_HTML = os.path.join(DIR, "html")


def extraire(url, infos):
    """Lit la page (copie locale si déjà téléchargée) et l'analyse."""
    os.makedirs(F_HTML, exist_ok=True)
    f = os.path.join(F_HTML, re.sub(r"[^a-z0-9]+", "_", url.lower())[-150:] + ".html")
    if os.path.exists(f):
        return analyser_page(url, open(f, encoding="utf-8").read(), infos)
    rep = get(url)
    if rep.status_code != 200:
        raise RuntimeError("HTTP %s" % rep.status_code)
    with open(f, "w", encoding="utf-8") as fo:
        fo.write(rep.text)
    return analyser_page(norm_url(rep.url), rep.text, infos)


# ---------------------------------------------------------------- modes
def echantillon(urls, n):
    """Choisit n recettes variées : catégories différentes et années différentes."""
    rnd = random.Random(42)
    par_cat = {}
    for u, v in urls.items():
        for c in v["categories_index"]:
            par_cat.setdefault(c, []).append(u)
    choix, annees = [], set()
    cats = list(par_cat)
    rnd.shuffle(cats)
    for c in cats:
        lst = sorted(par_cat[c], key=lambda u: rnd.random())
        lst.sort(key=lambda u: (re.search(r"/(\d{4})/", u) or [None, ""])[1] in annees)
        for u in lst:
            if u not in choix:
                choix.append(u)
                m = re.search(r"/(\d{4})/", u)
                annees.add(m.group(1) if m else "")
                break
        if len(choix) >= n:
            break
    return choix[:n]


def lancer(liste, urls, sortie, reessayer=False):
    recettes = load_json(sortie, {})
    echecs = load_json(F_ECHECS, {}) if sortie == F_RECETTES else {}
    a_faire = [u for u in liste if u not in recettes and (reessayer or u not in echecs)]
    print("%d déjà faites, %d à faire" % (len(liste) - len(a_faire), len(a_faire)))
    for i, u in enumerate(a_faire, 1):
        try:
            r = extraire(u, urls.get(u, {}))
        except Exception as e:
            echecs[u] = str(e)
            print("[%d/%d] ÉCHEC %s : %s" % (i, len(a_faire), u, e))
        else:
            recettes[u] = r
            echecs.pop(u, None)
            print("[%d/%d] %s%s" % (i, len(a_faire), r["titre"][:60],
                                    "  ⚠ " + "; ".join(r["problemes"]) if r["problemes"] else ""))
        save_json(sortie, recettes)
        if sortie == F_RECETTES:
            save_json(F_ECHECS, echecs)
    mal_lues = {u: r["problemes"] for u, r in recettes.items() if r["problemes"]}
    print("\nTerminé : %d recettes, %d échecs réseau, %d pages avec problèmes de lecture"
          % (len(recettes), len(echecs), len(mal_lues)))
    return recettes


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__); return
    if args[0] == "decouvrir":
        decouvrir(); return
    _robots.read()
    data = load_json(F_URLS, None)
    if data is None:
        decouvrir(); data = load_json(F_URLS, None)
    urls = data["urls"]
    if args[0] == "test":
        n = int(args[1]) if len(args) > 1 else 15
        if os.path.exists(F_TEST):
            os.remove(F_TEST)
        lancer(echantillon(urls, n), urls, F_TEST)
    elif args[0] == "relire":
        # relit les pages sans ingrédients ou sans étapes avec l'analyse à jour
        recettes = load_json(F_RECETTES, {})
        cibles = [u for u, r in recettes.items()
                  if {"aucun ingrédient trouvé", "aucune étape trouvée"} & set(r["problemes"])]
        for u in cibles:
            del recettes[u]
        save_json(F_RECETTES, recettes)
        lancer(list(urls), urls, F_RECETTES)
    elif args[0] == "tout":
        lancer(list(urls), urls, F_RECETTES, reessayer="--reessayer" in args)


if __name__ == "__main__":
    main()
