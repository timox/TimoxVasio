# Profils-graphes manuels, suppression des rapprochements par nom — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** TimoxVasio ne rapproche plus jamais une application, une connexion ou un nombre de canaux d'après un nom d'exécutable ; l'utilisateur enregistre des profils-graphes et les applique à la main à des processus qu'il désigne, le moteur contrôle la concordance.

**Architecture:** l'identité d'un client ASIO devient strictement `(pid, processStart)`. Le pilote reçoit son nombre de canaux du moteur (valeur par défaut globale, ou celle d'un nœud de profil appliqué) au lieu de lire `application-profiles.json`. Les connexions actives portent des identifiants de PID. Un profil est un document-graphe (nœuds + connexions) stocké par le moteur, chargé et sauvegardé depuis TimoxVasio ; l'appliquer exige une liaison manuelle nœud → processus.

**Tech Stack:** C++20 (moteur, pilote ASIO), API HTTP/WebSocket `vasio.api.v1`, Electron/React (GUI), Jest, tests CTest.

**Spec:** décisions de l'utilisateur, conversation du 2026-12-10 (reprises ci-dessous ; pas d'autre document).

## Décisions (la spécification)

1. Aucun rapprochement automatique par nom d'exécutable, nulle part : ni pilote, ni moteur, ni GUI, ni outil tiers.
2. Un profil est un **graphe** : un nom libre, un ensemble de nœuds (type de nœud, application ciblée, éléments de configuration du nœud) et les connexions entre ces nœuds. Il est chargé et sauvegardé depuis TimoxVasio.
3. Les profils ne sont jamais automatiques : jamais créés, jamais appliqués sans action de l'utilisateur.
4. Appliquer un profil = l'utilisateur désigne lui-même, pour chaque nœud, le processus (ou l'objet) qui le porte. Le moteur contrôle que cela concorde avec le processus et ses entrées-sorties ; sinon il refuse en disant pourquoi.
5. L'utilisateur peut réaffecter un profil manuellement (imposer un profil à un processus).
6. Sans profil appliqué, le pilote annonce une **valeur fixe globale** d'entrées/sorties, réglée dans l'interface.
7. Recherche des profils : un catalogue avec recherche texte. Pas de suggestion, pas de filtre automatique.
8. Le moteur peut créer une connexion automatiquement seulement dans des cas où les possibilités sont identifiées et limitées. Exemple : le plug-in VST, dont le relais se déclare lui-même (`client.routing.publish` avec `attachment` : relais, processus du plug-in, hôte, tous identifiés par `pid` + `processStart`, `src/control_api_server.cpp:1285-1334`). Les conditions exactes restent à définir (O4) ; jamais sur un nom d'exécutable.
9. Le moteur identifie clairement les nœuds et connexions **morts** (processus terminé), **orphelins** (une extrémité absente), **en doublon** (même paire de points déjà reliée) ou **inutilisables tels quels** (canal non ouvert, format ou direction incompatible), et l'expose dans l'API avec la raison.
10. L'API indique clairement, pour chaque processus et chaque nœud, ses points de connexion possibles. Plusieurs connexions peuvent se cumuler sur un même point : la notion d'« occupé » n'existe pas (aucun nœud n'impose d'exclusivité par port ; vérifié dans le moteur le 2026-12-10). Un point est **disponible** (ouvert, utilisable) ou **indisponible** avec sa raison (canal non ouvert, nœud mort, direction incompatible) ; seuls les points disponibles font partie des possibilités de branchement.
11. Le moteur détecte et signale deux sortes de boucles (détection, sans blocage ni destruction automatique) :
    - **boucle de graphe** : un circuit de connexions qui revient à son point de départ ; le moteur précise si le circuit a une sortie (chemin vers une sortie physique ou un pont de rendu) ou s'il est fermé sans sortie ;
    - **boucle de commandes** : deux programmes (ou plus) qui imposent de façon répétée des configurations contradictoires, c'est-à-dire créent et détruisent tour à tour la même connexion. La répétition est détectable : le moteur l'expose dans l'API, l'émet en événement et l'inscrit au journal avec les programmes en cause.

## Vocabulaire

- **Client ASIO** : processus qui utilise seulement le pilote TimoxVasio (Renoise, scsynth, Ableton…).
- **Client TimoxVasio** : tout programme capable de présenter ses routes pour les publier (`client.routing.publish`). Aujourd'hui : le relais SC-VST (câbles entre processus) et SCMixer (mixage interne). Aucun client n'a de privilège particulier.

## Global Constraints

