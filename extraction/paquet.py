#!/usr/bin/env python3
"""Après scrape.py :
  python3 paquet.py photos   # télécharge les photos en miniatures (reprise auto)
  python3 paquet.py paquet   # crée ../recettes-fee-stephanie.json à importer dans l'appli
"""
import base64, io, json, os, re, sys
from PIL import Image
import scrape

DIR = scrape.DIR
PHOTOS = os.path.join(DIR, "photos")
SORTIE = os.path.join(os.path.dirname(DIR), "recettes-fee-stephanie.json")
LARGEUR = 400


def ident(url):
    """Identifiant stable tiré de l'adresse : '2017/05/bacon-vegan'."""
    return re.sub(r"^https?://[^/]+/|\.html$", "", url).strip("/")


def fichier_photo(url):
    return os.path.join(PHOTOS, ident(url).replace("/", "_") + ".jpg")


def photos():
    os.makedirs(PHOTOS, exist_ok=True)
    scrape._robots.read()
    recettes = scrape.load_json(scrape.F_RECETTES, {})
    echecs = {}
    a_faire = [r for r in recettes.values() if r["photo"] and not os.path.exists(fichier_photo(r["url"]))]
    print("%d photos à télécharger" % len(a_faire))
    for i, r in enumerate(a_faire, 1):
        try:
            rep = scrape.get(r["photo"])
            if rep.status_code != 200:
                raise RuntimeError("HTTP %s" % rep.status_code)
            im = Image.open(io.BytesIO(rep.content)).convert("RGB")
            if im.width > LARGEUR:
                im = im.resize((LARGEUR, round(im.height * LARGEUR / im.width)), Image.LANCZOS)
            im.save(fichier_photo(r["url"]), "JPEG", quality=68, optimize=True, progressive=True)
            print("[%d/%d] ok %s" % (i, len(a_faire), r["titre"][:50]))
        except Exception as e:
            echecs[r["url"]] = str(e)
            print("[%d/%d] ÉCHEC %s : %s" % (i, len(a_faire), r["url"], e))
    scrape.save_json(os.path.join(DIR, "echecs-photos.json"), echecs)
    print("Terminé, %d échecs" % len(echecs))


def photos_secours():
    """Pour les photos introuvables (404) : on prend la première photo de l'article."""
    from bs4 import BeautifulSoup
    scrape._robots.read()
    recettes = scrape.load_json(scrape.F_RECETTES, {})
    echecs = scrape.load_json(os.path.join(DIR, "echecs-photos.json"), {})
    encore = {}
    for i, u in enumerate(list(echecs), 1):
        r = recettes.get(u)
        if not r or os.path.exists(fichier_photo(u)):
            continue
        try:
            f = os.path.join(scrape.F_HTML, re.sub(r"[^a-z0-9]+", "_", u.lower())[-150:] + ".html")
            if os.path.exists(f):
                page = open(f, encoding="utf-8").read()
            else:
                page = scrape.get(u).text
                os.makedirs(scrape.F_HTML, exist_ok=True)
                open(f, "w", encoding="utf-8").write(page)
            corps = BeautifulSoup(page, "html.parser").select_one(".post-entry")
            srcs = [im.get("src") or im.get("data-src") or "" for im in (corps.select("img") if corps else [])]
            srcs = [x for x in srcs if "/wp-content/uploads/" in x and x != r["photo"]]
            ok = False
            for src in srcs[:3]:
                rep = scrape.get(src)
                if rep.status_code == 200:
                    im = Image.open(io.BytesIO(rep.content)).convert("RGB")
                    if im.width > LARGEUR:
                        im = im.resize((LARGEUR, round(im.height * LARGEUR / im.width)), Image.LANCZOS)
                    im.save(fichier_photo(u), "JPEG", quality=68, optimize=True, progressive=True)
                    r["photo"] = src
                    ok = True
                    break
            if not ok:
                encore[u] = "aucune photo disponible dans l'article"
            print("[%d/%d] %s %s" % (i, len(echecs), "ok" if ok else "toujours sans photo", r["titre"][:50]))
        except Exception as e:
            encore[u] = str(e)
            print("[%d/%d] ÉCHEC %s : %s" % (i, len(echecs), u, e))
    scrape.save_json(scrape.F_RECETTES, recettes)
    scrape.save_json(os.path.join(DIR, "echecs-photos.json"), encore)
    print("Terminé, %d recettes toujours sans photo" % len(encore))


def est_phrase(g):
    """Ligne d'explication glissée dans la liste d'ingrédients (pas une quantité, une vraie phrase)."""
    t = g.get("texte") or g.get("nom") or ""
    if g.get("quantite") is not None:
        return False
    if len(t) > 40 and re.match(r"(note|bien s[uû]r|on (peut|trouve)|astuce|vous |je |j['’]|il |elle |c['’]est |le |la |les |ce |cette )", t, re.I):
        return True
    return len(t) > 70 and bool(re.search(r"[.!?]\s*$", t))


def paquet():
    recettes = scrape.load_json(scrape.F_RECETTES, {})
    data = {"format": "recettes-perso", "version": 1,
            "source": "https://www.lafeestephanie.com/index-recettes",
            "categories": [c["nom"] for c in scrape.load_json(scrape.F_URLS, {})["categories"]],
            "recettes": [], "photos": {}}
    for r in recettes.values():
        i = ident(r["url"])
        x = dict(r, id=i)
        # "Cuisine italienne", "Salade"… dans l'en-tête : type de plat, pas une erreur de lecture
        x["problemes"] = [p for p in r["problemes"] if not p.startswith("info non reconnue")]
        # on relit chaque ingrédient depuis son texte d'origine avec le découpeur à jour
        r = dict(r, ingredients=[dict(scrape.analyser_ingredient(g["texte"]), groupe=g.get("groupe", ""))
                                 for g in r["ingredients"]])
        etape = lambda g: g.get("quantite") is None and re.match(r"^\d+\s*[.)]\s+\S", g.get("texte", ""))
        etapes_egarees = [re.sub(r"^\d+\s*[.)]\s+", "", g["texte"]) for g in r["ingredients"] if etape(g)]
        if etapes_egarees:
            x["etapes"] = etapes_egarees + r["etapes"]
            x["problemes"] = x["problemes"] + ["étapes retrouvées dans la liste d'ingrédients (remises dans les étapes)"]
        reste = [g for g in r["ingredients"] if not etape(g)]
        phrases = [g["texte"] for g in reste if est_phrase(g)]
        ings = [g for g in reste if not est_phrase(g)]
        if phrases:
            x["notes"] = " ".join(phrases + ([r["notes"]] if r["notes"] else []))
        x["ingredients"] = [{k: v for k, v in g.items() if v not in (None, "", False) or k == "quantite"}
                            for g in ings]
        data["recettes"].append(x)
        f = fichier_photo(r["url"])
        if os.path.exists(f):
            im = Image.open(f)
            if im.width > 320:
                im = im.resize((320, round(im.height * 320 / im.width)), Image.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=62, optimize=True)
            data["photos"][i] = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    data["recettes"].sort(key=lambda r: r["titre"].lower())
    with open(SORTIE, "w", encoding="utf-8") as fo:
        json.dump(data, fo, ensure_ascii=False, separators=(",", ":"))
    print("écrit : %s (%d recettes, %d photos, %.1f Mo)" % (
        SORTIE, len(data["recettes"]), len(data["photos"]), os.path.getsize(SORTIE) / 1e6))


if __name__ == "__main__":
    {"photos": photos, "secours": photos_secours, "paquet": paquet}[sys.argv[1]]()
