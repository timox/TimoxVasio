# Choisir entre plusieurs profils d'une même application — 10 décembre 2026

Étude demandée par `docs/plans/2026-12-10-spec-choix-entre-profils.md`. Aucun code de production n'est modifié.

**Base** : la branche `feat/profile-graphs` (commit `ab61336`), et non `main`. Sur cette branche :
- l'identité d'un client est `(pid, processStart)` ;
- un profil est un graphe stocké dans `profile-graphs.json` et servi par `/api/v1/profiles` ;
- appliquer un profil exige des liaisons explicites.

Les notions `app:<exe>`, `autoN`/`slotN`, `application-profiles.json` et `EffectiveProfileForExecutable` n'existent plus. L'étude précédente est corrigée en conséquence, voir sa section « Mise à jour du 10 décembre 2026 ».

**Prototype** : `gui/src/graph-profile-policy.prototype.js` et son test, 24 tests, tous verts. La commande est `cd gui && CI=true npx react-scripts test --watchAll=false src/graph-profile-policy.prototype.test.js`. Le prototype n'importe rien, et seul son test l'importe.

## Réponse courte

1. **Le nom ne suffit jamais.**
   - Le nom de l'exécutable est une condition préalable : un nom différent élimine le profil.
   - Il n'ancre jamais une application à lui seul.
   - Sans nom de lancement, une application est **ancrée** quand trois signaux sont réunis :
     - même chemin complet que celui enregistré dans le profil ;
     - même identité de fichier : même éditeur Authenticode si l'exécutable est signé, sinon même SHA-256 ;
     - aucune autre instance vivante du même chemin.
   - Sinon, le moteur **propose**, il n'applique pas.
2. **Choix entre profils automatiques.**
   - D'abord des critères **éliminatoires**. Le format exigé doit être celui du moteur. Le matériel exigé doit être le pilote physique **en marche** (le pilote est en marche ; être listé ne suffit pas), avec assez de canaux. Les périphériques Windows exigés doivent être présents.
   - Ensuite, une comparaison **lexicographique** : d'abord le nombre d'éléments matériels reconnus, puis le nombre d'autres applications du profil ancrées.
   - Le moteur ne choisit seul que si le premier candidat est **strictement meilleur sur l'un de ces deux rangs**. Sinon il propose.
   - Le graphe courant, l'historique et l'ordre de lancement ne décident jamais.
3. **Moment du choix et remplacement.**
   - Le choix se fait sur événement, jamais sur minuterie.
   - Le premier choix se fait à l'**attachement** du client, avant que le pilote annonce ses canaux : les canaux du profil s'imposent alors sans réinitialisation.
   - Un client non encore servi est réévalué à chaque changement de contexte : client, périphérique, pilote, fin de reconfiguration.
   - Un profil déjà appliqué n'est **jamais remplacé** : appliquer ne fait qu'ajouter des connexions. Si un meilleur profil devient possible, le moteur le **propose**.

## 1. Inventaire de ce qui décrit un profil et la situation

Légende du rôle :
- **É** élimine ;
- **F** favorise (rang de comparaison) ;
- **A** ancre l'identité ;
- **C** confirme seulement ;
- **I** inutile pour le choix, mais affiché ou journalisé ;
- **B** bloque temporairement (attendre).

« Connue » indique le moment où la valeur est disponible :
- **att.** : à l'attachement du client ;
- **ouv.** : après l'ouverture de ses buffers (`createBuffers`) ;
- **ctx** : à tout moment, et elle change par événement.

### 1.1 Identité de l'ancre