- L'API est le chemin obligatoire : toute action de la GUI passe par une commande ou une route documentée dans `api/openapi-v1.json` et `api/schemas/api-v1.json` (copies GUI régénérées).
- Règle d'interface (AGENTS.md) : rien de contextuel dans la navigation gauche ; les actions viennent des menus contextuels (fond, processus, câble) ; les formulaires s'ouvrent en modale ; pas de panneau permanent.
- Provenance : tout binaire livré vérifié par chemin, horodatage, SHA-256 ; build officiel `scripts/build-unified-preview.ps1 -UsePinnedDriver -Package`.
- Ne pas lancer `ApplicationProfilesApiTests` ni aucun test qui démarre un second moteur pendant que `TimoxVirtualAsioEngine.exe` tourne (garde `tests/live_engine_guard.h`, code 77).
- Le pilote change de disposition mémoire partagée : incrément de version de layout obligatoire, pilote et moteur livrés ensemble ; le pilote passe en 1.2.9 et est réépinglé (tâche 11).

## Points ouverts (à trancher par l'utilisateur avant la tâche concernée)

- **O1 — tranché (2026-12-10)** : les ponts Windows sont des nœuds comme les autres. Ils entrent dans les profils-graphes ; le pont « copie d'une application » est lié à la main à un processus (`pid` + `processStart`), plus jamais retrouvé par nom (tâche 9).
- **O2 — tranché (2026-12-10)** : à l'application d'un profil, pour chaque nœud lié à la main :
  1. le nom de processus doit être identique à l'application ciblée par le nœud, sinon **erreur** `PROFILE_PROCESS_MISMATCH` (contrôle d'une liaison faite par l'utilisateur, jamais une recherche par nom) ;
  2. si le processus a exactement les ports du nœud (mêmes nombres d'entrées et de sorties), chaque connexion du profil se place sur les mêmes numéros de canaux et le profil s'applique (les connexions se cumulent, aucun emplacement ne peut être « pris », cf. O5) ;
  3. si le nombre de ports du processus diffère de celui du nœud, le moteur ne fait rien et renvoie `PROFILE_ADAPTATION_REQUIRED` avec, par nœud, le nombre de ports actuel du processus et celui qu'il imposerait (celui du profil, via réinitialisation de l'application). Aucun déplacement ni abandon de connexion n'est proposé. L'utilisateur valide ; la GUI renvoie alors l'application avec le jeton de cette proposition, que le moteur n'accepte que si l'état n'a pas changé depuis.
- **O4 — tranché (2026-12-10).** Aucune propriété par le créateur : le moteur est responsable de toutes les connexions, quel que soit le programme qui les a créées (GUI, console, relais, script). Tout programme qui utilise l'API peut créer ou détruire des connexions ; le moteur peut aussi en détruire si nécessaire. Règle du moteur (choix de l'implémenteur, à valider) : il détruit une connexion dont un processus s'est terminé, car sans rapprochement par nom elle ne peut plus jamais redevenir valide ; il signale sans les détruire les connexions orphelines, en doublon ou inutilisables (tâche 4b). Un client TimoxVasio **peut** (option, pas obligation) déclarer des câbles dans sa publication `client.routing.publish` (champ `cables`) ; le moteur crée alors ces connexions comme des connexions ordinaires, sans propriétaire. Il peut aussi créer et détruire ses connexions par les autres commandes de l'API. Sans propriété, une republication sans un câble ne détruit rien : la destruction passe par l'API ou par la règle du moteur ci-dessus (choix de l'implémenteur, à valider). `configuration.apply` reste ouvert à tous (n'importe quel processus peut modifier ou effacer la configuration, ce n'est pas un problème). Constat d'origine : le relais (`SC-VST/relay/routing.h`) réécrit toute la configuration (`change`, :314-349), utilise des identifiants `app:<exe>[:routingInstance]` (:79-87), retrouve les clients par `pid` + nom (:70-77) et impose une exclusivité « Input already routed » (:331-335).
- **O5 — tranché (2026-12-10)** : pas de notion d'« occupé ». Les connexions se cumulent sur un même point ; seule la paire identique déjà reliée est un doublon.
- **O3 — tranché (2026-12-10)** : contrat API **2.0.0**, chemins `/api/v1` et sous-protocole `vasio.api.v1` conservés ; la GUI exige 2.0. Liste des changements : section « Changements du contrat 2.0.0 ».

## Changements du contrat 2.0.0

