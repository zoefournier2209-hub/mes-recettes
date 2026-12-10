"""Génère saison.js : mois de saison des fruits et légumes, d'après le calendrier
de l'ADEME (impactco2.fr, API fruitsetlegumes), plus les règles de reconnaissance
des ingrédients. Usage : python3 outils/generer_saison.py ademe.json"""
import json, sys

# Produits suivis : motif sur la clé normalisée (minuscules, sans accents, singulier approximatif) -> slug ADEME.
# Ne sont PAS jugés (disponibles toute l'année ou conservés) : ail, oignon, échalote, citron,
# fruits importés toute l'année, noix et fruits secs, dattes, maïs (souvent en boîte), champignons.
REGLES = [
    (r"^abricot", "abricot"), (r"^artichaut", "artichaut"), (r"^asperge", "asperge"),
    (r"^aubergine", "aubergine"), (r"^betterave", "betterave"), (r"^blette|^bette\b", "blette"),
    (r"^brocoli", "brocoli"), (r"^carotte", "carotte"), (r"^cassis", "cassis"),
    (r"^celeri", "celeri"), (r"^cerise", "cerise"),
    (r"^chou de bruxelle", "choudebruxelles"), (r"^chou[- ]fleur", "choufleur"),
    (r"^chou\b|^kale\b|^chou kale", "chou"),
    (r"^clementine", "clementine"), (r"^coing", "coing"), (r"^concombre", "concombre"),
    (r"^courgette", "courgette"), (r"^potiron|^potimarron|^citrouille", "potiron"),
    (r"^courge\b|^butternut|^courge butternut", "courge"),
    (r"^epinard|^pousse d'epinard", "epinard"), (r"^endive", "endive"), (r"^fenouil", "fenouil"),
    (r"^figue", "figue"), (r"^fraise", "fraise"), (r"^framboise", "framboise"),
    (r"^grenade", "grenade"), (r"^groseille", "groseille"), (r"^haricot vert", "haricotvert"),
    (r"^kaki", "kaki"), (r"^kiwi", "kiwi"),
    (r"^laitue|^salade verte|^romaine|^batavia|^sucrine|^feuille de salade|^feuille de laitue", "laitue"),
    (r"^mache", "mache"), (r"^mandarine", "mandarine"), (r"^melon", "melon"), (r"^mure\b", "mure"),
    (r"^myrtille", "myrtille"), (r"^navet", "navet"), (r"^nectarine", "nectarine"),
    (r"^orange\b", "orange"), (r"^pamplemousse", "pamplemousse"), (r"^panai", "panais"),
    (r"^pasteque", "pasteque"), (r"^peche\b", "peche"), (r"^petit poi", "petitpois"),
    (r"^poire\b", "poire"), (r"^poireau|^blanc de poireau|^vert de poireau", "poireau"), (r"^poivron", "poivron"),
    (r"^pomme\b(?! de terre)", "pomme"), (r"^prune|^quetsche|^mirabelle", "prune"),
    (r"^radi\b|^radis\b", "radis"), (r"^raisin\b", "raisin"), (r"^reine[- ]claude", "reineclaude"),
    (r"^rhubarbe", "rhubarbe"), (r"^salsifi", "salsifis"), (r"^tomate", "tomate"),
    (r"^topinambour", "topinambour"),
]

t = json.load(open(sys.argv[1]))
slugs = sorted({s for _, s in REGLES})
manque = [s for s in slugs if s not in t]
assert not manque, manque
out = ["// Généré par outils/generer_saison.py — ne pas modifier à la main.",
       "// Calendrier des fruits et légumes de saison en France : ADEME (impactco2.fr).",
       "const SAISON = {"]
out += [f'  {s}: [{json.dumps(t[s][0], ensure_ascii=False)}, {json.dumps(t[s][2])}],' for s in slugs]
out += ["};", "const REGLES_SAISON = ["]
out += [f"  [/{m}/, {json.dumps(s)}]," for m, s in REGLES]
out += ["];", ""]
open("saison.js", "w").write("\n".join(out))
print(len(slugs), "produits,", len(REGLES), "règles")
