# TimoxVasio — vérification avant la refonte Atelier

Audit du 3 décembre 2026 sur `main`, au commit `52d110d` (`1.3.1-alpha.1`). La racine a été contrôlée avec `git rev-parse --show-toplevel`. `git status --short --branch` montrait des modifications documentaires et deux images locales avant l’audit. Les vérifications portent sur le code actuel, avec un navigateur isolé et un moteur simulé.

## État de départ

| Vérification dans `gui/` | Résultat |
|---|---|
| `CI=true npm run react-test -- --watchAll=false --runInBand` | 187 tests réussis, 29 suites. |
| `npm run contract-test` | 7 tests réussis. |
| `npm run react-build` | Compilation réussie. Build React utilisé pour les captures. |

Captures Chromium à 1 360 × 860, avec un graphe et un module SSL 12 simulés. Les PNG restent dans le dossier local `build/`.

| Vue | Clair | Sombre |
|---|---|---|
| Routage | [Capture](../build/adherences-clair-routage.png) | [Capture](../build/adherences-sombre-routage.png) |
| À propos | [Capture](../build/adherences-clair-a-propos.png) | [Capture](../build/adherences-sombre-a-propos.png) |
| SSL 12 | [Capture](../build/adherences-clair-ssl12.png) | [Capture](../build/adherences-sombre-ssl12.png) |

## Verdicts par tâche

### 1. Sélecteurs de tests — partiellement confirmé

Comptage par analyse AST avec `@babel/parser` et `@babel/traverse` déjà présents dans `gui/node_modules`. Visiter les appels à `querySelector` et `querySelectorAll`, puis rechercher une classe dans le premier argument littéral ou dans les parties statiques d’un gabarit. Les valeurs d’attribut sont écartées du comptage des classes. Un sélecteur dynamique dans `App.test.js` reste à examiner pendant la migration.

| Fichier dans `gui/src/` | Appels DOM | Sélecteurs avec classe | Sélecteurs avec attribut `role` | Requêtes Testing Library par rôle ou libellé |
|---|---:|---:|---:|---:|
| `App.test.js` | 345 | 239 | 10 | 0 |
| `RoutingPatchbay.test.js` | 152 | 91 | 8 | 0 |
| `Ssl12Workspace.test.js` | 39 | 6 | 0 | 0 |
| Total | 536 | 336 | 18 | 0 |

La dépendance aux classes est **confirmée**. L’affirmation selon laquelle aucun test ne cible un rôle ou un libellé est **infirmée**. Il existe notamment des sélecteurs `[role=…]` et des recherches manuelles par texte ou `aria-label`. `rg -n 'testing-library' gui/package.json gui/package-lock.json` trouve le greffon ESLint dans le verrou, sans dépendance de requêtes Testing Library déclarée dans `gui/package.json`.

### 2. Tokens et contrastes — confirmé

`rg -n '^:root|\.App \{|\.patchbay \{'` sur les cinq feuilles confirme les blocs de variables dans `App.css:226,491`, `ProfessionalTheme.css:2`, `Workspace.css:21`, `DarkTheme.css:28,203` et `RoutingPalette.css:2`. `rg -o --no-filename -g '*.css' '#[0-9a-fA-F]{3,8}\b' gui/src` donne 662 hexadécimaux. La même expression appliquée à `routing-appearance.js` en donne 37. Les couleurs de séries et de câbles sont encore présentes dans `AnalysisTimeline.js` et `RoutingPatchbay.js`.

`getComputedStyle` confirme les couleurs de `App.css:135–143` et `Ssl12Workspace.css:7,12` en navigation réelle. Rapports calculés à partir de la luminance relative sRGB, avec composition du fond translucide des cartes « À propos » sur le panneau.

| Élément | Clair | Sombre |
|---|---:|---:|
| Numéro de version sur une carte « À propos » | 2,41:1 | 9,90:1 |
| Description sur une carte « À propos » | 2,05:1 | 8,43:1 |
| Valeur dans le récapitulatif « À propos » | 1,08:1 | 13,97:1 |
| Statut SSL 12 « Connected » | 1,56:1 | 9,66:1 |
| Message d’erreur SSL 12 | 2,09:1 | 7,19:1 |

