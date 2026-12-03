# Sources du moteur et contrat OpenAPI

## Moteur construit et distribué

Le build unifié configure CMake depuis la racine du dépôt et construit `TimoxVirtualAsioEngine` dans `build_codex_110`. Cette cible prend le cœur audio dans `src/`. Lorsque MIDI est activé, elle prend aussi les sources MIDI dans `engine/src/`. Le canal actuel a MIDI désactivé dans `gui/artifacts.lock.json`. Le script du build unifié copie le binaire et son reçu dans les ressources backend de l’interface. Les vérifications de packaging contrôlent le pin et le SHA-256 avant la distribution. [Build unifié](../scripts/build-unified-preview.ps1) · [CMake racine](../CMakeLists.txt) · [Vérifications de packaging](../gui/scripts/verify-artifacts.cjs)

`engine/CMakeLists.txt` construit un exécutable autonome avec son propre `src/`. Ce sous-arbre correspond à l’extraction du 26 octobre 2026, qui inclut des modifications locales décrites dans le manifeste. La commande de vérification du manifeste prend cette extraction comme référence. [Extraction autonome](../engine/MIGRATION.md) · [CMake autonome](../engine/CMakeLists.txt)

Les contrôles des manifestes d’extraction signalent actuellement des écarts. La comparaison des fichiers versionnés donne 20 empreintes différentes pour `engine/` et 2 pour `pwar/`. Le premier écart signalé par chaque script concerne respectivement le contrat OpenAPI de l’extraction et le compte rendu de qualification PWAR. Les fichiers d’extraction conservent leurs références d’origine. Les vérifications du contrat GUI et de l’empaquetage 1.3.1 passent avec le verrou de release.

## Écarts sur les fichiers communs

Le décompte utilise `git ls-files src/ engine/src/`, limité aux fichiers directement sous chaque dossier, puis compare les SHA-256 pour chaque nom commun. L’étape 0 comptait 61 fichiers dans `src/` et 47 dans `engine/src/`. La tâche 7 a ajouté `connection_recovery_store.h` dans `src/`. Il y a toujours 41 noms communs, dont 17 différents au niveau des octets. Les différences de contenu ont été relues avec `git diff --no-index --ignore-cr-at-eol -- engine/src/<fichier> src/<fichier>`.

| Fichier | Nature de l’écart |
|---|---|
| `audio_configuration_store.cpp` | La racine persiste le sélecteur WASAPI `processName` et garde la lecture de l’identité historique PID, date de création et chemin. L’extraction exige l’identité historique. |
| `audio_controller.cpp` | La racine possède le cycle de vie de l’enregistrement WAV stéréo, l’écriture des sections RIFF et `fact`, les commandes de signal de test et la libération de l’enregistrement lors de changements d’état. Les chemins de préparation et de remplacement du graphe transportent ces états. |
| `audio_routing_runtime.cpp` | La racine alloue le générateur et les prises d’enregistrement dans le graphe. Elle groupe les copies WASAPI d’un même exécutable et mélange leurs flux sur des canaux logiques communs. |
| `control_api_server.cpp` | La racine expose les sélecteurs WASAPI par nom d’exécutable, la supervision des clients et des mesures, le générateur, l’enregistrement et l’API MIDI conditionnelle. La tâche 7 y ajoute la lecture et la mise à jour des données de transfert de pilote. |
| `engine_version.rc` | La racine inscrit le nom TimoxVasio et des versions littérales dans la ressource Windows. L’extraction utilise le nom TimoxVAudioEngine et les macros de son en-tête de version. |
| `main.cpp` | La racine protège les inclusions, la construction, l’attachement et l’arrêt MIDI par les options de compilation. L’extraction assemble le patchbay MIDI avec un backend éventuellement indisponible. |
| `native_audio_installed_transport_win32.cpp` | Fins de ligne uniquement. Le diff qui ignore CRLF est vide. |
| `persistent_routes.h` | La racine valide la capacité des ports WASAPI avec le nombre de canaux logiques du pont, avec repli sur le format négocié. L’extraction utilise le format négocié. |
| `physical_asio_host.cpp` | La racine rend conditionnelles la publication du temps de référence MIDI, la position du bloc et les appels de début et de fin de la base temporelle. Elle sépare les variantes de signature du callback ASIO selon la compilation. |
| `pwar_client_supervisor.cpp` | La racine conditionne PWAR au pin de build et sait retrouver le binaire du build unifié pour le développement. L’extraction impose le client adjacent au moteur et documente son propre contrôle de version du protocole pour les réponses et événements. |
| `software_clock_host.cpp` | La racine conditionne la publication de la base temporelle MIDI et clôt cette base si le démarrage du worker échoue. Les calculs de conversion des ticks et les chemins de démarrage et d’arrêt divergent. |
| `ssl12_control.cpp` | La racine ajoute la persistance des préférences du mélangeur, les commandes de tranches, d’envois et de monitoring, ainsi que l’état et le retour de lecture des commandes SSL 12. |
| `ssl12_protocol.cpp` | La racine compile les réglages de gain, panoramique, mute et solo en cellules de matrice SSL 12, avec des conversions pour le mélangeur principal et les envois. |
| `wasapi_backend.cpp` | Fins de ligne uniquement. Le diff qui ignore CRLF est vide. |
| `wasapi_bridge_configuration.cpp` | La racine accepte un nom d’exécutable stable ou l’identité historique, valide leur exclusivité et rejette plusieurs ponts configurés pour le même nom. |
| `wasapi_bridge_manager.cpp` | La racine résout les racines des arbres de processus d’un même exécutable, regroupe leurs sources, choisit la capacité logique requise et expose les PID correspondants. |
| `wasapi_device_enumerator.cpp` | Fins de ligne uniquement. Le diff qui ignore CRLF est vide. |

