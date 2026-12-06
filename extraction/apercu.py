#!/usr/bin/env python3
"""Fabrique une page HTML lisible à partir d'un fichier JSON de recettes.
Usage : python3 apercu.py test.json apercu-test.html"""
import json, sys, html

src, dst = sys.argv[1], sys.argv[2]
data = json.load(open(src, encoding="utf-8"))
photos = {}
if data.get("format") == "recettes-perso":           # paquet final : photos intégrées
    photos = data["photos"]
    garder = set(json.load(open(sys.argv[3], encoding="utf-8"))) if len(sys.argv) > 3 else None
    data = {r["url"]: r for r in data["recettes"] if garder is None or r["url"] in garder}
e = lambda s: html.escape(str(s if s is not None else ""))


def q(i):
    if i["quantite"] is None:
        return "<span class=vide>—</span>"
    v = ("%g" % i["quantite"]).replace(".", ",")
    if i.get("quantite_max"):
        v += "–" + ("%g" % i.get("quantite_max")).replace(".", ",")
    return e(v)


blocs = []
for r in data.values():
    temps = " · ".join(x for x in [
        "prép. %s min" % r["temps_preparation_min"] if r["temps_preparation_min"] is not None else "",
        "cuisson %s min" % r["temps_cuisson_min"] if r["temps_cuisson_min"] is not None else "",
        "repos %s min" % r["temps_repos_min"] if r["temps_repos_min"] is not None else "",
        ("total %s%s min" % ("≈ " if r.get("temps_total_calcule") else "", r["temps_total_min"]))
        if r["temps_total_min"] is not None else ""] if x) or "<span class=vide>non indiqué</span>"
    lignes = "".join(
        "<tr><td>%s</td><td>%s</td><td>%s%s</td><td class=g>%s</td></tr>" % (
            q(i), e(i.get("unite", "")), e(i["nom"]), " <i>(facultatif)</i>" if i.get("facultatif") else "",
            e(i.get("groupe", ""))) for i in r["ingredients"])
    etapes = "".join("<li>%s</li>" % e(t) for t in r["etapes"])
    pb = "".join("<li>%s</li>" % e(p) for p in r["problemes"])
    blocs.append(f"""
<article class="{'texte' if r['lecture'] == 'texte' else 'fiche'}">
 <img src="{e(photos.get(r.get('id'), r['photo']))}" loading=lazy alt="">
 <div>
  <h2><a href="{e(r['url'])}">{e(r['titre'])}</a></h2>
  <p class=meta><b>Lu depuis :</b> {'la fiche recette' if r['lecture'] == 'fiche' else 'le texte de l’article'}
   · <b>Catégories :</b> {e(', '.join(r['categories']))}</p>
  <p class=meta><b>Portions :</b> {e(r['portions']) if r['portions'] else '<span class=vide>—</span>'}
   <span class=g>(« {e(r['portions_texte'])} »)</span> · <b>Temps :</b> {temps}
   <br><span class=g>Texte d'origine : {e(' | '.join(r['temps_texte']))}</span></p>
  {'<ul class=pb>' + pb + '</ul>' if pb else ''}
  <table><tr><th>Qté</th><th>Unité</th><th>Ingrédient</th><th>Groupe</th></tr>{lignes}</table>
  <ol>{etapes}</ol>
  {'<p class=notes><b>Notes :</b> ' + e(r['notes']) + '</p>' if r['notes'] else ''}
 </div>
</article>""")

n_texte = sum(1 for r in data.values() if r["lecture"] == "texte")
n_pb = sum(1 for r in data.values() if [p for p in r["problemes"] if "à vérifier" not in p])
page = f"""<!doctype html><html lang=fr><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<title>Aperçu de l'extraction</title>
<style>
body{{font:15px/1.45 system-ui,sans-serif;margin:0;padding:16px;background:#f6f4ef;color:#222}}
h1{{font-size:1.4em}} article{{display:flex;gap:16px;background:#fff;border-radius:10px;padding:14px;margin:14px 0;border-left:6px solid #5a9a5a}}
article.texte{{border-left-color:#e0a030}} article img{{width:160px;height:160px;object-fit:cover;border-radius:8px;flex:none}}
h2{{margin:0 0 6px;font-size:1.15em}} a{{color:#2b5d2b}} .meta{{margin:4px 0;font-size:.92em}}
.g{{color:#777}} .vide{{color:#bbb}} table{{border-collapse:collapse;margin:8px 0;font-size:.9em;width:100%}}
td,th{{border-bottom:1px solid #eee;padding:3px 6px;text-align:left;vertical-align:top}} th{{background:#f0f0f0}}
td:first-child{{text-align:right;white-space:nowrap}} ol{{font-size:.92em;padding-left:22px}}
.pb{{background:#fff6e0;border-radius:6px;padding:6px 6px 6px 24px;font-size:.9em;margin:6px 0}}
.notes{{font-size:.9em;color:#555}} .leg span{{display:inline-block;width:12px;height:12px;border-radius:2px;margin:0 4px 0 10px;vertical-align:middle}}
@media(max-width:640px){{article{{flex-direction:column}} article img{{width:100%;height:180px}}}}
</style>
<h1>Aperçu de l'extraction — {len(data)} recettes</h1>
<p class=leg><span style="background:#5a9a5a"></span>lue depuis la fiche recette du site
<span style="background:#e0a030"></span>lue depuis le texte de l'article ({n_texte}, à vérifier)
· {n_pb} avec un champ manquant (ingrédients, étapes ou photo)</p>
<p class=g>« — » = information absente de la page (rien n'est inventé). Cliquez un titre pour comparer avec l'original.</p>
{''.join(blocs)}
</html>"""
open(dst, "w", encoding="utf-8").write(page)
print("écrit :", dst)