Ces valeurs sont celles de départ. Le contraste de l’annexe devra être vérifié après application des tokens.

### 3. État de configuration partagé — confirmé

`rg -n 'configurationDirty|applyConfiguration|const \[engine|const \[notice' gui/src/App.js` localise l’état moteur, les transactions de configuration et les actions d’application. La barre du graphe est montée depuis `RoutingPatchbay.js`, dans `PatchbayGraphToolbar.js`. `rg -n 'window\.vasio' gui/src -g '!*.test.*'` donne 40 lignes dans `App.js`, 13 dans `Ssl12Workspace.js`, 5 dans `PwarDialog.js`, 2 dans `AudioRecordingPanel.js` et 1 dans `MidiWorkspace.js`. Le dernier cas est une injection avec valeur de repli pour un module inactif.

### 4. Responsabilités de `RoutingPatchbay.js` — confirmé

`(Get-Content gui/src/RoutingPatchbay.js).Length` donne 1 279 lignes. `rg -n 'permitted|patchbay.layout|RoutingLinkDrawing|renderPorts|renderNode|Channel matrix|patchbay-context-menu' gui/src/RoutingPatchbay.js` repère les règles à la ligne 14, le dessin des câbles à la ligne 45, le stockage de disposition à la ligne 295, les ports à la ligne 654, les nœuds à la ligne 696 et le menu à la ligne 1188. Le placement des libellés, le tracé Circuit et l’auto-disposition ont déjà des modules séparés. La matrice s’ouvre depuis l’édition d’une connexion, dans le dialogue déclaré aux lignes 1151–1158.

### 5. Navigation décrite en données — confirmé

`rg -n 'ssl12ModuleInstalled|\[.configuration., .Audio setup.' gui/src/App.js` repère le tableau des sections au rendu de la navigation, ligne 1100, et l’insertion conditionnelle de SSL 12. Il n’existe pas de registre séparé pour ces entrées.

### 6. Règles audio et contrat moteur — partiellement confirmé, décision requise

| Constat vérifié | Commande ou lecture | Résultat et verdict |
|---|---|---|
| Bornes de l’horloge logicielle recopiées | `rg -n '8000\|384000\|8192' gui/src/App.js src/audio_controller.cpp src/audio_configuration_store.cpp` | **Confirmé.** Bornes dans la validation et la saisie GUI, ainsi que côté moteur. |
| Tailles de buffer définies uniquement par la vue | `gui/src/App.js:949–971`, `src/control_api_server.cpp:129–145`, `gui/api/schemas/api-v1.json:858–878` | **Partiellement confirmé.** Le moteur fournit déjà tailles min/max/préférée, granularité et fréquences. La GUI les consomme. Les puissances de deux proposées dans la branche `granularity === -1` restent une liste locale. |
| Compatibilité des routes et seuil de présence dans la vue | `rg -n 'permitted\|-90\|shortTermLufs' gui/src/RoutingPatchbay.js` | **Confirmé.** Table `permitted`, seuil `−90 dBFS` pour port et câble, échelles et normalisation locales. |
| Budget du callback en unités de 100 ns | `gui/src/AnalysisTimeline.js:77–84`, `gui/src/App.js:1242–1246`, `src/control_api_server.cpp:638–641`, schéma GUI `worstNs` | **Infirmé.** Les durées de callback et le budget de bloc sont en nanosecondes. La division par `10 000 000` dans Timeline combine la conversion `1e9` et le facteur `100` du pourcentage. Les durées WASAPI `bufferDuration100ns` sont distinctes. En revanche, la fraction du budget est calculée côté GUI. |
| Identifiants analysés et endpoints à structurer | `rg -n 'physical:\|virtual:\|wasapi:' gui/src/hardware-transfer.js gui/src/App.js gui/src/RoutingPatchbay.js`; schéma GUI `endpoint`, lignes 830–856 | **Partiellement confirmé.** Des vues découpent les identifiants. Le moteur fournit déjà `direction` et `channel`, et les endpoints physiques sont regroupés sous leur pilote. `stereoPairId` existe pour des éléments de mesure, sans être un champ de l’endpoint générique. |

Avant la tâche 6, valider une extension du contrat existant qui réutilise `clockCapabilities`, `bufferSizes`, `direction` et `channel`. La correction d’unité est documentaire. La décision sur une fraction de callback additionnelle et sur les champs de métadonnées manquants doit être prise avec le choix de contrat de la tâche 9.