| Information | Source dans le code (cette branche) | Connue | Stable | Rôle |
|---|---|---|---|---|
| PID + heure de création du processus | `ClientIdentity`, `include/vasio_client_manager.h:22-29` ; `processCreationTime` dans `AudioClientMapping::Shared`, `src/audio_transport_layout.h:27-28` | att. | Pour la vie du processus seulement | Clé d'idempotence (« instance servie »), jamais d'un lancement à l'autre |
| Nom de base de l'exécutable | `PROCESSENTRY32W::szExeFile`, `src/vasio_client_manager.cpp:295-301` ; « display text only, never an identity », `include/vasio_client_manager.h:19` | att. | Oui, sauf renommage | **C** ; un nom différent **É**. Aujourd'hui, il vérifie seulement une liaison manuelle (`src/profile_graph_apply.cpp:117-119`, `PROFILE_PROCESS_MISMATCH`) |
| Chemin complet de l'exécutable | **Absent pour les clients ASIO.** `QueryFullProcessImageNameW` est déjà utilisé pour les ponts (`src/wasapi_bridge_manager.cpp:48`) et l'inventaire Windows (`src/wasapi_device_enumerator.cpp:270`) | att. (à ajouter, tâche 13) | Change au déplacement ou à la réinstallation | **A** (avec l'identité de fichier) |
| Identité de fichier : éditeur Authenticode, sinon SHA-256 | **Absente** : aucun `WinVerifyTrust` ni hachage d'exécutable dans `src/` | att. (à ajouter, tâche 13, avec cache) | L'éditeur reste stable aux mises à jour ; le SHA-256 change à chaque mise à jour | **A** |
| Unicité : autre instance vivante du même chemin | Liste des clients, `VasioClientManager::GetClientSnapshots`, `include/vasio_client_manager.h:74` | att., ctx | Non | **É** tant qu'il y a des jumeaux (proposer) |
| Nom de lancement (`TIMOXVASIO_CLIENT`) | **Absent** : `ClientStatusV2` ne contient que `dllPath` (`src/audio_transport_layout.h:5-16`) | att. (étape 2, pilote) | Oui | **A** (explicite) |
| Rattachement déclaré d'un plug-in (relais, processus du plug-in, hôte) | `client.routing.publish` avec `attachment`, ascendance vérifiée, `src/control_api_server.cpp:1599-1647` | Après publication | Pour la vie des processus | **A** pour les clients TimoxVasio qui publient ; aucun effet sur un client ASIO seul |
| Processus parent | `processTable()` (`th32ParentProcessID`), `src/control_api_server.cpp:518-531` | ctx | Non : un lanceur ou l'Explorateur | **I** (affiché) ; voir Q9 pour les exécutables génériques |
| Ligne de commande | **Absente** de `src/` | — | Selon le lanceur | **I** ; voir Q9 |
| Chemin de la DLL du pilote | `ClientStatusV2::dllPath`, `src/audio_transport_layout.h:9` | att. | Oui | **I** : c'est le pilote, pas l'application |
| Application ciblée par un nœud | `ProfileNode::targetApplication`, `include/profile_graph.h:20` ; `api/schemas/api-v1.json:1386-1397` | Enregistrée | Oui | **C** (nom) |

### 1.2 Matériel et format

| Information | Source | Connue | Stable | Rôle |
|---|---|---|---|---|
| Pilote physique **sélectionné et en marche** | `AudioControllerSnapshot::physicalDriverId`, `state`, `include/audio_controller.h:75-76` ; `selected` exige `state != "error"` + fréquence + buffer, `src/control_api_server.cpp:901-902` | ctx | Change à la reconfiguration ou à la reprise matérielle | **É** si le profil l'exige ; sinon **F** (rang 1) |
| Pilotes ASIO **listés** | `PhysicalDrivers()` → `AudioClockDeviceInfo {id, name}`, `include/audio_clock_host.h:10-13`, `src/audio_controller.cpp:397-403` | ctx | Une carte débranchée **reste listée** (registre ASIO) | **I** : présence dans la liste ≠ carte branchée |
| Canaux du pilote physique en marche | `physicalCapabilities.inputChannels/outputChannels`, `src/control_api_server.cpp:908` | ctx | Oui, pour un pilote donné | **É** si le nœud exige plus de canaux |
| Pilote physique d'un nœud de profil | **Absent** : un nœud `physical-*` n'enregistre aucun pilote (`include/profile_graph.h:15-23`). La liaison l'apporte (`ProfileBinding::physicalDriverId`, `:78-82`), et la sauvegarde GUI ne l'écrit pas (`gui/src/ProfileSaveDialog.js:14-17`) | Enregistré (à ajouter, tâche 12) | Oui | Condition de l'**É** ci-dessus |
| Horloge (`clockSource` asio / software) | `AudioControllerConfiguration::clockSource`, `include/audio_controller.h:51` ; snapshot `:70` | ctx | Oui | **I** séparément : un nœud physique exige `asio` |
| Fréquence et buffer du moteur | `AudioControllerSnapshot::sampleRate/bufferFrames`, `include/audio_controller.h:77-78` ; imposés par le pilote (`getBufferSize`, `canSampleRate`, `createBuffers`, `src/vasio_driver.cpp`) | ctx | Oui | **É** si le profil déclare un format ; jamais changés par un profil |
| Format d'un profil | **Absent** de `ProfileGraph` (`include/profile_graph.h:34-39`) | Enregistré (à ajouter) | Oui | Condition de l'**É** ci-dessus |
| État du moteur (idle, running, reconfiguring, stopped) | `AudioControllerSnapshot::state`, `include/audio_controller.h:74-75` ; `"reconfiguring"`, `src/audio_controller.cpp:1032, 1709` | ctx | Non | **B** pendant la reconfiguration |
| Transfert matériel en cours | `connection-recovery.json`, `hardwareTransfer`, `src/connection_recovery_store.h:19-21, 40-41` | ctx | Non | **B** |

### 1.3 Périphériques Windows et audio natif

| Information | Source | Connue | Stable | Rôle |
|---|---|---|---|---|
| Périphériques WASAPI présents : `id`, `containerId`, flux, `state` | `WasapiDeviceInfo`, `include/wasapi_device_enumerator.h:23-31` ; état `wasapiDevices`, `src/control_api_server.cpp:272-281` | ctx | L'`id` est stable pour un appareil donné | **É** si exigé par le profil, sinon **F** (rang 1) |
| Arrivée ou départ d'un périphérique | `IMMNotificationClient` : `OnDeviceAdded`, `OnDeviceRemoved`, `OnDeviceStateChanged`, `OnDefaultDeviceChanged`, `src/wasapi_device_notifications.cpp:25-28` | Événement | — | Déclenche une réévaluation |
| Rôle par défaut (`defaultRole`) | Seulement comme sélecteur d'un pont, `WasapiOpenConfig::defaultRole`, `include/wasapi_backend.h:13`. Il n'est pas exposé par périphérique | ctx | Non : l'utilisateur change le périphérique par défaut | **I** : un profil vise un `endpointId`, pas un rôle |
| Ponts WASAPI configurés | `AudioControllerConfiguration::wasapiBridges`, `include/audio_controller.h:56`. Le sélecteur `processName` existe encore (`api/schemas/api-v1.json:897-903`, `NamedProcessRoots`, `src/wasapi_bridge_manager.cpp:86, 322`) jusqu'à la tâche 9 | ctx | Oui | **I** pour le choix. Les nœuds `wasapi-*` ne sont pas liables avant la tâche 9 (`src/profile_graph_apply.cpp:87-89`) |
| Applications audio Windows (sessions de rendu) | `WasapiProcessInfo {processId, creationTime, imagePath}`, `include/wasapi_device_enumerator.h:33-40` ; `windowsAudioApplications`, `src/control_api_server.cpp:282-290` | ctx | Non | **I** ; voir Q10 |
| Audio natif activé | `NativeAudioConfiguration::enabled`, `include/native_audio_configuration.h:5-7` | ctx | Oui | **I** |

### 1.4 Autres applications, graphe, historique, canaux

| Information | Source | Connue | Stable | Rôle |
|---|---|---|---|---|
| Autres applications du profil, lancées | Les autres nœuds `asio-client` du profil, chacun ancré à son tour (section 2), parmi les clients vivants | ctx | Non | **F** (rang 2) ; **É** seulement si le nœud est marqué `required` |
| Autres applications du profil, non lancées | Idem, absentes | ctx | Non | Rien n'est attendu (décision 4) : leurs connexions s'ajoutent à leur arrivée (tâche 15) |
| Connexions en place, part des arêtes du profil déjà présentes | `configuredRoutes`, `AudioControllerSnapshot::configuredRoutes`, `include/audio_controller.h:81` ; ajout des seules connexions absentes, `AudioController::AddConnectionsOnWorker`, `src/audio_controller.cpp:763-787` | ctx | Non | **I** : affichée, jamais décisive (souvent le reste de l'application précédente) |
| Santé du graphe : `connectionPoints`, `routeHealth`, `nodeHealth`, `graphLoops`, `contestedConnections` | `api/schemas/api-v1.json:1279-1283` | ctx | Non | **I** ; journalisée si l'application crée une boucle |
| Applications de profil en attente | `pendingProfileApplications`, `api/schemas/api-v1.json:1286` ; `src/audio_controller.cpp:910-970` | ctx | Non | **B** pour les processus concernés |
| Révision de la configuration | `configurationRevision`, `include/audio_controller.h:73` ; `CONFIGURATION_CONFLICT` | ctx | Non | Écriture avec révision attendue |
| Révision d'un profil | **Absente**. Les identifiants sont `nom-<horodatage>` (`gui/src/ProfileSaveDialog.js:38`) | — (à ajouter) | — | Idempotence |
| Dernier profil appliqué à une application, date | **Absent** : aucune trace persistante. Les attentes restent en mémoire | — (à ajouter, tâche 16) | — | **I** (affiché) ; voir Q4 |
| Canaux annoncés au client | `announcedInputChannels/OutputChannels`, `api/schemas/api-v1.json:1049-1050` ; écrits **avant** `SetEngineAttached(true)`, `src/vasio_client_manager.cpp:288-293` ; le pilote attend cet attachement dans `init()`, `src/vasio_driver.cpp:111-127` | att. | À l'attachement, c'est toujours `defaultClientChannels` ou la surcharge du même processus | **I** pour le choix : ils ne distinguent pas deux profils |
| Canaux ouverts par le client | `ProfileProcessView::openInputs/openOutputs`, `include/profile_graph.h:85-92` ; `inputChannels[]/outputChannels[]` de l'état | ouv. | Oui, jusqu'au prochain `createBuffers` | **I** pour le choix ; ils conditionnent la création des connexions (`PendingReady`, `src/profile_graph_apply.cpp:224-240`) |
| Valeur globale des canaux | `DefaultClientChannels`, `include/audio_controller.h:43-48` | ctx | Oui | **I** |
| Routage publié (`clientRoutings`) | `src/control_api_server.cpp:648, 1078-1090` | Après publication | Non | **I**, sauf `attachment` (voir 1.1) |

## 2. Ancrer une application sans nom de lancement

Le choix entre profils n'a de sens que si l'on sait **quelle application** est arrivée. Sur cette branche, rien n'est jamais rapproché par nom (décision 1 du plan). L'utilisateur a précisé le 10 décembre 2026 que le nom ou le chemin peuvent confirmer une identité ou favoriser un candidat, mais jamais identifier seuls.

| Niveau | Signaux réunis | Effet pour un profil automatique |
|---|---|---|
| 3 · Explicite | Nom de lancement égal (étape 2, pilote) | Ancré |
| 2 · Fort | Nom égal **et** chemin complet égal **et** identité de fichier égale (éditeur Authenticode si le profil en a enregistré un, sinon SHA-256) **et** aucune autre instance vivante de ce chemin | Ancré |
| 1 · Partiel | Nom et chemin égaux, mais fichier changé ou inconnu (`file-changed`, `file-unknown`) ; ou nom et fichier égaux, mais chemin changé (`path-changed`) | Proposer |
| 0 · Nom seul | Nom égal, rien d'autre | Proposer |
| −1 · Ambigu | Plusieurs instances vivantes du même chemin (ou du même nom si le chemin est inconnu) | Proposer, puis réévaluer au départ d'une instance |
| — | Nom différent, ou nom de lancement différent | Hors candidats |

Pourquoi trois signaux :
- **Le chemin seul** confond deux versions installées au même endroit, et un exécutable remplacé.
- **L'éditeur seul** confond deux programmes du même éditeur.
- **L'unicité** évite de confondre deux instances, ce qui était le cas 1 de l'étude précédente. Elle ne s'appuie pas sur l'ordre d'arrivée.
- **Le nom** ne sert qu'à exclure.

**Exécutables génériques** (`python.exe`, `javaw.exe`, hôtes de scripts) : le chemin et l'éditeur sont les mêmes pour tous les programmes qu'ils lancent. Un nœud marqué `match.requireExplicit` n'est jamais ancré sans nom de lancement (Q9).

**Contexte** : le matériel, les périphériques et les autres applications n'ancrent pas une identité. Ils servent ensuite à **choisir** entre les profils d'une application déjà ancrée.

**Sans pilote modifié** : les niveaux 2 et suivants (chemin, éditeur, hachage) sont lus par le moteur. Il ouvre le processus avec `PROCESS_QUERY_LIMITED_INFORMATION`, comme il le fait déjà pour les ponts. Seul le niveau 3 exige le pilote (tâche 19).

## 3. Règle de choix

### 3.1 Critères

| Critère | Élimine | Favorise | Pourquoi |
|---|---|---|---|
| Ancre au niveau 2 ou plus | Oui (sinon : proposer, raison `identity-uncertain`) | — | Le nom ne suffit jamais |
| `automatic: true` | Oui (sinon : ignoré, reste manuel) | — | Choix de l'utilisateur |
| Format déclaré = format du moteur | Oui (`format-differs`) | — | Le format n'est jamais changé par un profil |
| Nœud physique : pilote enregistré **en marche** (`clockSource` asio), avec assez de canaux | Oui si `required` (par défaut) : `hardware-absent`, `hardware-channels` | Sinon, rang 1 | Une carte listée peut être débranchée, et le moteur ne change jamais de pilote pour un profil |
| Nœud WASAPI : `endpointId` présent et actif | Oui si `required` (par défaut) : `device-absent`, **en attente** | Sinon, rang 1 | Un périphérique peut arriver après l'application |
| Autre application du profil, ancrée (niveau 2 ou plus) | Seulement si `required: true` : `application-absent`, **en attente** | Rang 2 | Décision 4 : on n'attend pas les autres applications par défaut |
| Part des arêtes déjà présentes | Non | Non (affichée) | Elle reflète l'application précédente, pas la situation |
| Dernier profil utilisé | Non | Non (affiché, Q4) | Ce serait deviner |
| Priorité manuelle | Non | Seulement pour départager, si Q3 est adopté | Choix explicite de l'utilisateur |
| Ordre de lancement | Non | Non | Il n'identifie jamais ; voir l'invariance (scénario S6) |

**Un critère faible ne l'emporte jamais sur un fort** : la comparaison est **lexicographique**, et non une somme pondérée. Le rang 1 (matériel reconnu) est comparé d'abord. Le rang 2 (applications ancrées) ne sert qu'à égalité au rang 1. Ainsi, un élément matériel de plus bat n'importe quel nombre d'applications (test « a weak tier never outweighs a strong one »).

**Écart minimal** : le premier doit être **strictement meilleur sur un rang** que le deuxième. À égalité sur les deux rangs, le moteur propose les candidats à égalité (`several-profiles`). Il n'existe pas de seuil chiffré flou : l'écart minimal vaut exactement « un élément matériel, ou une application ancrée, de plus ».

**Spécificité** : un profil qui exige du matériel bat, quand ce matériel est en marche, un profil qui n'en exige pas, car il a un élément reconnu de plus. C'est l'équivalent de la règle la plus spécifique dans les gestionnaires de session.

### 3.2 Moment du choix

- **Sur événements seulement**, sans minuterie ni nouvel essai périodique. Les événements sont :
  - client attaché, buffers ouverts, client terminé ;
  - périphérique Windows ajouté, retiré ou changé ;
  - pilote physique démarré ou arrêté ;
  - fin de reconfiguration ou de transfert matériel ;
  - profil enregistré ;
  - proposition acceptée ou refusée.
- **Premier choix à l'attachement.** `VasioClientManager::Scan` écrit les canaux annoncés **avant** `SetEngineAttached(true)` (`src/vasio_client_manager.cpp:288-293`). Le pilote attend cet attachement dans `init()` (`src/vasio_driver.cpp:111-127`). Si le choix est fait à ce moment, les canaux du nœud ancre sont annoncés dès le départ, sans `kAsioResetRequest`.
  - Ce calcul doit rester court : l'identité de fichier est mise en cache par (chemin, taille, date de modification), et la vérification de signature ne contrôle pas la révocation en ligne.
  - Les connexions sont créées quand les canaux sont réellement ouverts, par le mécanisme existant `PendingReady`.
- **Client non servi.** Si le résultat est « attendre » ou « proposer », le client reste non servi. Il est réévalué à chaque événement de contexte, tant que l'utilisateur n'a pas répondu à la proposition. Le résultat ne dépend donc pas de l'ordre d'arrivée des éléments du contexte (scénario S6).
- **Aucun délai d'attente par défaut** : voir Q5. Un délai fixe ajouterait une minuterie sans garantir l'arrivée du contexte. Les réévaluations sur événement couvrent le cas de l'application lancée avant le reste.
- **Après l'ouverture des buffers**, imposer d'autres canaux exige une réinitialisation de l'application. Le moteur propose alors (`adaptation-required`) au lieu d'appliquer (Q8).

### 3.3 Remplacement

Un profil appliqué n'est **jamais remplacé automatiquement** :
- appliquer n'ajoute que des connexions, donc un second profil se mélangerait au premier ;
- retirer les connexions du premier détruirait peut-être des modifications de l'utilisateur.

Si un profil strictement meilleur devient éligible, le moteur propose `better-profile-available` (scénario S7). L'utilisateur décide depuis le menu contextuel du processus.

### 3.4 Pseudo-code

```text
decide(client, profils, situation):
  nommés     ← profils dont l'ancre a le même nom d'exécutable que le client
  si nommés vide            → ignorer « no-profile »
  auto       ← nommés où automatic
  si auto vide              → ignorer « manual-only »
  évals      ← pour chaque p de auto : évaluer(p, client, situation)
  éligibles  ← évals sans élimination
  si client déjà servi par S :
      g ← choisir(éligibles)
      si g existe, g ≠ S, et g strictement meilleur que S (ou S éliminé) → proposer « better-profile-available »
      sinon                                                               → ignorer « already-applied »
  si reconfiguration, transfert matériel ou application en attente pour ce client → attendre « graph-busy »
  ancrés     ← évals avec ancre ≥ 2
  si ancrés vide            → proposer « identity-uncertain » (détail : path-changed, file-changed, several-instances…)
  si éligibles vide :
      si un ancré n'est éliminé que par device-absent / application-absent → attendre « context-incomplete »
      si un ancré est éliminé par format-differs                          → proposer « format-differs »
      sinon                                                               → ignorer « no-eligible-profile » (journal)
  c ← choisir(éligibles)
  si égalité                → proposer « several-profiles »
  si canaux de l'ancre ≠ annoncés et buffers déjà ouverts → proposer « adaptation-required »
  appliquer c : liaisons (ancre, pilote en marche, autres applications ancrées), nœuds absents non liés,
                annonce des canaux, ajout des seules connexions absentes, mémoire de l'instance servie, journal

évaluer(p, client, situation):
  ancre ← niveau(client, nœud ancre)                          ; < 2 → éliminé « identity »
  format déclaré ≠ moteur                                     → éliminé « format-differs »
  pour chaque nœud physique : pilote en marche et canaux suffisants → matériel += 1, lié
                              sinon requis → éliminé « hardware-absent | hardware-channels »
  pour chaque nœud WASAPI   : endpointId actif → matériel += 1 ; sinon requis → éliminé « device-absent »
  pour chaque autre nœud asio-client : exactement un client ancré (≥ 2) → applications += 1, lié
                              sinon required → éliminé « application-absent »

choisir(éligibles):
  trier par (matériel, applications) décroissant, lexicographiquement
  premier strictement meilleur que le deuxième → gagnant
  sinon, si Q3 adopté et priorités différentes → plus haute priorité
  sinon → égalité
```

## 4. Lisibilité pour l'utilisateur

- **Journal du moteur** : une ligne par décision, composant `profiles` (`EngineDiagnostics::Write`, `include/engine_diagnostics.h:27`). Elle donne la raison de chaque candidat :
  `Profile apply concert for reaper.exe pid 100@100000: chosen [concert=h1a1, studio=format-differs]`
  Ici, `h` est le rang matériel et `a` le rang applications. La fonction `journalLine` du prototype est testée.
- **Message** : un avis non bloquant dans l'interface, par exemple :
  - « Reaper : profil *concert* appliqué. SSL 12 en marche, Mixxx présent. *studio* écarté : 96 kHz exigés, le moteur tourne à 48 kHz. »
  - Pour une proposition : « Reaper : *mix A* et *mix B* conviennent également. Choisissez dans le menu du processus. »
- **Détail** : une entrée « Profile choice… » dans le **menu contextuel du processus**, à côté de « Process and channel detail » (`gui/src/RoutingPatchbay.js:583-591`). Elle ouvre une **boîte de dialogue modale** qui montre, pour chaque candidat :
  - le niveau d'ancre et ses signaux ;
  - les critères éliminatoires ;
  - les rangs ;
  - la part des arêtes déjà présentes ;
  - le dernier usage.

  Les actions « Apply », « Ignore for this process » et « Update the profile's file identity » sont dans cette boîte. Rien n'est ajouté à la navigation de gauche, et aucun panneau n'apparaît à côté du graphe (`AGENTS.md`).
- **Rendre un profil plus spécifique** quand le moteur se trompe. Dans la boîte d'enregistrement ou d'édition du profil :
  - marquer un nœud matériel ou périphérique comme `required` (il l'est par défaut) ;
  - marquer une autre application comme `required` ;
  - déclarer un format ;
  - ajouter un nœud discriminant (par exemple le périphérique Windows du casque) ;
  - donner une priorité, si Q3 est adopté ;
  - retirer `automatic`.

  La boîte de détail indique **quel critère manque** pour départager deux profils à égalité.

## 5. Scénarios

Situation commune :
- Reaper est installé dans `C:\Program Files\REAPER (x64)\reaper.exe`, signé « Cockos Incorporated » ;
- Mixxx est installé dans `C:\Program Files\Mixxx\mixxx.exe`, signé ;
- canaux par défaut : 8/8.

Les profils :

| Profil | Format | Nœuds (hors ancre Reaper 8/8) |
|---|---|---|
| concert | 48 000 Hz / 256 | sortie physique `ssl12` (2 canaux, requise), Mixxx (facultatif) |
| studio | 96 000 Hz / 128 | sortie physique `babyface` (8 canaux, requise) |
| nomade | aucun | Mixxx (facultatif) |
| répétition | aucun | sortie physique `ssl12` (2, requise) |
| mix A, mix B | aucun | sortie physique `ssl12` (2, requise) |
| streaming | aucun | rendu WASAPI `{headset-usb}` (requis) |

| # | Situation | Évaluation | Décision attendue | Test |
|---|---|---|---|---|
| S1 | **Concert** : SSL 12 en marche à 48 000 / 256 (12 canaux), Reaper et Mixxx lancés | concert : h1 a1 ; studio : `format-differs` | **Appliquer concert**, Mixxx et `ssl12` liés | `S1 concert…` |
| S2 | **Studio** : Babyface en marche à 96 000 / 128, Reaper seul | concert : `format-differs` (sans format : `hardware-absent`) ; studio : h1 a0 | **Appliquer studio** | `S2 studio…` |
| S3 | **Quasi-égalité** : SSL 12 à 48 000, Reaper seul ; mix A et mix B ne diffèrent que par leurs connexions | h1 a0 contre h1 a0 | **Proposer mix A et mix B** (`several-profiles`). Avec Q3 adopté et une priorité 5 sur mix B : appliquer mix B | `S3 near tie…` |
| S4 | **Carte débranchée** : SSL 12 absente, moteur sur horloge logicielle à 48 000 / 256 ; Reaper et Mixxx lancés | concert : `hardware-absent` ; studio : `format-differs` ; nomade : h0 a1 | **Appliquer nomade**. Sans nomade : ne rien appliquer (`no-eligible-profile`, journalisé) | `S4 card unplugged…` |
| S5 | **Périphérique Windows après l'application** : seul streaming ; le casque est branché après Reaper | t0 : `device-absent`, en attente ; t1 (`OnDeviceAdded`) : h1 | **Attendre**, puis **appliquer streaming** à l'arrivée du casque | `S5 Windows device…` |
| S6 | **Ordre de lancement** : concert (sans format) et répétition ; Reaper avant ou après Mixxx | Reaper seul : h1 a0 contre h1 a0 → proposition ; Mixxx arrive, proposition sans réponse : concert h1 a1 | **Appliquer concert**, quel que soit l'ordre | `S6 launch order…` |
| S7 | **Meilleur profil après application** : nomade appliqué sous horloge logicielle, puis l'utilisateur démarre la SSL 12 | concert h1 a1 > nomade h0 a1 | **Proposer concert** (`better-profile-available`), sans rien remplacer | `S7 a better profile…` |
| S8 | Reaper portable dans `D:\Portable\REAPER\` (même éditeur), ou exécutable non signé sans empreinte enregistrée | niveau 1 (`path-changed`, `file-unknown`) | **Proposer** (`identity-uncertain`) | `S8 the name alone…` |
| S9 | Deux instances de Reaper du même chemin | niveau −1 | **Proposer** ; au départ de l'une : **appliquer** | `S9 two instances…` |
| S10 | Studio seul, Babyface en marche à 48 000 / 256 | `format-differs` | **Proposer**, sans changer le format | `S10 …another format` |
| S11 | `python.exe` marqué générique | niveau 0 (`generic-executable`) | **Proposer** ; avec un nom de lancement (étape 2) : appliquer | `S11 a generic executable…` |
| S12 | Reconfiguration, transfert matériel, ou application en attente pour ce processus | — | **Attendre**, puis réévaluer à la fin | `S12 reconfiguration…` |

Les cas 1 à 5 de l'étude précédente sont repris dans le même test, adaptés à cette branche :
- plus d'`autoN`/`slotN` ;
- le cas 3 devient une proposition, décision 1 révisée.

## 6. Diagramme de décision (remplace la section 5 de l'étude précédente)

```mermaid
flowchart TD
    A[Événement : client attaché ou buffers ouverts ou client terminé,<br/>périphérique Windows, pilote démarré ou arrêté, fin de reconfiguration,<br/>profil enregistré, proposition refusée] --> B{Profil dont l'ancre a ce nom d'exécutable ?}
    B -- non --> X[Ignorer]
    B -- oui --> C{Au moins un profil automatique ?}
    C -- non --> X2[Ignorer · reste disponible : Load a profile…]
    C -- oui --> S{Ce processus pid@processStart est-il déjà servi ?}
    S -- oui --> S2{Un autre profil éligible strictement meilleur ?}
    S2 -- oui --> P5[Proposer · better-profile-available]
    S2 -- non --> X3[Ignorer · already-applied]
    S -- non --> G{Reconfiguration, transfert matériel ou application en attente ?}
    G -- oui --> W[Attendre · réévaluer à la fin]
    G -- non --> D{Un candidat ancré niveau ≥ 2 : chemin + fichier + unicité, ou nom de lancement ?}
    D -- non --> P1[Proposer · identity-uncertain]
    D -- oui --> E{Au moins un candidat sans critère éliminatoire ?}
    E -- non --> E2{Seulement un périphérique ou une application requise absente ?}
    E2 -- oui --> W2[Attendre · context-incomplete]
    E2 -- non --> E3{Format différent ?}
    E3 -- oui --> P3[Proposer · format-differs]
    E3 -- non --> X4[Ignorer · no-eligible-profile, journalisé]
    E -- oui --> F{Premier strictement meilleur : matériel, puis applications ?}
    F -- non --> P2[Proposer · several-profiles]
    F -- oui --> H{Canaux de l'ancre différents et buffers déjà ouverts ?}
    H -- oui --> P4[Proposer · adaptation-required]
    H -- non --> I[Appliquer : annoncer les canaux, lier, ajouter les connexions absentes,<br/>mémoriser l'instance servie, journaliser]
```

## 7. Modifications du modèle de profil

Champs ajoutés à `ProfileGraph` et `ProfileNode` (`include/profile_graph.h:15-39`). Tous sont facultatifs dans le fichier. Absents, ils prennent la valeur qui reproduit le comportement actuel (manuel). `profile-graphs.json` existant reste donc lisible sans conversion.

| Champ | Type | Défaut | Sens |
|---|---|---|---|
| `ProfileGraph.revision` | entier ≥ 0 | 0 | Incrémenté par le moteur à chaque `PUT` ; sert à l'idempotence |
| `ProfileGraph.automatic` | booléen | `false` | Seul un profil marqué par l'utilisateur s'applique seul |
| `ProfileGraph.anchorNodeId` | chaîne ou `null` | `null` | Nœud `asio-client` dont l'arrivée déclenche l'évaluation ; obligatoire si `automatic` |
| `ProfileGraph.priority` | entier 0..100 | 0 | Départage seulement si Q3 est adopté |
| `ProfileGraph.format` | `null` ou `{sampleRate, bufferFrames}` | `null` | Format exigé ; jamais imposé au moteur |
| `ProfileNode.match` | objet | absent | Pour `asio-client` : `imagePath`, `publisher`, `sha256`, `launchName` (étape 2), `requireExplicit` |
| `ProfileNode.physicalDriverId` | chaîne | absent | Pour `physical-*` : pilote enregistré, pour l'automatique et la liaison proposée |
| `ProfileNode.endpointId` | chaîne | absent | Pour `wasapi-*` (après la tâche 9) |
| `ProfileNode.required` | booléen | `true` pour physique et WASAPI, `false` pour `asio-client` | Critère éliminatoire ou seulement favorable |

Validation ajoutée à `ProfileGraphs::Validate` :
- `automatic` exige un `anchorNodeId` qui désigne un nœud `asio-client` avec `match.imagePath`, et `match.publisher` ou `match.sha256` ;
- sinon `match.launchName` ;
- `requireExplicit` sans `launchName` interdit `automatic`.

Extrait de schéma, à fusionner dans `api/schemas/api-v1.json:1386-1423` :

```json
"profileGraph": {
  "type": "object",
  "required": ["id", "name", "nodes", "connections"],
  "properties": {
    "id": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,128}$" },
    "name": { "type": "string", "minLength": 1, "maxLength": 256 },
    "revision": { "type": "integer", "minimum": 0, "description": "Set by the engine on each PUT; read-only for clients." },
    "automatic": { "type": "boolean", "default": false },
    "anchorNodeId": { "type": ["string", "null"], "default": null },
    "priority": { "type": "integer", "minimum": 0, "maximum": 100, "default": 0 },
    "format": { "oneOf": [ { "type": "null" },
      { "type": "object", "required": ["sampleRate", "bufferFrames"], "additionalProperties": false,
        "properties": { "sampleRate": { "type": "integer", "minimum": 8000 }, "bufferFrames": { "type": "integer", "minimum": 16 } } } ] },
    "nodes": { "type": "array", "minItems": 1, "maxItems": 256, "items": { "$ref": "#/definitions/profileNode" } },
    "connections": { "type": "array", "maxItems": 4096, "items": { "$ref": "#/definitions/profileConnection" } }
  },
  "allOf": [ { "if": { "properties": { "automatic": { "const": true } }, "required": ["automatic"] },
               "then": { "required": ["anchorNodeId"], "properties": { "anchorNodeId": { "type": "string" } } } } ],
  "additionalProperties": false
},
"profileNode": {
  "type": "object",
  "required": ["id", "type", "targetApplication", "inputChannels", "outputChannels"],
  "properties": {
    "id": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,128}$" },
    "type": { "enum": ["asio-client", "physical-input", "physical-output", "test-signal", "wasapi-capture", "wasapi-render", "wasapi-endpoint-loopback", "wasapi-process-loopback"] },
    "targetApplication": { "type": "string", "maxLength": 260 },
    "inputChannels": { "type": "integer", "minimum": 0, "maximum": 256 },
    "outputChannels": { "type": "integer", "minimum": 0, "maximum": 256 },
    "required": { "type": "boolean" },
    "physicalDriverId": { "type": "string", "minLength": 1 },
    "endpointId": { "type": "string", "minLength": 1, "maxLength": 32768 },
    "match": { "type": "object", "additionalProperties": false, "properties": {
      "imagePath": { "type": "string", "minLength": 1, "maxLength": 32768 },
      "publisher": { "type": "string", "minLength": 1, "maxLength": 512 },
      "sha256": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
      "launchName": { "type": "string", "minLength": 1, "maxLength": 64 },
      "requireExplicit": { "type": "boolean" } } }
  },
  "additionalProperties": false
}
```

État du moteur : chaque client reçoit `imagePath`, `publisher` (ou `null`) et `fileSha256`, à côté de `processStart` (`api/schemas/api-v1.json:1040-1050`).

Le moteur ajoute à l'état :
- `profileDecisions[]` : `{ pid, processStart, action, reason, profileId?, profileIds?, explanation[] }`, la dernière décision par client vivant ;
- un événement `profile.decision`.

Il garde aussi les instances servies dans `%LOCALAPPDATA%\TimoxVasio\profile-automatic-state.json` : `{profileId, profileRevision, pid, processStart, appliedAt}`. Une entrée est retirée quand le processus se termine (Q11).

## 8. Inspiration et ce qui change dans TimoxVasio

| Idée | PipeWire / WirePlumber / JACK | TimoxVasio |
|---|---|---|
| Règles par propriétés | `stream.rules` et `node.rules` comparent `application.process.binary`, `application.name`, etc., et appliquent des actions (`update-props`) | Les propriétés comparées sont un **ensemble** : chemin, fichier, unicité. Un seul nom ne déclenche jamais rien |
| Priorités | `priority.session` et `priority.driver` choisissent le nœud par défaut ou le pilote | Pas de poids numérique additionné : des rangs lexicographiques (matériel, puis applications). La priorité manuelle ne fait que départager (Q3) |
| Restauration de cible | `restore-stream` mémorise la cible par application ; `state.restore-target = false` la désactive | `automatic` par profil ; la mémoire « instance servie » n'est qu'idempotence, jamais un critère |
| Patchbay à scènes | qpwgraph et les gestionnaires de session JACK (NSM, Ray Session, Carla) rétablissent les liens d'une session à la demande ; NSM identifie les clients par un identifiant donné au lancement | Les profils sont des scènes, évaluées dans le moteur, sans interface. Le nom de lancement de l'étape 2 est l'équivalent de l'identifiant NSM |
| Changement de fréquence | `clock.allowed-rates` laisse le graphe changer de fréquence au repos | Non repris : le format est imposé ; un profil qui en exige un autre est proposé |
| Matériel présent | WirePlumber suit les périphériques via udev et ALSA | Pilote **en marche** (pas « listé ») et `IMMNotificationClient` pour les périphériques Windows |

## 9. Tâches à ajouter au plan `docs/superpowers/plans/2026-12-10-profile-graphs-no-name-matching.md`

Les tâches sont numérotées à partir de 12, après la tâche 11 (pilote 1.2.9). Elles supposent les tâches 1 à 8 faites. Les critères WASAPI supposent la tâche 9. Aucune ne modifie le pilote, sauf la tâche 19, qui est facultative.

Correspondance avec le découpage T1 à T8 de l'étude précédente :
- T1 → tâche 14 ;
- T2 → tâche 12 (le stockage existe déjà, on l'étend) ;
- T3 → tâche 18 (les routes `/api/v1/profiles` existent déjà, on n'en crée pas de nouvelles) ;
- T4 → tâche 13 ;
- T5 → tâches 15 et 16 ;
- T6 → tâche 17 ;
- T7 → tâche 19 ;
- T8 **obsolète** : la tâche 3 a supprimé le numéro d'instance.

| # | Tâche | Fichiers | Tests | Plateforme |
|---|---|---|---|---|
| 12 | **Modèle** : champs de la section 7, valeurs par défaut, validation, `revision` incrémentée au `PUT`, lecture d'un fichier sans ces champs. La GUI enregistre `physicalDriverId` du pilote en marche et `match` depuis les nouveaux champs du client | `include/profile_graph.h`, `src/profile_graph_store.cpp`, `src/profile_graph_json.h`, `gui/src/ProfileSaveDialog.js` | `ProfileGraphStoreTests` : ancien fichier relu tel quel ; `automatic` sans ancre refusé ; `requireExplicit` sans `launchName` refusé ; révision incrémentée. Jest : la sauvegarde écrit `physicalDriverId` et `match` | Validation et Jest hors Windows ; écriture atomique sous Windows |
| 13 | **Identité de fichier des clients ASIO** : `imagePath` (`QueryFullProcessImageNameW`), `publisher` (`WinVerifyTrust` sans révocation en ligne, puis le nom du signataire), `fileSha256`. Cache par (chemin, taille, date de modification), calcul hors du fil de `Scan` | `src/vasio_client_manager.cpp`, nouveau `src/process_file_identity.cpp`, `src/control_api_server.cpp` (état des clients), schéma | Exécutable signé : éditeur lu ; non signé : `null` et SHA-256 ; même fichier lu deux fois : un seul calcul ; accès refusé : champs `null`, aucun blocage | Windows |
| 14 | **Règle pure** : port du prototype en C++ sans dépendance Windows (`AnchorLevel`, `Evaluate`, `Choose`, `Decide`, `JournalLine`) | nouveau `src/profile_choice_policy.h` | `ProfileChoicePolicyTests` : scénarios S1 à S12 et propriétés, mêmes données que le prototype | Hors Windows |
| 15 | **Application automatique partielle** : `ProfileGraphs::PlanAutomatic` lie l'ancre, le pilote en marche et les applications ancrées, laisse non liés les nœuds facultatifs absents (leurs connexions sont omises), et ajoute plus tard les connexions d'un membre qui arrive ancré | `src/profile_graph_apply.cpp`, `include/profile_graph.h` | Nœud facultatif absent → connexions omises, le reste appliqué ; le membre arrive → ses seules connexions ajoutées ; jamais de suppression ; gain et mute existants gardés | Tests du plan sous Windows (`profile_graph_apply.cpp` inclut `windows.h`) |
| 16 | **Évaluation dans le moteur sur événements** : choix à l'attachement, avant `SetEngineAttached(true)`, avec annonce des canaux ; réévaluation des clients non servis à chaque événement de la section 3.2 ; écriture par `AddConnections` avec révision attendue ; journal `profiles` ; état `profileDecisions` et événement `profile.decision` ; fichier `profile-automatic-state.json` | `src/vasio_client_manager.cpp`, `src/audio_controller.cpp`, `src/control_api_server.cpp`, `src/wasapi_device_notifications.cpp` (abonnement existant) | Deux applications ASIO réelles ou de test : S1, S2, S5 (périphérique simulé), S6, S7, S12 ; redémarrage du moteur : une instance servie n'est pas resservie ; aucune minuterie (revue) | Windows |
| 17 | **Interface** : case « Automatic » et critères (requis ou facultatif, format, priorité si Q3) dans la boîte d'enregistrement ; « Profile choice… » dans le menu contextuel du processus (boîte modale d'explication et actions) ; avis non bloquant pour une proposition ; rien dans la navigation de gauche, aucun panneau latéral | `gui/src/ProfileSaveDialog.js`, nouveau `gui/src/ProfileChoiceDialog.js`, `gui/src/RoutingPatchbay.js`, `gui/src/App.js`, IPC Electron | Jest : l'entrée n'existe que dans le menu du processus ; la boîte liste candidats et raisons ; aucune modification de la navigation de gauche | Hors Windows (Jest) |
| 18 | **Contrat et documentation** : schéma et OpenAPI (`profileGraph`, `profileNode`, champs des clients, `profileDecisions`, `profile.decision`), copies GUI régénérées, `tests/api-contract.ps1`, docs FR et EN | `api/`, `docs/API*.md`, `gui/GUI_GUIDE*.md` | `api-contract.ps1` : présence des champs ; ancien profil sans champs valide | Windows (script PowerShell) ; validation du schéma hors Windows |
| 19 | *(Étape 2, facultative, pilote)* Nom de lancement `TIMOXVASIO_CLIENT` lu par la DLL, champ ajouté à l'état partagé, `kVersion` + 1, pilote et moteur livrés ensemble, nouvelle version et nouvel épinglage comme la tâche 11 | `src/audio_transport_layout.h`, `src/audio_transport.cpp`, `src/vasio_driver.cpp`, fichiers de version de la tâche 11 | Nom lu ; absent → niveau 2 au mieux ; ancien pilote refusé proprement | Windows |

## 10. Questions ouvertes

| # | Question | Recommandation |
|---|---|---|
| Q1 | **Ancrage sans nom de lancement** : « chemin + identité de fichier + unicité » suffit-il pour un profil marqué automatique ? | Oui, pour les seuls profils marqués automatiques. Sinon, il faut attendre l'étape 2 pour toute application automatique |
| Q2 | **Mise à jour d'un exécutable non signé** (SHA-256 changé) | Proposer (`file-changed`) avec l'action « Update the profile's file identity » dans la boîte de détail. Pour un exécutable signé, l'éditeur suffit, et la mise à jour reste ancrée |
| Q3 | **Priorité manuelle** pour départager | L'adopter, comme départage seulement et visible dans le détail. Elle n'agit qu'entre profils à égalité sur les deux rangs |
| Q4 | **Dernier profil utilisé** comme critère | Non : l'afficher seulement. Sinon, le moteur répète une erreur passée |
| Q5 | **Délai d'établissement** avant le premier choix | Aucun délai. Choisir à l'attachement, puis réévaluer sur événements tant que le client n'est pas servi (S6). Si l'usage réel montre des propositions trop fréquentes, ajouter une fenêtre unique et bornée (2 s), déclenchée par l'attachement, sans nouvel essai |
| Q6 | **Remplacement automatique** par un meilleur profil | Non : proposer (S7). Appliquer n'ajoute que des connexions |
| Q7 | Pilote exigé **listé mais non en marche** : le moteur doit-il changer de pilote ? | Non. Proposer, et laisser l'utilisateur passer par la reprise matérielle existante. Changer de pilote reconfigure l'horloge pour toutes les applications |
| Q8 | **Canaux différents après l'ouverture des buffers** : réinitialiser l'application automatiquement ? | Non. Proposer (`adaptation-required`), comme `PROFILE_ADAPTATION_REQUIRED` du plan (O2) |
| Q9 | **Exécutables génériques** : ligne de commande ou processus parent comme signal ? | Pas pour l'ancrage : exiger le nom de lancement (tâche 19). Afficher la ligne de commande et le parent dans la boîte de détail pour aider l'utilisateur |
| Q10 | **Applications Windows non ASIO** (sessions WASAPI, `windowsAudioApplications`) comme critère de contexte | Pas dans la première étape. À reconsidérer quand les ponts « copie d'une application » seront des nœuds liés (tâche 9) |
| Q11 | **Mémoire des instances servies** au redémarrage du moteur | La persister (`profile-automatic-state.json`) : les connexions d'un processus vivant reviennent déjà (revue, point 3 du plan), il ne faut pas les ajouter une seconde fois. Retirer une entrée quand son processus se termine |
| Q12 | **Valeurs par défaut de `required`** (matériel requis, applications facultatives) | Les garder : la décision 4 (ne pas attendre les applications) et la carte débranchée (S4) le demandent |
| Q13 | **Membre qui arrive après l'ancre** (tâche 15) : ajouter ses connexions automatiquement tant que l'ancre vit ? | Oui, pour un profil automatique déjà appliqué à l'ancre, si le membre est ancré au niveau 2 ; une seule fois par instance du membre |
