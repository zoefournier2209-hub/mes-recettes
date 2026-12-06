# Scripts d'extraction (usage personnel)

À lancer depuis ce dossier, avec Python 3, `requests`, `beautifulsoup4` et `Pillow` :

    python3 scrape.py decouvrir   # liste des recettes (index + catégories complètes)
    python3 scrape.py test 15     # essai sur 15 recettes -> test.json
    python3 scrape.py tout        # tout extraire -> recettes.json (reprise automatique)
    python3 scrape.py relire      # relit les pages sans ingrédients/étapes
    python3 paquet.py photos      # miniatures des photos
    python3 paquet.py secours     # photo de l'article quand la photo principale manque
    python3 paquet.py paquet      # fichier recettes-fee-stephanie.json à importer dans l'appli

Les données extraites ne sont pas publiées ici.
