# Installer « Mes recettes » sur votre téléphone

Aucune connaissance en code n'est nécessaire. Comptez environ 15 minutes, une seule fois.

L'installation se fait en trois temps :

1. **Mettre l'application en ligne** sur GitHub Pages (gratuit). Seule l'application y est publiée, sans les recettes.
2. **L'ajouter à l'écran d'accueil** du téléphone. Elle s'ouvre alors comme une vraie appli, même sans réseau.
3. **Importer le fichier de recettes** dans l'application. Les recettes restent uniquement sur votre téléphone.

---

## 1. Mettre l'application en ligne (GitHub Pages)

GitHub est un service gratuit qui héberge des sites simples. Vous créez le compte, et c'est moi qui y dépose les fichiers.

1. Allez sur **https://github.com/signup** et créez un compte gratuit (e-mail, mot de passe, nom d'utilisateur).
   Votre nom d'utilisateur apparaîtra dans l'adresse de l'appli, par exemple `zoe-recettes.github.io`.
2. Une fois connecté(e), ouvrez **https://github.com/new** pour créer un « dépôt » (un dossier en ligne) :
   - *Repository name* : `mes-recettes`
   - laissez **Public** coché (seul le code de l'appli s'y trouvera, pas les recettes) ;
   - ne cochez rien d'autre, puis appuyez sur **Create repository**.
3. Ouvrez **https://claude.ai/connect-github** et autorisez Claude à accéder à votre compte GitHub.
   Si on vous le demande, autorisez l'accès au dépôt `mes-recettes`.
4. Revenez dans cette conversation et écrivez-moi « c'est fait » avec votre nom d'utilisateur GitHub.
   **Je dépose alors les fichiers de l'application.**
5. Quand je vous le confirme, activez la publication :
   - ouvrez `https://github.com/VOTRE-NOM/mes-recettes/settings/pages` ;
   - sous **Build and deployment** → *Branch*, choisissez **main**, puis **/(root)**, et appuyez sur **Save** ;
   - attendez 1 à 2 minutes. Votre adresse sera : **`https://VOTRE-NOM.github.io/mes-recettes/`**

## 2. Ajouter l'appli à l'écran d'accueil

**iPhone**
1. Ouvrez l'adresse ci-dessus dans **Safari** (pas dans Chrome, ni dans l'app Claude).
2. Appuyez sur le bouton **Partager** (le carré avec une flèche vers le haut).
3. Choisissez **Sur l'écran d'accueil**, puis **Ajouter**.

**Android**
1. Ouvrez l'adresse dans **Chrome**.
2. Appuyez sur le menu **⋮** (en haut à droite).
3. Choisissez **Installer l'application** (ou **Ajouter à l'écran d'accueil**).

Une icône verte « Recettes » apparaît. **Utilisez toujours cette icône** pour ouvrir l'appli.

## 3. Importer les recettes (une seule fois)

1. Dans cette conversation, appuyez sur le fichier **recettes-fee-stephanie.json** que je vous envoie,
   puis enregistrez-le :
   - sur iPhone : *Enregistrer dans Fichiers* ;
   - sur Android : il va dans *Téléchargements*.
2. Ouvrez l'appli **depuis l'icône de l'écran d'accueil**.
3. Appuyez sur **Importer le fichier de recettes** et choisissez le fichier. L'import prend quelques secondes.

> ⚠️ Sur iPhone, l'appli de l'écran d'accueil et Safari ont chacune leur propre mémoire.
> Faites l'import **dans l'appli ouverte depuis l'icône**, sinon elle ne verra pas les recettes.

Une fois l'import fait, vous pouvez supprimer le fichier de votre téléphone.

### Ajouter un autre blog

Chaque blog a son propre fichier (par exemple **recettes-clem-foodie.json**).
Enregistrez-le comme ci-dessus, puis dans l'appli : ⚙︎ **Réglages** → **📥 Ajouter ou mettre à jour un blog** → choisissez le fichier.

- Les recettes s'**ajoutent** à celles des autres blogs. Si vous réimportez le fichier d'un blog déjà présent, sa version est remplacée, sans doublons.
- Planning, favoris et listes de courses sont conservés.
- Dès qu'il y a plusieurs blogs, un choix **« Tous les blogs / La Fée Stéphanie / Clem Foodie »** apparaît dans 📖 Recettes, dans « Avec ce que j'ai » et dans 🎲 Tirage.
- Dans les Réglages, le bouton **Retirer** enlève un blog de l'appareil (vous pourrez le réimporter plus tard).