### 7. Stockage de données audio — confirmé

`rg -n 'HARDWARE_TRANSFER_KEY|migrationLogKey|saveHardwareTransfer|readHardwareTransfer|localStorage' gui/src/hardware-transfer.js gui/src/App.js` confirme la lecture, l’écriture et la suppression du plan `timoxvasio.hardware-transfer.v1`, ainsi que la persistance du journal `timoxvasio.connection-migrations.v1`. La recherche de ces fonctions et des noms `hardwareTransfer` / `connectionMigrations` dans la persistance et le contrat moteur n’a révélé aucun équivalent. Les préférences de présentation sont déjà stockées sous des clés distinctes.

### 8. Passerelle Electron et SSL 360° — confirmé

`rg -n 'httpRequest|executeCommand|ssl12Request|ssl360' gui/electron/preload.js gui/electron/main.js gui/src -g '!*.test.*'` confirme les trois méthodes génériques. En plus de la console, `App.js` utilise `executeCommand` pour le reset, les mesures et le signal de test, `AudioRecordingPanel.js` pour l’enregistrement, `PwarDialog.js` pour le pont réseau et `Ssl12Workspace.js` utilise `ssl12Request` pour le module. La gestion SSL 360° est déjà dans un fichier dédié, `gui/electron/ssl360-processes.js`, mais reste orchestrée par `main.js:293–333` avec arbitrage du propriétaire et journalisation. Son emplacement doit être évalué en préservant cet arbitrage.

### 9. Copies du moteur et d’OpenAPI — partiellement confirmé, décision requise

- **Copies du moteur confirmées.** `git ls-files src/` et `git ls-files engine/src/`, limités aux fichiers directement sous chaque dossier, donnent 61 et 47 fichiers, dont 41 noms en commun. `Get-FileHash` sur les 41 paires donne **17 écarts**, et non 19. `engine/MIGRATION.md` confirme l’extraction du 26 octobre. `scripts/build-unified-preview.ps1:36–55` configure le build livré depuis la racine. `CMakeLists.txt:327,340–403` utilise `src/` pour le cœur du moteur et des sources MIDI dans `engine/src/` pour les cibles concernées. L’installateur empaquette les binaires épinglés par `gui/artifacts.lock.json`. Le rapport détaillé devra classifier les 17 écarts effectivement présents.
- **Décompte OpenAPI confirmé.** `node` et `Object.keys(spec.paths).length` donnent respectivement 14, 13 et 10 chemins pour `api/`, `engine/api/` et `gui/api/`, tous en version de document `1.1.0`. `gui/api/` ne déclare pas les chemins MIDI. L’appel HTTP direct attribué à `midi-model.js` est **infirmé**. Les deux occurrences trouvées par `rg -n '/api/v1/midi' gui/src/midi-model.js` sont des commentaires. Les appels du composant dormant passent par l’objet `api` de `MidiWorkspace.js`.
- **Génération existante vérifiée.** `scripts/build-unified-preview.ps1:69–94` copie le contrat racine vers `gui/api/`, retire les routes et schémas MIDI si le module est désactivé et copie le résultat à côté du moteur. Une comparaison Node des objets JSON, avec tri récursif des clés après les mêmes suppressions, donne **zéro différence** avec les deux fichiers GUI actuels, OpenAPI et schéma. `gui/scripts/embed-openapi.js` empaquette ensuite ces données pour Swagger. Ajouter un deuxième générateur serait redondant. Il reste à décider si le test de dérive doit étendre le mécanisme existant au contrat autonome de `engine/` ou conserver cette extraction comme un instantané indépendant.

## Suite soumise à accord

La migration des tests peut porter sur les sélecteurs de structure avérés. Plusieurs sous-constats sont infirmés, notamment l’absence totale de requêtes par rôle ou libellé, l’unité du callback et l’appel HTTP attribué à `midi-model.js`. Les écarts sur les capacités moteur et sur la génération d’OpenAPI suspendent les tâches 6 et 9 jusqu’à décision. Le code de l’interface et du moteur, la configuration installée et les processus audio sont restés intacts pendant l’étape 0.