## Contrat et contrôle de dérive

Les trois documents OpenAPI déclarent la version documentaire `1.1.0`. À l’étape 0, ils avaient respectivement 14, 13 et 10 chemins. L’API de récupération de connexions ajoutée par la tâche 7 porte les nombres à **15** pour `api/`, **13** pour `engine/api/` et **11** pour `gui/api/`. Les quatre chemins MIDI sont absents de la projection GUI actuelle. Le contrat autonome diffère aussi sur le contenu des chemins communs. Il manque, notamment, l’apprentissage de l’horloge MIDI et les données de récupération.

Le build unifié projette déjà `api/openapi-v1.json` et `api/schemas/api-v1.json` dans `gui/api/`, en retirant les routes et schémas MIDI suivant le verrou de release. `gui/scripts/embed-openapi.js` prépare ensuite le contrat pour Swagger. Le test ajouté à `npm run contract-test` compare les deux documents versionnés avec la projection de la racine, en ignorant le formatage JSON. Une différence de contenu fait échouer la suite. [Projection de build](../scripts/build-unified-preview.ps1) · [Intégration Swagger](../gui/scripts/embed-openapi.js) · [Test de dérive](../gui/src/api-contract.test.cjs)

Après décision, la source proposée est `api/`. Extraire la projection existante dans `scripts/project-openapi.cjs` donnerait un point d’entrée commun au build et aux tests. Le script lirait le verrou de release, chargerait les deux documents racine et appliquerait la projection correspondant au profil de build.

- Mode `--write` pour écrire la projection dans la destination du build prise en argument, avec UTF-8 et formatage déterministe.
- Mode `--check` pour comparer les objets JSON attendus aux fichiers existants, nommer les fichiers en écart et retourner un code d’erreur.
- Un test pour chaque profil vérifie les quatre chemins MIDI, les références de schémas, l’API de récupération et le code d’erreur lorsque la projection diffère.

La décision validée conserve `engine/` comme instantané autonome, dont le manifeste continue à contrôler les ressources. Les évolutions de production partent de `api/` et sont répercutées dans la projection GUI. [Constats de l’étape 0](./adherences-verification.md)

Le contrat de production expose les limites d’horloge logicielle, les tailles de tampon proposées par le moteur, la compatibilité des types de port et les échelles de niveau. Les ports conservent leurs identifiants, `direction` et `channel`. Le moteur complète ces champs avec leur type, leur pilote et leur paire de canaux. `routeEndpoints` décrit aussi les ports des connexions sauvegardées lorsque le pilote ou l’application est absent. Les fractions de budget des callbacks s’ajoutent aux durées en nanosecondes. Ces champs sont optionnels sous l’API 1.1, et l’interface utilise les règles de compatibilité locales avec les moteurs plus anciens.
