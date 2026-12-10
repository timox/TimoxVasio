# Conditions d'application automatique des profils de graphe — 10 décembre 2026

Étude demandée par `docs/plans/2026-12-10-spec-application-automatique-profils.md`. Aucun code de production n'est modifié. Un prototype de la règle de décision, testé, accompagne ce document : `gui/src/graph-profile-policy.prototype.js` et `gui/src/graph-profile-policy.prototype.test.js` (12 tests à l'origine ; étendu le 10 décembre 2026 au modèle de `feat/profile-graphs`, 24 tests). Rien ne l'importe en dehors de son test.

## Mise à jour du 10 décembre 2026 — branche `feat/profile-graphs`

Cette étude a été écrite à partir de l'ancien `main`. La base est désormais `feat/profile-graphs` (commit `ab61336`). Le choix entre plusieurs profils est traité dans `docs/plans/2026-12-10-choix-entre-profils.md`, qui remplace le diagramme de la section 5. Les constats ci-dessous sont **faux sur cette branche** ; le reste du document est conservé pour l'historique.

| Section | Constat d'origine | Sur `feat/profile-graphs` |
|---|---|---|
| Réponse courte, C1, section 4 | Niveau 1 « nom unique » suffisant | **Faux.** Le nom ne suffit jamais seul (décision de l'utilisateur, 10 décembre 2026) : il exclut ou confirme. Ancrage : chemin + identité de fichier + unicité, ou nom de lancement (étude « choix entre profils », section 2) |
| 1.1 | Un seul graphe, `configuration.json` | Les profils sont des graphes dans `%LOCALAPPDATA%\TimoxVasio\profile-graphs.json` (`src/profile_graph_store.cpp:221`), servis par `/api/v1/profiles` |
| 1.2, 4, 8 | Identifiant `virtual:TimoxVasio:app:<exe>[:autoN\|slotN]`, `NextIndex`, `PUT /api/v1/application-instances` | **Supprimés** (tâches 3 et 4). Identité `(pid, processStart)` (`include/vasio_client_manager.h:22-29`) ; port persisté `virtual:TimoxVasio:<pid>@<processStart>:<direction>:<canal>` ; les anciennes routes `app:` ne sont jamais appliquées et sont gardées en `.pre-profile-graphs.bak` (`src/audio_controller.cpp:1511-1513`) |
| 1.3 | La DLL lit `application-profiles.json` (`EffectiveProfileForExecutable`) | **Supprimé** (tâches 1 et 5). Le moteur annonce les canaux (`announcedInputChannels/OutputChannels`, `src/audio_transport_layout.h:30-31`) : `defaultClientChannels` ou la surcharge du processus fixée par l'application d'un profil |
| 1.3 | `PersistentRoutes::ResolveForClock` active une connexion quand ses extrémités existent | Une connexion appartient à un processus ; celles d'un processus terminé sont détruites (tâche 4c). Santé exposée : `connectionPoints`, `routeHealth`, `nodeHealth`, `graphLoops`, `contestedConnections` |
| 1.5 | `ClientStatusV2`, `kVersion = 9` | Disposition v10 (`src/audio_transport_layout.h:65`) ; `ClientStatusV2` inchangé, toujours sans nom de lancement |
| 1.6 | `processLoopback` par `processName` | Encore présent jusqu'à la tâche 9 du plan, qui le retire |
| 2 | `graph-profiles.json`, `match.exeName`, routes `/api/v1/graph-profiles` | `ProfileGraph {id, name, nodes, connections}` (`include/profile_graph.h:15-39`) ; application avec liaisons explicites et erreurs `PROFILE_MISMATCH`, `PROFILE_PROCESS_MISMATCH`, `PROFILE_ADAPTATION_REQUIRED`, `PROPOSAL_STALE` (`src/control_api_server.cpp:2021-2034`). Champs ajoutés proposés : étude « choix entre profils », section 7 |
| 3, C9 | `connection-recovery.json` pour l'idempotence | Les attentes d'application sont en mémoire (`pendingProfileApplications`) ; proposition : `profile-automatic-state.json` |
| 6, cas 5 | Le numéro d'instance n'est jamais réattribué | **Sans objet** : il n'y a plus de numéro d'instance |
| 8 | Migration `autoN`/`slotN` vers `match` | **Sans objet** : aucune conversion automatique (décision 3 du plan, tâche 6) |

## Réponse courte

Le moteur peut appliquer un profil tout seul quand **cinq conditions** sont réunies :

1. le client est reconnu **sans ambiguïté** ;
2. **un seul** profil automatique lui correspond ;
3. ce profil a été **marqué automatique** par l'utilisateur ;
4. le moteur n'est **ni en reconfiguration ni en transfert matériel** ;
5. le profil **n'exige pas un autre format** que celui du moteur.

L'application ne fait qu'**ajouter** des connexions, une seule fois par instance de processus. Dans tous les autres cas, le moteur **propose** le profil ou **attend**. Il ne devine jamais.

La première étape n'exige aucune modification du pilote. Le moteur lit déjà le chemin complet des processus pour les ponts WASAPI, il peut faire de même pour les clients ASIO.

## 1. Existant vérifié

Les six constats de la spécification sont exacts. Les précisions ci-dessous viennent du code.

1. **Un seul graphe sauvegardé.** `AudioControllerConfiguration` (`include/audio_controller.h:41`) contient `clockSource`, `physicalDriverId`, `sampleRate`, `bufferFrames`, `routes`, `wasapiBridges` et `nativeAudio`. Le fichier est `%LOCALAPPDATA%\TimoxVasio\configuration.json` (`src/audio_configuration_store.cpp:253`). Il n'existe ni profils multiples ni scènes.
2. **Identité d'une application.**
   - Le nom vient de `PROCESSENTRY32W::szExeFile`, le nom de base de l'exécutable sans chemin (`src/vasio_client_manager.cpp`, `Scan`).
   - Le numéro d'instance est attribué **une seule fois**, à l'attachement (`NextIndex`) : c'est le plus petit numéro libre parmi les instances non réclamées du même nom. Si plusieurs clients arrivent pendant le même balayage, ils sont traités dans l'ordre des PID (`std::map`), pas dans l'ordre de lancement.
   - L'identifiant sauvegardé est `virtual:TimoxVasio:app:<exe>[:autoN|slotN]:<direction>:<canal>`. L'instance n° 1 non réclamée n'a pas de suffixe (`instanceKey`, `src/persistent_routes.h`).
   - `resolveEndpoint` refuse d'activer une connexion si deux clients ont le même nom et la même clé (« Two instances need an explicit, unambiguous route »).
   - La réclamation `slotN` passe par `PUT /api/v1/application-instances` avec le PID et l'heure de création du processus (`ClaimInstance`, `src/vasio_client_manager.cpp:137`). L'interface ne l'appelle pas.
3. **Deux applications automatiques existent déjà.**
   - **Canaux** : c'est la DLL, dans le processus client, qui lit `application-profiles.json` dans le constructeur du pilote (`src/vasio_driver.cpp:64`, `src/vasio_compatibility_profile.cpp`). Elle connaît le chemin complet (`GetModuleFileNameW`), mais ne compare que le nom de base (`EffectiveProfileForExecutable`). Une modification ne vaut que pour les prochains lancements : l'API renvoie `restartRequiredClients` (`src/audio_controller.cpp:564`).
   - **Connexions** : `PersistentRoutes::ResolveForClock` active une connexion quand ses deux extrémités existent : client attaché avec le canal ouvert, pilote physique sélectionné, pont WASAPI lié.
4. **Format imposé.** C'est confirmé : `getBufferSize` renvoie `min = max = preferred` = bloc du moteur, `canSampleRate` n'accepte que la fréquence du moteur, et `createBuffers` renvoie `ASE_InvalidMode` sinon (`src/vasio_driver.cpp:242-331`).
5. **ASIO et la DLL.** ASIO ne transmet aucun nom de client. `ClientStatusV2` (`src/audio_transport_layout.h`) contient déjà `dllPath`, mais ni le chemin de l'exécutable ni un nom choisi. `kVersion = 9` (`src/audio_transport.cpp:12`).
6. **Autres sources d'identité.**
   - Le moteur lit déjà le chemin complet des processus avec `QueryFullProcessImageNameW` pour les ponts WASAPI (`src/wasapi_bridge_manager.cpp:48`).
   - Un pont `processLoopback` connaît **deux modes d'identité** : `processName`, qui suit l'application d'un lancement à l'autre, ou `processId` + `processCreationTime` + `processImagePath`, qui désigne une seule instance (`api/schemas/api-v1.json`). C'est le précédent à suivre.
   - `clientRoutings` concerne les clients qui publient leur routage interne par l'API, des plug-ins par exemple, et pas les clients ASIO en général.
7. **Concurrence.** Une écriture de configuration peut porter `expectedConfigurationRevision`. Si la révision a changé, le moteur répond `CONFIGURATION_CONFLICT` (`src/audio_controller.cpp:765`). L'interface fusionne alors son brouillon avec la dernière configuration confirmée (`mergeConfigurationDraft`, `gui/src/configuration-merge.js`). Le transfert matériel en cours est enregistré côté moteur, dans `connection-recovery.json`.

## 2. Modèle de profil

Un profil est un **graphe nommé**, enregistré à la main, et séparé du graphe courant.

```json
{
  "id": "reaper-live",
  "name": "Reaper — concert",
  "revision": 3,
  "automatic": true,
  "anchor": "app-reaper",
  "format": null,
  "physicalDriverId": "ssl12",
  "nodes": [
    { "id": "app-reaper", "kind": "application",
      "match": { "exeName": "reaper.exe", "imagePath": "C:\\REAPER\\reaper.exe", "launchName": null, "requireExplicit": false },
      "channels": { "inputs": 16, "outputs": 16 } },
    { "id": "ssl", "kind": "physical", "driverId": "ssl12" }
  ],
  "edges": [
    { "source": { "node": "app-reaper", "direction": "output", "channel": 1 },
      "destination": { "node": "ssl", "direction": "output", "channel": 1 },
      "gainDb": 0, "mute": false }
  ]
}
```

- **Stockage** : `%LOCALAPPDATA%\TimoxVasio\graph-profiles.json`, à côté de `configuration.json`, avec la même écriture atomique que `AudioConfigurationStore`.
- **Ancre** : le nœud application dont l'arrivée déclenche l'évaluation. Un profil sans ancre ne s'applique jamais automatiquement.
- **Nœuds application** : ils sont désignés par un `match` et jamais par un PID. `launchName` est le nom choisi au lancement (étape pilote, section 6). `requireExplicit` sert pour les exécutables génériques comme `python.exe` ou `javaw.exe`.
- **Canaux** : ils restent dans `application-profiles.json`, que lit la DLL. Le profil-graphe les reprend comme propriétés du nœud. Les appliquer revient à écrire `application-profiles.json` ; cela ne vaut qu'au prochain lancement, comme aujourd'hui.
- **Format** : `null` par défaut. Un profil peut exiger une fréquence et un buffer, mais n'impose jamais le changement au moteur (section 3, C5).
- **Lien avec le graphe courant** : appliquer un profil, c'est fusionner ses arêtes dans `configuration.json` (section 3, C8). Le graphe courant reste la seule vérité du moteur. Les arêtes sont traduites en identifiants persistants existants (`virtual:TimoxVasio:app:…`, `physical:…`, `wasapi:…`).

## 3. Tableau des conditions

« Vérifiée par » indique qui dispose de l'information.

| # | Condition | Statut | Vérifiée par | Si elle manque |
|---|---|---|---|---|
| C1 | Identité du client au moins au niveau « nom unique » (section 4) | **Nécessaire** | Moteur | Proposer : « Ce client est-il Reaper — concert ? » |
| C2 | Un seul profil automatique au meilleur niveau d'identité | **Nécessaire** | Moteur | Proposer les candidats, ne pas choisir |
| C3 | Profil marqué automatique par l'utilisateur | **Nécessaire** | Moteur | Ne rien faire ; le profil reste dans le menu contextuel du processus |
| C4 | Moteur ni en reconfiguration, ni en transfert matériel | **Nécessaire** | Moteur | Attendre, puis réévaluer à la fin |
| C5 | Format exigé par le profil égal à celui du moteur, si le profil en exige un | **Nécessaire** si le profil déclare un format, sinon inutile | Moteur | Proposer ; ne jamais changer le format du moteur automatiquement |
| C6 | Tous les nœuds du profil présents (pilote physique, ponts, autres applications) | **Inutile** | Moteur | Appliquer ; les arêtes incomplètes restent « Waiting for channels », comme aujourd'hui. Si le pilote physique diffère, signaler la reprise matérielle existante |
| C7 | Canaux ouverts par le client suffisants | **Inutile** | Moteur | Même comportement que C6 ; les canaux du profil valent au prochain lancement |
| C8 | Aucune connexion existante contraire | **Inutile**, car l'application n'ajoute que des connexions | Moteur | Garder le gain et le mute de l'utilisateur, ne rien supprimer |
| C9 | Pas déjà appliqué à cette instance de processus et à cette révision du profil | **Nécessaire** (idempotence) | Moteur | Ne rien faire |
| C10 | Brouillon non enregistré dans l'interface | **Inutile** pour le moteur, qui ne le voit pas | Interface | L'interface reçoit le conflit de révision et fusionne son brouillon (`mergeConfigurationDraft`) |

**Suffisant** : C1 ∧ C2 ∧ C3 ∧ C4 ∧ C9, plus C5 si le profil déclare un format. Aucune condition n'est suffisante seule.

**Idempotence (C9).** Le moteur enregistre `{profileId, profileRevision, pid, processCreationTime}` à chaque application, dans `connection-recovery.json` ou un fichier voisin. Au redémarrage du moteur, une instance déjà servie n'est pas resservie. Si l'utilisateur retire les connexions ajoutées, elles ne reviennent pas avant le prochain lancement de l'application.

**Écriture.** Le moteur applique avec `expectedConfigurationRevision`. En cas de conflit, il relit et réévalue, sans jamais écraser.

## 4. Niveaux d'identité

| Niveau | Signal | Disponible |
|---|---|---|
| 3 · Explicite | Nom choisi au lancement (`TIMOXVASIO_CLIENT`), ou instance réclamée `slotN` | `slotN` : oui, par l'API. Nom de lancement : exige la DLL et `kVersion` 10 |
| 2 · Chemin | Chemin complet identique et unique parmi les clients vivants | Oui, côté moteur avec `QueryFullProcessImageNameW`, sans toucher la DLL |
| 1 · Nom unique | Même nom de base, aucun autre client vivant de ce nom | Oui ; c'est ce que fait l'instance n° 1 aujourd'hui |
| 0 · Ambigu | Même nom de base, plusieurs clients vivants | N'autorise jamais l'application automatique |

L'ordre d'arrivée (`autoN`) n'est **jamais** un signal d'identité pour l'application automatique.

Le processus parent sert à l'affichage, pas à la correspondance : il peut s'agir d'un lanceur ou de l'Explorateur.

## 5. Diagramme de décision

```mermaid
flowchart TD
    A[Client attaché, ou client parti, ou fin de reconfiguration] --> B{Profil dont l'ancre correspond ?}
    B -- non --> X[Ignorer]
    B -- oui --> C{Au moins un profil automatique ?}
    C -- non --> X2[Ignorer · disponible dans le menu contextuel]
    C -- oui --> D{Identité au niveau 1 ou plus ?}
    D -- non --> P1[Proposer · identité incertaine]
    D -- oui --> E{Un seul candidat au meilleur niveau ?}
    E -- non --> P2[Proposer · plusieurs profils]
    E -- oui --> F{Déjà appliqué à ce processus et à cette révision ?}
    F -- oui --> X3[Ignorer]
    F -- non --> G{Reconfiguration ou transfert matériel ?}
    G -- oui --> W[Attendre puis réévaluer]
    G -- non --> H{Format exigé différent ?}
    H -- oui --> P3[Proposer · format]
    H -- non --> I[Appliquer : ajouter les arêtes, enregistrer, journaliser]
```

Chaque décision est écrite dans le journal du moteur (`EngineDiagnostics`, catégorie `profiles`), qu'elle aboutisse ou non, avec le profil, le client et la raison. Exemple : `Profile reaper-live proposed for reaper.exe pid 1234: identity-uncertain`.

Une proposition apparaît dans l'interface sous forme d'avis, et l'action reste dans le **menu contextuel du processus** (« Apply profile… »), avec le détail dans une boîte de dialogue. Rien n'est ajouté à la navigation de gauche, et aucun panneau n'apparaît à côté du graphe, conformément à `AGENTS.md`.

## 6. Cas limites

Chaque cas est couvert par un test du prototype.

| Cas | Aujourd'hui | Résultat attendu |
|---|---|---|
| 1. Deux instances du même exécutable lancées dans un autre ordre | Les connexions sont **inversées** (`auto1` / `auto2` suivent l'ordre) | Avec un nom de lancement ou `slotN` : chaque instance reçoit son profil. Sans : niveau 0, rien n'est appliqué, le profil est proposé |
| 2. Deux programmes avec le même nom d'exécutable | Confondus | Le chemin les distingue (niveau 2). Pour un exécutable marqué générique, un nom de lancement est exigé |
| 3. Application déplacée ou mise à jour | Correspondance par nom, sans signalement | Correspondance au niveau 1 si elle est seule de ce nom ; avis « path-changed » proposant de mettre à jour le chemin du profil |
| 4. Hôte de plug-in, ou moteur audio dans un processus séparé | Le client est le processus qui a chargé la DLL | Inchangé : on compare l'exécutable de ce processus (`BitwigAudioEngine-X64.exe`, par exemple), pas son parent. Le parent est affiché pour aider l'utilisateur |
| 5. Relance avant que l'ancienne instance ait libéré le pilote | La nouvelle reçoit `auto2` **pour toute sa durée** : ses connexions ne reviennent jamais | Niveau 0 tant que l'ancienne vit : attendre. Au départ de l'ancienne, réévaluation : niveau 2, application |

Le cas 5 révèle un défaut actuel, indépendant des profils : le numéro d'instance n'est jamais réattribué.

## 7. Inspiration PipeWire et ce qui change

| Idée | Dans PipeWire / WirePlumber | Dans TimoxVasio |
|---|---|---|
| Identité par propriétés | `application.name`, `application.process.binary`, `node.name` imposable par `PIPEWIRE_PROPS` | Niveaux 1 à 3. ASIO ne donne pas de nom : la DLL lit une variable d'environnement de lancement, équivalent de `PIPEWIRE_PROPS` |
| Restauration par règles | `stream.rules` et la restauration de cible sont stockées par application et par groupe de ports. WirePlumber **ne restaure pas** les liens faits à la main dans un patchbay ; ce sont des outils comme qpwgraph qui s'en chargent | Les profils-graphes jouent ce rôle de patchbay, mais dans le moteur, pour fonctionner sans interface |
| Désactiver la restauration | `state.restore-target = false` par règle | `automatic: false` par profil, et `requireExplicit` pour les exécutables génériques |
| Fréquence changée seulement au repos | `clock.allowed-rates` | Non repris : le format reste imposé (C5 propose, ne change jamais) |
| Numérotation des doublons | Les clients JACK en double reçoivent un suffixe, dépendant de l'ordre | Écarté : c'est le défaut des cas 1 et 5 |

## 8. Compatibilité et migration

- Les connexions existantes ne changent pas : `configuration.json` garde ses identifiants, et `autoN` comme `slotN` continuent de fonctionner.
- **Création d'un profil à partir de l'existant** (manuelle, depuis le menu contextuel du processus) :
  - `app:<exe>` sans suffixe donne `match.exeName` ;
  - `slotN` donne `match.slot` ;
  - `autoN` (N ≥ 2) donne un profil **non automatique**, avec un avertissement : l'ordre d'arrivée n'est pas une identité.
- **Format partagé pilote–moteur** : seule l'étape du nom de lancement le change (`ClientStatusV3`, `kVersion` 10). Le pilote et le moteur doivent être livrés ensemble, avec le nouveau chemin versionné du pilote décrit dans `AGENTS.md`.
- **API** : nouvelles routes uniquement, aucune route existante modifiée.

```json
"graphProfile": {
  "type": "object",
  "required": ["id", "name", "revision", "automatic", "nodes", "edges"],
  "properties": {
    "id": { "type": "string", "pattern": "^[a-z0-9-]{1,64}$" },
    "name": { "type": "string", "minLength": 1, "maxLength": 128 },
    "revision": { "type": "integer", "minimum": 0 },
    "automatic": { "type": "boolean" },
    "anchor": { "type": ["string", "null"] },
    "format": { "oneOf": [{ "type": "null" }, { "type": "object", "required": ["sampleRate", "bufferFrames"] }] },
    "nodes": { "type": "array", "maxItems": 256 },
    "edges": { "type": "array", "maxItems": 4096 }
  }
}
```

Routes proposées :
- `GET /api/v1/graph-profiles` et `PUT /api/v1/graph-profiles` (avec révision attendue) ;
- `POST /api/v1/graph-profiles/{id}/apply`, pour l'application manuelle ;
- un événement `profile.decision` qui diffuse les propositions et les applications.

## 9. Découpage en tâches

| # | Tâche | Vérification | Pilote modifié |
|---|---|---|---|
| T1 | Règle de décision en C++ sans dépendance Windows (`graph_profile_policy.h`), reprenant le prototype | Tests hors Windows, mêmes cas que le prototype | Non |
| T2 | Stockage `graph-profiles.json` et validation | Tests hors Windows pour la validation ; écriture atomique sous Windows | Non |
| T3 | Routes API et schéma, tests de contrat | `api-contract.test.cjs` | Non |
| T4 | Chemin complet des clients ASIO via `QueryFullProcessImageNameW`, exposé dans `virtualDrivers[].clients` | Windows | Non |
| T5 | Évaluation dans le moteur : à l'attachement, au départ d'un client, en fin de reconfiguration ; application avec révision attendue ; journal ; mémoire des instances servies | Windows, avec deux applications ASIO | Non |
| T6 | Interface : « Save as profile… » et « Apply profile… » dans le menu contextuel du processus, catalogue en boîte de dialogue, avis de proposition | Tests React hors Windows | Non |
| T7 | Nom de lancement `TIMOXVASIO_CLIENT` lu par la DLL, `ClientStatusV3`, `kVersion` 10 | Windows, pilote et moteur livrés ensemble | **Oui** |
| T8 | Réattribution du numéro d'instance au départ d'un client (défaut du cas 5), indépendante des profils | Windows | Non |

T1 à T6 forment une première étape utile, sans modifier le pilote : niveaux 1 et 2, et `slotN` par l'API.

**Révisé le 10 décembre 2026.** Ce découpage dépendait de `main`. Il est remplacé par les tâches 12 à 19 de `docs/plans/2026-12-10-choix-entre-profils.md` (section 9), qui suivent le plan `docs/superpowers/plans/2026-12-10-profile-graphs-no-name-matching.md` :
- T1 → 14 ;
- T2 → 12 (le stockage existe, on l'étend) ;
- T3 → 18 (pas de nouvelles routes, `/api/v1/profiles` existe) ;
- T4 → 13 (chemin **et** identité de fichier) ;
- T5 → 15 et 16 ;
- T6 → 17 ;
- T7 → 19 ;
- **T8 obsolète** (numéro d'instance supprimé par la tâche 3).

Le niveau 1 « nom unique » et `slotN` ne font plus partie de la première étape.

## 10. Décisions du 10 décembre 2026

| # | Question | Décision |
|---|---|---|
| 1 | Chemin changé, application seule de son nom | ~~Oui, appliquer avec un message.~~ **Révisée le 10 décembre 2026 : proposer, ne pas appliquer.** Raison : l'utilisateur a décidé que le nom d'exécutable n'est jamais suffisant seul ; un chemin changé ne laisse que le nom et l'identité de fichier (niveau 1 « partiel »). La boîte de détail offre « mettre à jour le chemin du profil ». Les exécutables génériques exigent un nom de lancement. |
| 2 | Plusieurs profils pour une même application | **Refusé : « un seul profil automatique par application » ne convient pas.** C'est le cœur du problème. Il faut examiner tout ce qui décrit un profil pour choisir le bon. Voir `docs/plans/2026-12-10-spec-choix-entre-profils.md` et la règle proposée dans `docs/plans/2026-12-10-choix-entre-profils.md`. |
| 3 | Mode exclusif | **Oui, seulement en application manuelle.** |
| 4 | Attendre toutes les applications d'un profil | **Non.** Appliquer à l'arrivée de l'ancre. |
| 5 | Canaux | **Écrits à l'enregistrement du profil**, pas à son application. |
| 6 | Corriger la réattribution du numéro d'instance (T8) avant les profils | ~~Oui.~~ **Obsolète le 10 décembre 2026** : sur `feat/profile-graphs`, la tâche 3 a supprimé le numéro d'instance (`NextIndex`, `ClaimInstance`) ; il n'y a plus rien à réattribuer. |

Conséquence pour la condition C2 : « un seul candidat » reste la règle de repli, mais le choix entre plusieurs candidats doit être conçu (étude suivante).

**Ajouts du 10 décembre 2026** (décisions de l'utilisateur, branche `feat/profile-graphs`) :
- l'application automatique n'existe que pour les profils marqués automatiques par l'utilisateur ; cela assouplit la décision 3 du plan pour ces seuls profils ;
- l'ordre de lancement n'est jamais une identité ;
- le format n'est jamais changé automatiquement ;
- appliquer n'ajoute que des connexions ;
- la première étape fonctionne sans modifier le pilote.