**Retirés**
- `PUT /api/v1/application-instances` (`claimApplicationInstance`) et la notion de numéro d'instance.
- `GET` / `PUT /api/v1/application-profiles`, schémas `applicationProfiles`, `replaceApplicationProfiles`, `applicationProfilesUpdate`, champ `restartRequiredClients`.
- État : `virtualDrivers[].clients[].routingInstance`.
- Format d'identifiant `virtual:TimoxVasio:app:<exe>[:slotN|:autoN]:<input|output>:<canal>`, partout (`configuration.apply`, `configuredRoutes`, `routeEndpoints`) ; `routeEndpoints[].processName` déduit de cet identifiant.
- `client.routing.publish` : `processName` ne sert plus d'identité (contrôle par `pid` + `processStart` seulement).
- Ponts `processLoopback` : sélecteur `processName` retiré.

**Modifiés**
- État : `virtualDrivers[].clients[].routingProcessStart` renommé `processStart`.
- Connexions virtuelles persistées sous `virtual:TimoxVasio:<pid>@<processStart>:<input|output>:<canal>` ; l'état runtime garde `virtual:TimoxVasio:<pid>:…`.
- `configuration.apply` : un port virtuel n'est valide que s'il est ouvert maintenant par ce processus ; nouvelles erreurs `DUPLICATE_CONNECTION` et `ENDPOINT_UNAVAILABLE` ; champ optionnel `defaultClientChannels { inputs, outputs }` (omis = conservé).
- Ponts `processLoopback` : `processId` + `processCreationTime` obligatoires.

**Ajoutés**
- État : `graphLoops[]`, `contestedConnections[]` ; événement `routes.contested`.
- `client.routing.publish` : champ facultatif `cables[]` (connexions à créer, sans propriétaire).
- État : `defaultClientChannels`, `connectionPoints[]` (`available` / `unavailable` + raison, `routeIds`), `routeHealth[]` (`active` / `dead` / `orphan` / `duplicate` / `unusable` + raison), `nodeHealth[]`.
- `GET /api/v1/profiles?query=`, `PUT /api/v1/profiles/{id}`, `DELETE /api/v1/profiles/{id}`, `POST /api/v1/profiles/{id}/apply` (`bindings`, `expectedConfigurationRevision`, `acceptProposalId`).
- Erreurs `PROFILE_MISMATCH`, `PROFILE_PROCESS_MISMATCH`, `PROFILE_ADAPTATION_REQUIRED`, `PROPOSAL_STALE`.
- Version : `info.version` `2.0.0`.

**Clients cassés à porter** : GUI (tâche 7) et relais SC-VST (tâche 10).

## Review Focus

1. PID réutilisé par Windows : une connexion ou une liaison de profil ne doit jamais passer à un autre processus ayant le même PID (contrôle `processStart`).
2. Deux instances du même exécutable ouvertes en même temps : chacune garde ses propres connexions, aucune n'hérite de celles de l'autre.
3. Redémarrage du moteur pendant que les applications tournent : les connexions des processus toujours vivants (même `pid` + `processStart`) reviennent, les autres non.
4. Une application qui ignore `kAsioResetRequest` après l'application d'un profil : le moteur ne doit pas créer les connexions du profil sur des canaux non ouverts ; il signale « en attente de réinitialisation par l'application ».
5. Le processus se ferme entre la liaison et la validation : refus explicite, aucun état partiel.

---

### Task 1: le pilote reçoit son nombre de canaux du moteur