---

## Au quotidien

- **📅 Semaine** : votre planning midi et soir.
  - **＋ Choisir** : vous choisissez une recette ; **🎲** : l'appli en tire une au sort.
  - **− / +** : nombre de personnes pour ce repas. Les quantités de la recette et des courses s'adaptent.
  - **🔓 / 🔒** : verrouille un repas, que le tirage ne remplacera pas.
- **🎲 Tirage** :
  - choisissez des catégories de l'index (les mêmes pour tous les repas, ou des catégories différentes pour les midis et les soirs) ;
  - ajoutez si vous voulez un temps maximum, un ingrédient voulu ou à éviter, ou seulement vos favoris ;
  - tirez **une recette**, ou **remplissez toute la semaine** d'un coup.
  - Une recette ne revient jamais à moins de 3 semaines d'écart.
- **🛒 Courses** : la liste se construit toute seule à partir du planning de la semaine.
  - Les quantités identiques sont additionnées (g et kg, ml et l, cuillères…) et les articles sont classés par rayon.
  - **🏠 Préparer** (à la maison) : touchez « J'ai déjà » sur ce que vous avez. Ce que vous avez indiqué dans
    🧺 Avec ce que j'ai est reconnu automatiquement. Sel, épices, huile… sont rangés à part dans « À vérifier ».
  - **🛒 Au magasin** : grandes cases à toucher, seulement ce qui reste à acheter ; un article touché part dans
    « Dans le panier » (bouton « Annuler » quelques secondes). L'écran reste allumé.
  - Touchez un article pour voir les recettes concernées, changer la quantité ou le rayon.
  - Ajoutez vos propres articles (papier toilette…) ; « ☆ Mes habituels » les propose chaque semaine d'un geste.
  - **⋯** : partager ce qui reste à acheter, vider le panier, gérer vos habituels.
- **📖 Recettes** : recherche par nom ou ingrédient, filtres par catégorie, temps et favoris (★).
  - **🧺 Avec ce que j'ai** : indiquez ce que vous avez dans le frigo et les placards. L'appli propose les recettes qui
    utilisent ces ingrédients, en commençant par celles où il manque le moins de choses, et affiche ce qui manque.
    Votre liste est gardée d'une fois sur l'autre.
    Pas besoin de taper : ouvrez « Choisir par catégorie » (Légumes, Pâtes et riz, Légumineuses…) et touchez
    les ingrédients que vous avez. Touchez à nouveau pour les retirer.
    Par défaut, seules les recettes qui contiennent **tous** les ingrédients choisis s'affichent ; touchez
    « Avec au moins un » pour élargir.

## Saison et nutrition

- **🍂 De saison** : dans 📖 Recettes, « Avec ce que j'ai » et 🎲 Tirage. Une recette est « de saison » quand tous ses fruits et légumes frais le sont ce mois-ci, d'après le calendrier de l'ADEME (impactco2.fr). Les produits surgelés, en boîte ou séchés, et les basiques (ail, oignon, échalote, citron, fruits secs, fruits importés toute l'année), ne comptent pas. La fiche d'une recette indique ce qui n'est pas de saison, et à quelle période ça l'est.
- **💪 🌾 🍬 🍞 🔥 Filtres nutrition** : riche en protéines (au moins 20 % des calories), riche en fibres (au moins 3 g pour 100 kcal), peu de sucres (5 g au plus pour 100 g), pauvre en glucides (20 g au plus par portion) et calories par portion. Seules les recettes dont l'estimation est fiable sont retenues.
- **📊 Valeurs nutritionnelles** : bouton dans chaque fiche recette. Ce sont des estimations calculées à partir de la table Ciqual de l'Anses (ingrédients crus), à ± 20 % environ. « Détail du calcul » montre l'aliment retenu et le poids compté pour chaque ingrédient.

## Sauvegarder vos données

Votre planning, vos favoris et vos listes sont enregistrés **uniquement sur ce téléphone**.
De temps en temps, faites une sauvegarde :

- **⚙︎ Réglages** → **Exporter une sauvegarde** : envoyez le fichier vers Google Drive, par e-mail, etc.
- Pour la remettre (nouveau téléphone, par exemple) : **⚙︎ Réglages** → **Restaurer une sauvegarde**.

## Mises à jour

Si je modifie l'application, la nouvelle version s'installe d'elle-même la prochaine fois que vous l'ouvrez avec du réseau.
Vos recettes et vos données sont conservées.
