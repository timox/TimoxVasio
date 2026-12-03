# Vérification préalable au système de design Atelier

Vérification du 3 décembre 2026 dans `C:/Users/timo/Documents/GitHub/TimoxVasio`, sur `main` à `0e2430d`, avec les changements locaux existants. `git rev-parse --show-toplevel` et `git status --short` ont été contrôlés avant les tests.

| Prérequis | Commande ou fichier examiné | Résultat et verdict |
|---|---|---|
| Feuille de tokens unique, importée en premier | `gui/src/index.js:3`, `gui/src/theme/tokens.css:1` et `:1003`, `rg -n '^\s*:root' gui/src -g '*.css'` et lecture des blocs `.App` | **Partiellement satisfait.** `tokens.css` est le premier import CSS et contient les tokens de l’annexe A. Les blocs `.App` examinés ne redéfinissent pas les variables globales. `DarkTheme.css:33` contient encore `:root[data-timox-dark]`, qui applique les couleurs de fond et de texte à la racine. Cinq entrées typographiques de l’annexe B sont absentes sous leur nom demandé (`--text-workspace-title`, `--text-kicker`, `--text-level`, `--text-readout`, `--text-code`). Leur ajout est prévu par le lot 1. |
| Couleurs littérales limitées aux tokens et aux tests | `rg -l '#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?)\(' gui/src -g '*.css' -g '*.js' -g '!*.test.js'` | **Satisfait.** Le seul fichier trouvé est `gui/src/theme/tokens.css`. |
| Tests indépendants des classes CSS | Recherche `querySelector` et `querySelectorAll` dans `App.test.js`, `RoutingPatchbay.test.js` et `Ssl12Workspace.test.js`, puis `npm run react-test -- --watchAll=false --runInBand` dans `gui/` | **Partiellement satisfait.** Les 191 tests passent sur 31 suites. La recherche compte 3 lignes avec des sélecteurs de classe dans `App.test.js` (`:1142`, `:1143`, `:1153`) et 18 dans `RoutingPatchbay.test.js`, y compris les sélecteurs combinant identifiants de test et classes. Aucune dans `Ssl12Workspace.test.js`. Les assertions restantes portent notamment sur les étiquettes, les vu-mètres et les animations de câble, en plus des poignées et chemins React Flow. |
| Couche cliente unique | `rg -l 'window\.vasio' gui/src -g '!*.test.js'`, `EngineClientProvider.js:9` et `:321`, `App.js:31` et `:46` | **Satisfait.** Seul `engine-client.js` accède directement à `window.vasio`. `useEngineSession` expose la session et le brouillon de configuration aux vues via le fournisseur. |
| Graphe découpé et règles hors des vues | Imports de `RoutingPatchbay.js:10–18`, `PatchbayNode.js:4`, appels à `routeAllowed` dans `RoutingPatchbay.js:518` et `:725` | **Satisfait.** Le menu, le nœud, les ports, le câble et la barre d’outils ont leurs propres modules. La compatibilité des routes est fournie par `audio-capabilities.js`. |
| Navigation décrite en données | `gui/src/navigation.js` | **Satisfait.** Les neuf entrées ont les champs `id`, `label`, `icon` et `isAvailable`. Les icônes sont encore à définir. SSL 12 dépend de la présence du module et le MIDI est absent de la liste. |

`npm run contract-test` passe également dans `gui/` (8 tests).

Le bloc racine de `DarkTheme.css` touche les fondations de style dont dépendent les lots 1 à 4. Les sélecteurs de classe restants touchent en particulier le graphe, la barre de routage et la vérification de leur rendu. Conformément à l’étape 0, les lots concernés attendent une décision sur la correction de ces deux prérequis. Cette étape a uniquement ajouté ce rapport.

## Contraste de départ

Un calcul de luminance sRGB à partir des valeurs de `tokens.css`, en appliquant les surcharges sombres et leur héritage, trouve un écart sur les couples de tokens contrôlés. Le câble coupé (`--cable-muted` sur `--routing-canvas`) atteint **2,81:1 en clair** et **5,53:1 en sombre**, pour un minimum de **3:1**. Le contrôle porte sur les valeurs des tokens. Les couleurs mélangées, les opacités et les états effectivement rendus restent à vérifier au lot 5.

## Après validation de l’étape 0

Le bloc racine de `DarkTheme.css` a été retiré. Les tests emploient désormais des noms accessibles pour les actions, ainsi que des identifiants de test et attributs SVG pour les dessins décoratifs et la simulation des dimensions React Flow sous jsdom. Les 191 tests passent après cette correction.

La mesure de référence avant le lot 3 donne **800 px** de hauteur utile à **1920 × 1080**. Playwright a ouvert la vue Routing de l’interface de développement et mesuré la zone « Graphical connections » via `getBoundingClientRect()` (haut 221 px, bas 1021 px). La mesure de mise en page a été effectuée sans connexion au moteur.

Après le lot 3, la même mesure donne **955 px** (haut 117 px, bas 1072 px), soit **155 px de plus**. Le résultat a été reproduit avec une liaison ASIO fictive. Dans ce scénario, Maj+F10 ouvre le menu du câble focalisé et la flèche bas déplace le focus vers « Mute ».

La vérification finale avec Playwright a exercé la coupure et la suppression d’une liaison par raccourci, l’annulation du brouillon, l’ouverture des fenêtres d’apparence et de matrice depuis le câble, le déplacement d’un bloc par les flèches et les dimensions de la minicarte. Les tests React couvrent le réattachement via les champs de la fenêtre « Modify connection… » et la sélection seule, qui laisse les fenêtres fermées. Ces vérifications utilisent une liaison fictive.