**Files:**
- Modify: `src/audio_transport_layout.h` (champs `announcedInputChannels`, `announcedOutputChannels` dans l'en-tête partagé, `kVersion` +1)
- Modify: `src/audio_transport.cpp`, `include/audio_transport.h` (`SetAnnouncedChannels(long inputs, long outputs)`, `AnnouncedChannels()`)
- Modify: `src/vasio_client_manager.cpp:223-227` (écrit la valeur par défaut avant `SetEngineAttached(true)`), `include/vasio_client_manager.h` (`SetDefaultChannels`, `SetClientChannels(pid, processStart, inputs, outputs)`)
- Modify: `src/vasio_driver.cpp:64` (supprimer la lecture des profils), `init()` (lire `AnnouncedChannels()` après l'attachement), `callbackLoop` (:458-470, déclencher `deliverResetRequest` si les canaux annoncés changent)
- Delete: `src/vasio_compatibility_profile.cpp/.h`
- Test: `tests/audio_transport_tests.cpp` (ou le test de layout existant), `tests/vasio_client_manager_probe.cpp`, ajouter au CMake un test pilote construit (`tests/driver_compatibility_profile_tests.cpp` réécrit en `DriverAnnouncedChannelsTests`)

**Interfaces:**
- Produces: `AudioClientMapping::SetAnnouncedChannels(long, long) noexcept`, `AudioClientMapping::AnnouncedChannels() const noexcept -> std::pair<long,long>` ; `VasioClientManager::SetDefaultChannels(std::uint32_t inputs, std::uint32_t outputs)` ; `VasioClientManager::SetClientChannels(std::uint32_t pid, std::uint64_t processStart, std::uint32_t inputs, std::uint32_t outputs) -> bool`.

- [ ] Écrire `TestDriverAnnouncesEngineChannels` : mapping moteur avec 6/4 annoncés → le pilote répond 6/4 à `getChannels`, quel que soit le nom de l'exécutable et le contenu de `application-profiles.json`.
- [ ] Écrire `TestChannelChangeRequestsReset` : canaux annoncés modifiés pendant le flux → `kAsioResetRequest` envoyé une fois à l'hôte.
- [ ] Les lancer : échec attendu (fonctions absentes).
- [ ] Implémenter ; supprimer `vasio_compatibility_profile.*` et son appel.
- [ ] Relancer : succès. Vérifier `grep -rn "ChannelCountsForCurrentProcess\|EffectiveProfileForExecutable" src` → aucun résultat.
- [ ] Commit : `driver: channel count comes from the engine, never from the executable name`.

### Task 2: valeur par défaut globale des canaux

**Files:**
- Modify: `src/audio_configuration_store.cpp`, `include/audio_configuration.h` (champ `defaultClientChannels {inputs, outputs}`, défaut 8/8, bornes 1..256)
- Modify: `src/audio_controller.cpp` (pousse la valeur vers `VasioClientManager::SetDefaultChannels` au chargement et à l'application)
- Modify: `src/control_api_server.cpp` (`configuration.apply` accepte `defaultClientChannels` ; omis = conservé ; état expose `defaultClientChannels`)
- Modify: `api/schemas/api-v1.json`, `api/openapi-v1.json`, projection GUI régénérée
- Test: `tests/audio_configuration_store_tests.cpp`, `tests/api-contract.ps1`

- [ ] Test : enregistrer/relire `defaultClientChannels` ; rejet hors bornes ; omission conservant la valeur.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: one global default channel count for every ASIO client`.

### Task 3: identité d'un client = `(pid, processStart)`

**Files:**
- Modify: `include/vasio_client_manager.h` (retirer `instanceIndex`, `claimed`), `src/vasio_client_manager.cpp` (supprimer `NextIndex`, `ClaimInstance`)
- Modify: `src/control_api_server.cpp` (supprimer `PUT /api/v1/application-instances` et son OPTIONS ; retirer `routingInstance` de l'état ; `client.routing.publish` contrôle `pid` + `processStart` seulement, plus le nom)
- Modify: schéma/OpenAPI (retrait `claimApplicationInstance`, `routingInstance`)
- Test: `tests/vasio_client_manager_probe.cpp`, tests API concernés

- [ ] Test : deux clients du même exécutable → deux identités distinctes sans numéro d'instance ; `client.routing.publish` accepté avec pid+processStart corrects quel que soit `processName`, refusé si `processStart` diffère.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: a client is identified by pid and process start only`.

### Task 4: connexions sur identifiants de processus, plus aucun `app:<nom>`

**Files:**
- Modify: `src/persistent_routes.h` (supprimer `kAppPrefix`, `executableName`, `instanceKey`, `splitInstance`, `encodeEndpoint`, `resolveEndpoint`, `Encode`, `Resolve`, `ProfiledEndpointType`, `KnownApplicationEndpointType` ; `ResolveForClock` ne garde que la disponibilité des ports)
- Modify: `src/audio_controller.cpp` (:276, :523, :1135, :1159, :1243, :1423 — plus de migration ni d'encodage par nom ; persistance des routes virtuelles avec `processStart`)
- Modify: `src/control_api_server.cpp:1586-1631` (validation : un port virtuel est valide s'il est ouvert maintenant par ce processus ; `endpointMetadata` sans `app:`)
- Format persistant d'un port virtuel : `virtual:TimoxVasio:<pid>@<processStart>:<input|output>:<ch>` ; l'état runtime continue d'exposer `virtual:TimoxVasio:<pid>:…` plus `processStart` dans les métadonnées.
- Test: `tests/persistent_routes_tests.cpp`, `tests/audio_controller_persistence_tests.cpp`, `tests/audio_controller_clock_tests.cpp`

- [ ] Tests : (a) le scénario du 2026-12-09 — client vivant ayant ouvert 8 entrées, aucun profil : connexion vers l'entrée 8 acceptée ; (b) connexion vers un canal non ouvert refusée avec le port nommé ; (c) un second processus du même nom ne reçoit aucune connexion du premier ; (d) redémarrage moteur : routes du même `pid@processStart` restaurées, PID réutilisé ignoré.
- [ ] Échec attendu, implémenter, succès ; `grep -rn "virtual:TimoxVasio:app:" src` → aucun résultat.
- [ ] Commit : `engine: connections belong to a process, never to an executable name`.

### Task 4b: points de connexion et santé du graphe dans l'API

**Files:**
- Create: `src/graph_health.h` (calcul pur, testable sans moteur)
- Modify: `src/control_api_server.cpp` (état : `connectionPoints` par processus et pour les nœuds physiques/ponts ; `routeHealth` par connexion configurée ; `nodeHealth` par nœud)
- Modify: `src/control_api_server.cpp:1612-1631` (`configuration.apply` refuse un doublon avec `DUPLICATE_CONNECTION` et un point indisponible avec `ENDPOINT_UNAVAILABLE` et sa raison)
- Modify: schéma/OpenAPI
- Test: `tests/graph_health_tests.cpp` (nouvel exécutable `GraphHealthTests`)

**Interfaces:**
- Produces: `enum class PointState { Available, Unavailable }` ; `struct ConnectionPoint { std::string endpointId; std::string direction; std::uint32_t channel; PointState state; std::optional<std::string> reason; std::vector<std::string> routeIds; }` ; `enum class RouteHealth { Active, Dead, Orphan, Duplicate, Unusable }` avec `std::string reason` ; `std::vector<ConnectionPoint> ConnectionPointsFor(const ClientIdentity&, const Snapshot&)` ; `std::vector<RouteHealthReport> AssessRoutes(const std::vector<AudioRoute>&, const Snapshot&)`.
- JSON : `connectionPoints: [{ owner: { pid, processStart } | { physicalDriverId } | { bridgeId }, endpointId, direction, channel, state: "available"|"unavailable", reason?, routeIds: [] }]` ; `routeHealth: [{ routeId, state: "active"|"dead"|"orphan"|"duplicate"|"unusable", reason }]` ; `nodeHealth: [{ nodeId, state: "alive"|"dead", reason }]`.

- [ ] Tests : point ouvert → `available`, y compris quand il porte déjà des connexions (cumul autorisé, `routeIds` les liste) ; canal non ouvert → `unavailable` avec raison et absent des possibilités ; connexion dont le processus est terminé → `dead` ; une extrémité absente → `orphan` ; deux connexions sur la même paire → `duplicate` ; connexion vers un canal non ouvert → `unusable` avec le port et la raison ; `configuration.apply` d'un doublon → `DUPLICATE_CONNECTION`.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: API reports connection points as available or unavailable, and dead, orphan, duplicate or unusable connections`.

### Task 4c: le moteur détruit les connexions mortes

**Files:**
- Modify: `src/audio_controller.cpp` (à la sortie d'un processus signalée par `VasioClientManager`, retirer de la configuration et de `configuration.json` toute connexion dont une extrémité appartient à ce `pid@processStart`, dans une nouvelle révision, avec une ligne de journal « Connexion détruite : <id> (processus <nom> pid <pid> terminé) »)
- Test: `tests/audio_controller_persistence_tests.cpp`

- [ ] Tests : processus terminé → ses connexions retirées de `configuredRoutes` et du fichier, révision incrémentée, événement `routes.changed` ; connexion orpheline d'un pont ou d'un pilote physique absent → conservée et signalée (tâche 4b), pas détruite ; un autre processus du même nom démarre → n'hérite de rien.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: connections of an ended process are destroyed, since nothing can revive them`.

### Task 4d: câbles déclarés dans une publication (option)

**Files:**
- Modify: `src/control_api_server.cpp:1173-1340` (`client.routing.publish` accepte un champ facultatif `cables: [{ sourceEndpointId, destinationEndpointId, gainDb, mute }]`, au plus 64)
- Modify: `src/audio_controller.cpp` (les câbles absents de la configuration y sont ajoutés dans une seule révision ; aucun propriétaire enregistré)
- Modify: schéma/OpenAPI (`client.routing.publish`)
- Test: `tests/audio_controller_persistence_tests.cpp` ou nouvel exécutable `DeclaredCablesTests`

- [ ] Tests : publication sans `cables` → comportement inchangé ; publication avec un câble entre deux points `available` → connexion ajoutée à `configuredRoutes` et au fichier ; câble déjà présent → aucun doublon ; point indisponible → refus `ENDPOINT_UNAVAILABLE` de la publication entière, rien ajouté ; republication sans ce câble → connexion conservée ; processus terminé → connexion détruite par la règle de la tâche 4c.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: a client may declare cables in its publication; they become ordinary connections`.

### Task 4e: détection des boucles

**Files:**
- Create: `src/graph_loops.h` (calcul pur : composantes fortement connexes du graphe des nœuds, chaque nœud transmettant ses entrées vers ses sorties ; pour chaque circuit, présence ou non d'un chemin vers un nœud de sortie : sortie physique, pont de rendu, sortie Windows)
- Create: `src/connection_churn.h` (historique borné des créations/destructions par paire de points, avec l'origine de chaque commande : connexion WebSocket ou HTTP, et `clientId`/`pid` du programme s'il a publié ; l'origine sert à la détection, jamais à la propriété)
- Modify: `src/audio_controller.cpp` et `src/control_api_server.cpp` (enregistrer l'origine de chaque création/destruction ; calcul après chaque révision)
- Modify: état API : `graphLoops: [{ nodeIds, routeIds, hasExit }]` ; `contestedConnections: [{ sourceEndpointId, destinationEndpointId, alternations, windowMs, origins: [...] }]` ; événement WebSocket `routes.contested` ; ligne de journal « Connexion disputée : … »
- Test: `tests/graph_loops_tests.cpp`, `tests/connection_churn_tests.cpp` (nouveaux exécutables `GraphLoopsTests`, `ConnectionChurnTests`)

**Seuils (choix de l'implémenteur, à valider)** : une connexion est « disputée » quand la même paire de points est créée puis détruite au moins 3 fois en 10 s par au moins deux origines différentes. Une alternance par une seule origine (un programme qui hésite) n'est pas une dispute.

- [ ] Tests boucles : A → B → A → circuit détecté, `hasExit=false` ; même circuit avec B → sortie physique → `hasExit=true` ; chaîne sans retour → aucun circuit ; un nœud relié à lui-même → circuit.
- [ ] Tests disputes : deux origines qui créent/détruisent la même paire 3 fois en 10 s → `contestedConnections` + événement + journal ; une seule origine → rien ; alternances espacées au-delà de la fenêtre → rien ; la détection n'empêche aucune commande.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: detect graph loops and contradictory create/destroy repetitions`.

### Task 5: profils-graphes dans le moteur

**Files:**
- Delete: `src/application_profile_store.cpp`, `src/application_profile_store_write.cpp`, `src/application_profile_store.h`, `include/application_profile.h` ; `AudioController::ReplaceApplicationProfiles`, `GetApplicationProfiles`, `RestoreApplicationProfilesOnWorker` ; routes `GET/PUT /api/v1/application-profiles`
- Create: `include/profile_graph.h`, `src/profile_graph_store.cpp` (fichier `%LOCALAPPDATA%\TimoxVasio\profile-graphs.json`, écriture atomique avec copie de la version précédente)
- Create: `src/profile_graph_apply.cpp` (contrôle de concordance et application)
- Modify: `src/control_api_server.cpp` (routes ci-dessous), schéma/OpenAPI

**Modèle :**
- `ProfileGraph { std::string id; std::string name; std::vector<ProfileNode> nodes; std::vector<ProfileConnection> connections; }`
- `ProfileNode { std::string id; std::string type; /* "asio-client" | "physical-input" | "physical-output" | "test-signal" | "wasapi-capture" | "wasapi-render" | "wasapi-endpoint-loopback" | "wasapi-process-loopback" */ std::string targetApplication; std::uint32_t inputChannels; std::uint32_t outputChannels; }`
- `ProfileConnection { std::string sourceNodeId; std::uint32_t sourceChannel; std::string destinationNodeId; std::uint32_t destinationChannel; double gainDb; bool mute; }`

**API :**
- `GET /api/v1/profiles?query=<texte>` : catalogue, recherche texte sur le nom et l'application ciblée (aucun tri par pertinence, aucune suggestion).
- `PUT /api/v1/profiles/{id}` : créer/remplacer un profil (corps = graphe complet).
- `DELETE /api/v1/profiles/{id}`.
- `POST /api/v1/profiles/{id}/apply` : `{ bindings: [{ nodeId, pid, processStart } | { nodeId, physicalDriverId }], expectedConfigurationRevision }`. Réponse : succès ; ou erreur `PROFILE_MISMATCH` / `PROFILE_PROCESS_MISMATCH` avec la liste des écarts par nœud (processus absent, type de nœud, nom de processus différent, point indisponible — tâche 4b) ; ou `PROFILE_ADAPTATION_REQUIRED` `{ proposalId, nodes: [{ nodeId, inputChannels: {process, imposed}, outputChannels: {process, imposed} }] }` (O2). `POST /api/v1/profiles/{id}/apply` avec `{ ..., acceptProposalId }` applique exactement la proposition validée, refusée `PROPOSAL_STALE` si l'état a changé.
- Application : pour chaque nœud client lié, `SetClientChannels` ; si les canaux ouverts diffèrent, réponse `waitingForClientReset` et connexions créées seulement quand les canaux sont réellement ouverts ; sinon connexions créées dans une seule révision de configuration.

- [ ] Tests (`ProfileGraphStoreTests`, `ProfileGraphApplyTests`) : sauvegarde/relecture/suppression ; recherche texte ; nom de processus différent → `PROFILE_PROCESS_MISMATCH`, rien appliqué ; mêmes emplacements possibles → appliqué sans question ; processus avec un autre nombre de ports → `PROFILE_ADAPTATION_REQUIRED` listant, par nœud, ports actuels et ports imposés, rien appliqué ; après acceptation, ports imposés puis connexions créées seulement une fois les canaux réellement ouverts ; acceptation avec `acceptProposalId` → exactement la proposition ; état changé entre-temps → `PROPOSAL_STALE` ; application concordante → connexions entre PID liés ; nœud lié à un processus ayant d'autres canaux → réinitialisation demandée, aucune connexion avant ouverture réelle ; processus disparu → refus sans état partiel ; aucun nœud jamais lié sans `bindings` explicite.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: profiles are graphs, loaded and saved by hand, applied with explicit bindings`.

### Task 6: anciens fichiers

**Files:**
- Modify: chargement moteur (`src/main.cpp:124`)

- [ ] À la première exécution, `application-profiles.json` et les routes `app:` de `configuration.json` ne sont **pas** appliqués. Ils sont renommés `*.pre-profile-graphs.bak` et signalés une fois dans le journal moteur. Aucune conversion automatique en profil (décision 3).
- [ ] Test : présence des anciens fichiers → aucune route ni nombre de canaux n'en découle ; fichiers conservés en `.bak`.
- [ ] Commit : `engine: legacy name-based profiles and routes are kept aside, never applied`.

### Task 7: GUI

**Files:**
- Modify: `gui/src/App.js` (supprimer `endpoints.profiled`, `profileGroups`, `savedGroups`, `applicationGroups` par nom, `stableEndpointId`, `assignProfileToProcess`, `removeProcessConfiguration` par nom, `shownProfileNames`, `activeProfileNames`, `moveProcessConnections`, tableau des profils ; modèle de la console `configuration.apply` rempli avec la configuration actuelle et sa révision)
- Modify: `gui/src/RoutingPatchbay.js` (nœuds = processus vivants, ponts, physiques ; clés de disposition et d'apparence par `pid@processStart` ; retirer éditeur de profil par nom et transfert)
- Modify: `gui/src/audio-capabilities.js`, `gui/src/patchbay-rules.js`, `gui/src/RoutingOverview.js`, `gui/src/route-groups.js` (plus de format `app:`)
- Delete: `gui/src/process-connection-transfer.js` (+ test)
- Create: `gui/src/ProfileCatalogDialog.js` (modale : recherche texte, liste, charger, supprimer), `gui/src/ProfileSaveDialog.js` (modale : nom libre, nœuds retenus, application ciblée par nœud), `gui/src/ProfileApplyDialog.js` (modale : pour chaque nœud, choix manuel du processus vivant ; affichage des erreurs du moteur ; si `PROFILE_ADAPTATION_REQUIRED`, affichage des changements proposés et boutons Valider / Annuler)
- Menus contextuels : fond du patchbay → « Enregistrer le graphe comme profil… », « Charger un profil… » ; aucune entrée dans la navigation gauche.
- Réglage `defaultClientChannels` dans la section des réglages audio existante.
- Electron : IPC/preload/api-client pour les nouvelles routes ; retrait des anciennes.
- Test: `App.test.js`, `RoutingPatchbay.test.js`, `RoutingOverview.test.js`, `instance-routing.test.js` (réécrit : deux scsynth = deux nœuds indépendants), nouveaux tests des trois modales.

- Le patchbay ne propose comme cibles de branchement que les points `available` de `connectionPoints` ; il affiche l'état `dead`/`orphan`/`duplicate`/`unusable` de chaque connexion et nœud, avec la raison du moteur (aucun calcul de santé côté GUI).
- [ ] Tests : un point `unavailable` n'est jamais une cible de dépôt ; un point disponible portant déjà une connexion reste une cible ; une connexion `orphan` est affichée comme telle avec sa raison ; catalogue filtré par texte saisi uniquement ; application impossible tant qu'un nœud client n'est pas lié à la main ; refus du moteur affiché par nœud ; aucun port fantôme « (profile) » ni groupe « Process not open ».
- [ ] Échec attendu, implémenter, succès (`npx react-scripts test --watchAll=false`).
- [ ] Commit : `gui: profile catalog, manual save and apply; no name-based grouping`.

### Task 8: contrat, documentation, notes de version

- [ ] `api/` : contrat (O3), exemples ; `tests/api-contract.ps1` vérifie l'absence des routes retirées et la présence des nouvelles.
- [ ] Docs FR/EN : `docs/API*.md`, `DRIVER_SEQUENCES*.md`, `STRUCTURE*.md`, `ARCHITECTURE*.md`, `FONCTIONS*.md`, `gui/GUI_GUIDE*.md`.
- [ ] Commit : `docs: profiles are manual graphs; name-based matching removed`.

### Task 9: ponts Windows comme nœuds, « copie d'une application » liée à la main

**Files:** `include/wasapi_backend.h:17`, `src/audio_configuration_store.cpp:74-146`, `src/wasapi_bridge_configuration.cpp:36-60`, `src/wasapi_bridge_manager.cpp:110,235,297-474` (`NamedProcessRoots`, clé `process-name:`), `src/control_api_server.cpp:300-355`, `gui/src/App.js:241-242`.

- [ ] Test : un pont « copie d'une application » lié à `pid@processStart` capture ce processus seulement ; un autre processus du même nom n'est jamais capturé ; processus terminé → nœud `dead` (tâche 4b).
- [ ] Supprimer `processName` comme sélecteur (et `NamedProcessRoots`) ; liaison `processId` + `processStart` obligatoire ; les ponts (capture, rendu, copie de périphérique, copie d'application) sont des nœuds de profil, liés à la main à l'application du profil.
- [ ] Échec attendu, implémenter, succès.
- [ ] Commit : `engine: Windows bridges are profile nodes; process copy is bound to a process, never to a name`.

### Task 10: (dépôt séparé, accord explicite requis) relais SC-VST
- [ ] `SC-VST/relay/routing.h` : identifiants `virtual:TimoxVasio:<pid>…` au lieu de `app:<exe>[:routingInstance]` (:79-87) ; `findClient` par `pid` + `processStart`, plus par nom (:70-77) ; retirer l'exclusivité « Input already routed » (:331-335, O5) ; créer ses connexions soit en les déclarant par `cables` dans sa publication, soit par les autres commandes de l'API (O4).


### Task 11: pilote 1.2.9 — version, build depuis les sources, nouvel épinglage

La tâche 1 change la disposition de la mémoire partagée : le pilote 1.2.8 épinglé est incompatible avec le nouveau moteur. Le Setup doit embarquer un pilote reconstruit.

**Files:**
- Modify: `src/driver_version.h` (1.2.9.0), `AGENTS.md`, `docs/INSTALL.md`, `docs/INSTALL.en.md`, `gui/assets/installer.nsh`, `gui/scripts/build-driver-archive.ps1`, `gui/scripts/release-metadata.cjs`, `gui/src/release-info.js`, `install/Installer TimoxVasio.bat`, `install/build_and_install.bat`, `install/driver-archive-README*.md`, `install/register_drivers.ps1`, `install/setup-driver.ps1` (chemin `C:\Program Files\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll`, archive `TimoxVasio Driver 1.2.9.zip`)
- Modify: `gui/artifacts.lock.json` (artefact `driver` et `release.driver.sha256` = empreinte du pilote construit)
- Build: `scripts/build-unified-preview.ps1 -Package` **sans** `-UsePinnedDriver` pour construire le pilote depuis les sources (`build_driver_110`), puis épingler son SHA-256 ; les builds suivants reprennent `-UsePinnedDriver`.

- [ ] Vérifier qu'aucune référence 1.2.8 ne subsiste hors notes de version et CHANGELOG (`git grep -n "1\.2\.8"`).
- [ ] Build officiel ; vérifier chemin, horodatage et SHA-256 du pilote dans `build_driver_110\Release`, dans le Setup et dans l'archive ZIP (règle de provenance d'AGENTS.md) ; `verify-artifacts --packaged` passe.
- [ ] Test : le moteur refuse un client dont la version de disposition est l'ancienne (pilote 1.2.8 encore chargé dans une application) et l'inscrit au journal, sans planter ni bloquer `init()` de l'application.
- [ ] Commit : `driver 1.2.9: engine-announced channel counts; pin the rebuilt driver`.
