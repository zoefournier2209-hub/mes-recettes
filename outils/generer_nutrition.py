"""Génère nutrition.js (table Ciqual réduite + règles) à partir de ciqual.json et regles_nutrition.py.
Usage : python3 generer_nutrition.py chemin/ciqual.json"""
import json, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from regles_nutrition import R, SEC, CUIT
T = json.load(open(sys.argv[1]))
codes = set()
for motif, code, piece, cs, u in R:
    if code: codes.add(code)
    for k in (SEC, CUIT, "_zeste_code", "_cube_code", "_animal"):
        if k in u: codes.add(u[k])
def vals(c):
    t = T[c]; z = lambda x: 0 if x is None else x
    kcal = t["kcal"] if t["kcal"] is not None else round(4 * z(t["prot"]) + 4 * z(t["gluc"]) + 9 * z(t["lip"]) + 2 * z(t["fib"]), 1)
    return [kcal] + [round(z(t[k]), 3) for k in ("prot", "gluc", "sucres", "lip", "fib", "sel")]
manquants = [c for c in codes if c not in T]
assert not manquants, manquants
out = ["/* Valeurs nutritionnelles estimées — généré par outils/generer_nutrition.py, ne pas modifier à la main.",
       "   Source : Table de composition nutritionnelle des aliments Ciqual, Anses (licence ouverte Etalab).",
       "   CIQUAL[code] = [nom, kcal, protéines, glucides, sucres, lipides, fibres, sel] pour 100 g. */",
       "const CIQUAL = {"]
for c in sorted(codes, key=int):
    out.append(f'  "{c}": {json.dumps([T[c]["nom"]] + vals(c), ensure_ascii=False)},')
out.append("};")
out.append("/* [motif sur la clé de l'ingrédient, code Ciqual, poids d'une pièce (g), poids d'une c. à s. (g), autres unités] */")
out.append("const REGLES_NUTRI = [")
for motif, code, piece, cs, u in R:
    out.append(f"  [/{motif}/, {json.dumps(code)}, {json.dumps(piece)}, {json.dumps(cs)}, {json.dumps(u, ensure_ascii=False)}],")
out.append("];")
open(os.path.join(os.path.dirname(__file__), "..", "nutrition.js"), "w", encoding="utf-8").write("\n".join(out) + "\n")
print(len(codes), "aliments,", len(R), "règles")
