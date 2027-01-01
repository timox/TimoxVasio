# API locale de contrôle TimoxVasio v1

**Français** | [English](API.en.md)

Cette API est le contrat entre l’interface de contrôle et le moteur natif. Electron main en est le client ; le renderer ne lit ni le registre, ni le fichier de configuration, ni la mémoire audio partagée.

Pour une prise en main par étapes, avec schéma d’architecture et exemples
PowerShell/Node.js, voir le [quick start API](API_QUICKSTART.md). Ce fichier
reste la référence détaillée du contrat.

La définition [Swagger/OpenAPI 3.1](../api/openapi-v1.json) décrit les routes HTTP et référence les schémas JSON partagés. Son extension `x-websocket` décrit les commandes, réponses et événements de la connexion WebSocket. Le [guide des fonctions](FONCTIONS.md) illustre les mesures et la console intégrée.

Le serveur natif utilise `cpp-httplib` 0.58.0 pour HTTP et WebSocket, et `nlohmann/json` 3.12.0 pour encoder et décoder les messages. Les en-têtes et licences de ces dépendances sont conservés dans `vendor/`.

L’inventaire physique énumère les pilotes ASIO enregistrés sans les ouvrir. `capabilitiesKnown` vaut `false` et les capacités sont vides tant qu’un pilote n’a pas été explicitement sélectionné et ouvert par le moteur.

Les messages sont encodés en JSON UTF-8. Les schémas normatifs sont dans [`schemas/api-v1.json`](../api/schemas/api-v1.json). Les unités sont explicites dans les champs : fréquence en hertz, taille de buffer en frames, canal numéroté à partir de 1, gain en dB et niveau de crête en dBFS.

## Link musical et Link Audio

Les deux fonctions sont pilotables par cette API, sans dépendre de la fenêtre Electron :

| Route | Usage |
| --- | --- |
| `GET /api/v1/link` | Participation musicale locale, tempo, transport et phase. |
| `PUT /api/v1/link` | Activer le participant musical autonome et commander son tempo ou son transport selon le contrat existant. |
| `GET /api/v1/link/audio` | Instantané du client audio appartenant au moteur : état Link, canaux annoncés, publication, abonnement, délai et compteurs. |
| `PUT /api/v1/link/audio` | Ouvrir/fermer ce client, publier, recevoir, changer de canal ou régler sa marge de réception. |

Le moteur possède le client audio externe `TimoxLinkClient.exe`, vérifié contre
le SHA-256 de son build. Electron utilise ces routes et l’événement WebSocket
`link.audio.changed` ; il ne possède plus un autre gestionnaire de processus.
Les clients en console indépendants restent leurs propres participants. Cette
API ne ferme pas ces autres processus et ne prétend pas les administrer.

Link découvre les pairs automatiquement sur le LAN. Il ne propose pas ici de
catalogue de sessions nommées à sélectionner. `peers` compte les pairs découverts ;
`channelProviders` décrit uniquement les canaux audio annoncés. Les participants
musicaux et audio peuvent être des participants SDK distincts : leurs observations
sont identifiées séparément et aucune horloge d’interface n’est reconstruite.

Les instantanés musicaux et audio exposent `beat`, `phase`, `quantum`,
`observedAtUs`, `quantumStartBeat`, `quantumStartAtUs`, `nextQuantumBeat`,
`nextQuantumAtUs` et `transportAtUs`, calculés
sur une même capture du SDK. `clock: "link-local-monotonic"` identifie le domaine
du participant local, en microsecondes, distinct d’UTC/NTP et du temps d’un autre
ordinateur. Le tempo et le couple beat/temps décrivent la correspondance de la
timeline capturée ; le prochain début de quantum vient de `nextPhaseMatch` et
`timeAtBeat` du SDK. Le quantum décrit notre interprétation locale, pas une
signature rythmique imposée aux autres participants.

Pour se recaler sans dépendre du délai HTTP, `PUT /api/v1/link` avec
`{"startOnBar":true}` réutilise le départ quantifié existant, calculé côté moteur
sur le SDK et après les échéances MIDI déjà engagées. Sa réponse contient
l’intention de transport datée dans `transportAtUs` et `startInMs` pendant
l’attente. Un lecteur doit avoir explicitement activé son suivi Link pour suivre
cette intention ; le lecteur SCMixer effectue alors son lancement dans son
rendu audio d’après sa grille de fichier. L’API du relais ne peut pas déplacer
le curseur d’un lecteur indépendant ni activer son suivi en cachette. Les temps
retournés servent à observer et préparer le recalage ; déclencher localement à
la réception d’une réponse HTTP ne garantit pas un départ au premier temps.

Une lecture `GET` demande un seul instantané au client actif. Si les ports sont
fermés, `audio` et `session` valent `null`. Une erreur ou une donnée indisponible
n’est pas présentée comme une liste vide. Les notifications ne déclenchent aucun
GET et ne valent pas confirmation d’une commande.

Exemple de corps pour `PUT /api/v1/link/audio`, en utilisant chaque fois la
révision observée dans la réponse ou l’événement, sans relire automatiquement :

```json
{"op":"open","frames":256,"revision":0}
```

La taille de bloc doit être celle du moteur à 48 kHz. L’ouverture ne publie ni
ne reçoit du son, et ne crée aucun câble. Une fois le canal réellement annoncé,
les commandes sont `subscribe` (`id`, `offsetMs`), `publish` (`name`,
`shareSession:true`), `unsubscribe`, `unpublish`, `switch` (`previousId`, `id`,
`offsetMs`) et `set-delay` (`id`, `previousOffsetMs`, `offsetMs`). La marge est
explicite, de 1 à 500 ms. `set-delay` réabonne ce même canal et remet ses compteurs
à zéro ; si la réouverture échoue, il reste désabonné avec l’erreur.

`close` retire nos branches audio et quitte notre participation, sans arrêter
les autres applications Link. Ces commandes audio ne démarrent pas le lecteur
source et ne changent pas sa vitesse. Le contrôle musical utilise `/api/v1/link`
ou le mode de synchronisation explicite du lecteur avec grille.

Les mutations exigent `revision`, égale à `audioRevision` observée. Une ancienne
révision ou une opération concurrente est refusée par HTTP 409, sans réparation,
rejeu ou nouvelle lecture. Une requête invalide reçoit 400 ; un client manquant,
un binaire différent, une erreur de contrôle ou une échéance dépassée reçoit 503.
Après une défaillance du contrôle, fermer explicitement avant une nouvelle
ouverture. Une erreur de contrôle ne provoque pas un arrêt caché du flux audio.
Les détails sont aussi visibles dans Diagnostic, rubrique `link-audio`.

## Adresse et lecture

Le moteur écoute uniquement sur l’interface loopback `127.0.0.1`. Le port peut être demandé à son démarrage ; le port `0` demande un port disponible. Le processus client récupère le port sélectionné dans l’information de démarrage du moteur.

Le moteur n’ouvre aucun accès réseau. Depuis une machine Linux, le [SDK de commande](../sdk/client/README.md#linux) passe par un tunnel SSH vers le PC Windows.

| Requête | Réponse |
|---|---|
| `GET /api/v1/state` | État courant confirmé du moteur, sélection matérielle, configuration TimoxVasio, routes, inventaires et paires stéréo actives |
| `GET /api/v1/drivers` | Inventaire des pilotes matériels ASIO découverts, du pilote virtuel TimoxVasio et des paires stéréo mesurables |
| `GET /api/v1/devices/ssl12` | État du module SSL 12 optionnel (`enabled`/`available`), fréquence réelle et historique borné des notifications d’état, état I/O Mode, préamplis et monitoring lus depuis la carte, vumètres matériels ; cibles host-owned des huit tranches et sends, séparées des valeurs dernièrement envoyées à la carte. |
| `PUT /api/v1/devices/ssl12` | `{ "enabled": true|false }` active ou désactive le module optionnel ; Timox ne contacte pas D2XX lorsqu’il est désactivé. Les autres demandes contrôlent I/O Mode, préampli et monitoring, une tranche du mixeur (`strip`, `faderDb`, `pan`, `mute`, `solo`), un send auxiliaire (`strip`, `bus`, `valueDb`), les bus maîtres, le loopback ou les boutons USER. Monitor est le mix principal, pas un send auxiliaire. Le loopback accepte 0=None, 1–4=Playback 1–2 à 7–8, 5=Monitor, 6=Line 3–4, 7=Headphones A et 8=Headphones B. Les écritures continues et autres commandes sans accusé restent des valeurs envoyées par Timox, pas un état lu. |
| `GET /api/v1/openapi.json` | Document OpenAPI servi localement pour Swagger UI |
| `GET /api/v1/schemas/api-v1.json` | Schéma JSON partagé référencé par le document OpenAPI |
| `GET /api/v1/profiles?query=` | Catalogue des profils-graphes, recherche texte |
| `PUT` / `DELETE /api/v1/profiles/{id}` | Enregistrement ou suppression d’un profil-graphe |
| `POST /api/v1/profiles/{id}/apply` | Application d’un profil avec des liaisons explicites nœud → processus ou pilote |
| `GET /api/v1/pwar` | Adresse réseau PWAR enregistrée dans `pwarASIO.cfg` |
| `PUT /api/v1/pwar` | Enregistre l’adresse et le port de destination PWAR sous Windows |
| `GET /api/v1/virtual-sound-card` | État de la carte son Windows « TimoxVasio » servie en USB/IP (activée, attachée, erreur) |
| `PUT /api/v1/virtual-sound-card` | Active ou retire la carte son Windows `{"enabled": true\|false}` . Ajoute ou retire aussi son nœud « Windows » dans le graphe ; nécessite usbip-win2 |
| `ws://127.0.0.1:<port>/api/v1/ws` | Commandes de configuration et événements d’état/audio |

I/O Mode contourne la matrice du mixer SSL 12 et impose son routage direct ; il ne coupe pas le flux audio. Timox ne bloque donc pas les commandes de mixage sur la seule valeur I/O Mode. En I/O Mode, l’application des commandes de matrice par la carte n’est pas garantie : les valeurs de faders et de sends affichées sont les dernières valeurs envoyées par Timox, pas une confirmation matérielle. Le mode permet notamment aux sorties de fonctionner à 176,4/192 kHz sans downsampling.

Ces deux routes gèrent uniquement les paramètres réseau Windows enregistrés.
`PUT` renvoie `reopenRequired` : il faut redémarrer le client PWAR Windows pour
qu'il recharge ces paramètres. Timox ne démarre pas ce client et ces routes ne
signalent ni sa connexion ASIO, ni l'activité réseau ou audio. Quand le client
ouvre `TimoxVasio.dll`, il apparaît dans `virtualDrivers[].clients` comme une
application ASIO ordinaire. Dans le graphe, route une source vers ses entrées
pour envoyer le son vers Linux ; routez ses sorties vers une destination pour
recevoir le son depuis Linux. La carte ASIO physique locale reste sélectionnée
indépendamment.

Les deux routes HTTP sont appelées sous le même préfixe `http://127.0.0.1:<port>`.

Le déroulé du nombre de canaux annoncé (valeur globale, profil appliqué, reset
de l'hôte) est schématisé dans
[Séquences du pilote](DRIVER_SEQUENCES.md#2-nombre-de-canaux-annoncé-par-le-moteur).
Le document [OpenAPI](../api/openapi-v1.json) est la définition utilisée pour
présenter ces routes dans Swagger UI.

Les réponses HTTP sont des objets JSON conformes à `definitions.state` ou `definitions.drivers`. Un pilote matériel contient ses ports d’entrée et de sortie, les taux annoncés par son pilote ainsi que ses capacités de buffer. TimoxVasio expose les processus directement attachés via ASIO et leurs canaux alloués par `createBuffers`. Un client reste listé si ses tableaux `inputChannels` et `outputChannels` sont vides : il a ouvert le pilote, mais n’a pas encore créé de ports routables. Cette adhésion directe ne prouve pas à elle seule que des buffers contiennent un signal audible.

Un client est identifié par `pid` et `processStart` (heure de création du processus en ticks FILETIME, chaîne décimale) ; `processName` n’est qu’un texte affiché, jamais une identité. `announcedInputChannels` et `announcedOutputChannels` donnent les nombres de canaux que le moteur annonce à ce processus : ceux d’un profil appliqué tant que le processus vit, sinon `defaultClientChannels` (0 seulement avant la première annonce).

Depuis le moteur 1.3.8, `inputPorts` et `outputPorts` énumèrent tous les I/O configurés, même non ouverts, avec `name`, `nameSource` (`driver`, `manual`, `client`) et `isOpen`. Les listes `inputChannels`/`outputChannels` restent les canaux ouverts observés par le pilote. ASIO ne révèle pas les routes internes de l'application.

`timoxAware` vaut `true` tant qu'une publication `client.routing.publish` acceptée existe pour ce processus précis ; sinon le client est classique (`false`). Les routes publiées restent dans `clientRoutings` ; aucune route interne n'est supposée. Chaque publication acceptée efface les renommages manuels de ce processus et donne priorité aux noms publiés, puis aux noms génériques pour les canaux non nommés.

Renommage via le WebSocket : `{"id":"rename-1","command":"client.port.rename","payload":{"processId":42,"processStart":"134414297741060154","direction":"input","channel":1,"name":"Micro chant"}}`. Le processus exact doit être attaché et le canal configuré, ouvert ou non. `name` accepte 128 octets UTF-8 ; vide, il retire le renommage. Ce nom d'affichage survit à la recréation des buffers, mais pas à la fin du processus, au redémarrage du moteur ou à sa prochaine publication. Il ne modifie aucun bus ni route audio. Les noms et leur origine sont diffusés dans `state`, `drivers` et `devices.changed`. Erreurs : `INVALID_CLIENT_PORT`, `CLIENT_NOT_ATTACHED`.

Le snapshot expose aussi `nativeAudio` en lecture seule. `enabled` décrit
l'intention du contrôleur ; `state` vaut `disabled`, `starting`, `running`,
`unavailable`, `denied`, `ownedElsewhere`, `removed` ou `failed`. Un état conservé
du worker ne suffit pas à déclarer le backend actif : `running` exige un manager
attaché et un worker en fonctionnement. `masterRunning` et `attached` sont les
observations du manager. Une erreur du worker peut précéder son retrait du
graphe : `attached=true` seul ne prouve donc pas que le flux fonctionne.

`nativeFormat` décrit le protocole fixe PCM32 stéréo à 48 kHz, pas la détection
d'un périphérique installé. `graphFormat` vaut `null` hors fonctionnement ;
sinon il contient `sampleRate`, `channels` et `maxQuantum`. `epoch` et
`wireGeneration` sont des chaînes décimales conservant les 64 bits.
`systemError` conserve le code Windows brut. Après un échec, la session est
rouverte une fois, sur sa propre défaillance ou sur un changement de
périphérique signalé par Windows ; il n'y a pas de nouvelle tentative minutée.
Les compteurs `health` suffixés `NativeFrames` et `discardedPacingFrames`
comptent des frames à 48 kHz ; `captureSilencedGraphFrames` compte des frames
à la fréquence du graphe. Les autres compteurs comptent des événements. Ils
peuvent conserver la dernière observation après désactivation et ne constituent
pas une mesure de latence ni de silence acoustique.

Ce lot n'ajoute aucune commande d'activation native : `nativeAudio` est encore
refusé dans `configuration.apply`. L'authentification API/IPC et la qualification
du service restent requises avant activation publique du backend.

Forme des identifiants d’extrémités :

```text
physical:<driverId>:input:<channel>
physical:<driverId>:output:<channel>
virtual:TimoxVasio:<client-pid>:input:<channel>
virtual:TimoxVasio:<client-pid>:output:<channel>
```

Le suffixe canal est un entier décimal à partir de 1. Les ID renvoyés par le moteur sont à réutiliser tels quels dans la configuration et les vues.

`GET /api/v1/state` distingue `routes`, les routes actuellement actives, de
`configuredRoutes`, toutes les routes enregistrées. Un port virtuel y est
enregistré sous `virtual:TimoxVasio:<pid>@<processStart>:<input|output>:<canal>` :
il n’est jamais attribué à un autre processus, même de même nom ou de même PID.
`configuration.apply` accepte les deux formes, mais un port virtuel n’est valide
que s’il est ouvert maintenant par ce processus.

Quand Windows confirme la fin d’un processus (PID absent ou heure de création
différente), le moteur détruit les connexions qui le nomment, en direct comme au
chargement de la configuration : sans rapprochement par nom, elles ne pourraient
plus redevenir valides. Chaque destruction est journalisée et incrémente
`configurationRevision`. Un processus encore vivant garde ses connexions, même
s’il a fermé le pilote ; si Windows refuse l’accès au processus, rien n’est détruit.

### Santé du graphe

L’état décrit le graphe sans rien bloquer ni détruire :

- `connectionPoints[]` : chaque point utilisable par une connexion, avec son propriétaire (`pid` + `processStart`, `physicalDriverId` ou `bridgeId`), sa direction, son canal, `state` (`available` ou `unavailable` avec `reason`) et `routeIds`. Plusieurs connexions peuvent se cumuler sur un même point : il n’y a pas d’état « occupé ». Un canal nommé par une route mais non ouvert ou absent est `unavailable` ; les autres canaux fermés ne sont pas listés.
- `routeHealth[]` : une entrée par route de `configuredRoutes`, dans l’ordre `duplicate` (même source et même destination qu’une route précédente), `dead` (processus `pid@processStart` plus attaché), `orphan` (extrémité absente ou illisible), `unusable` (processus vivant, canal non ouvert), sinon `active`, toujours avec `reason`.
- `nodeHealth[]` : `alive` ou `dead` avec `reason` pour chaque processus (`process:<pid>@<processStart>`), pilote physique (`physical:<driverId>`) et pont (`bridge:<bridgeId>`). Un pont configuré mais arrêté est `dead` et ses routes `unusable`.
- `graphLoops[]` : circuits du graphe configuré (`nodeIds`, `routeIds`) et `hasExit`, vrai si un nœud du circuit atteint une sortie physique, un pont de rendu ou la sortie Windows. Un processus transmet ses entrées à ses sorties ; un pilote, un pont ou l’audio Windows a un côté source et un côté destination qui ne se rebouclent pas.
- `contestedConnections[]` : paires de points créées puis détruites au moins 3 fois en 10 s par au moins deux origines (`origins` : connexion WebSocket ou moteur). L’événement `routes.contested` les signale et le journal les inscrit.

### Fichiers des versions précédentes

Sur `POST /api/v1/profiles/{id}/apply`, `rememberChannels: true` mémorise les nombres d’entrées et sorties pour les prochaines instances du même exécutable, sans distinction de casse ou de dossier. Le profil doit contenir un seul client ASIO sans connexion. Conservez ce champ lors de la validation de la proposition. Une proposition seule ne change rien. Par défaut, l’application reste limitée au processus choisi. Le moteur conserve ces réglages séparément dans `profile-graphs.json.channels.json`. Aucun câble n’est rétabli.

Les anciennes associations par nom d’exécutable ne sont plus lues. Au premier démarrage, `application-profiles.json` est renommé `application-profiles.json.pre-profile-graphs.bak`. Si `configuration.json` contient des routes sans identité de processus (anciens identifiants `app:<exe>` ou PID seul), le moteur les ignore, copie d’abord le fichier sous `configuration.json.pre-profile-graphs.bak` et l’écrit au journal. Une copie existante n’est jamais remplacée. Ces routes ne sont ni appliquées ni converties.

## Profils-graphes

Un profil est un graphe enregistré et chargé à la main : un nom libre, des nœuds (type, application ciblée, nombres d’entrées et de sorties) et les connexions entre ces nœuds. Le moteur ne crée, ne rapproche et n’applique jamais un profil de lui-même. Le catalogue est stocké dans `%LOCALAPPDATA%\TimoxVasio\profile-graphs.json` ; chaque enregistrement garde la version précédente dans `profile-graphs.json.previous`.

- `GET /api/v1/profiles?query=<texte>` : catalogue ; `query` filtre sans tenir compte des majuscules sur le nom et les applications ciblées, comme un seul texte. Ordre d’enregistrement, aucun classement, aucune suggestion.
- `PUT /api/v1/profiles/{id}` : crée ou remplace le profil (corps = graphe complet, `id` égal à celui du chemin). Erreur `INVALID_PROFILE`.
- `DELETE /api/v1/profiles/{id}` : 204, ou 404 `PROFILE_NOT_FOUND`.

```json
{
  "id": "renoise-live", "name": "Renoise live",
  "nodes": [
    { "id": "daw", "type": "asio-client", "targetApplication": "Renoise.exe", "inputChannels": 2, "outputChannels": 4 },
    { "id": "out", "type": "physical-output", "targetApplication": "", "inputChannels": 0, "outputChannels": 8 }
  ],
  "connections": [
    { "sourceNodeId": "daw", "sourceChannel": 1, "destinationNodeId": "out", "destinationChannel": 1, "gainDb": 0, "mute": false }
  ]
}
```

Types de nœuds : `asio-client` (sorties = sources, entrées = destinations, 1 à 256 chacune, `targetApplication` obligatoire), `physical-input`, `physical-output`, `test-signal` (une source, sans liaison). Les nœuds `wasapi-*` s’enregistrent mais ne sont pas encore liables : l’application d’un profil qui en contient est refusée (`PROFILE_MISMATCH`, `type-not-bindable`).

`POST /api/v1/profiles/{id}/apply` avec `{ "bindings": [ { "nodeId": "daw", "pid": 4242, "processStart": "133…" }, { "nodeId": "out", "physicalDriverId": "…" } ], "expectedConfigurationRevision": 12 }`. Seules ces liaisons explicites comptent ; rien n’est cherché par nom. Contrôles, dans l’ordre :

1. chaque nœud qui en a besoin est lié à un objet de son type, chaque processus lié est attaché, sinon 409 `PROFILE_MISMATCH` avec la liste des écarts par nœud (`not-bound`, `node-type`, `type-not-bindable`, `unknown-node`, `bound-twice`, `process-absent`) ;
2. le nom d’exécutable du processus lié égale `targetApplication` (majuscules ignorées), sinon 409 `PROFILE_PROCESS_MISMATCH` (`process-name`) — c’est un contrôle de la liaison faite par l’utilisateur ;
3. le processus annonce les nombres de canaux du nœud, sinon 409 `PROFILE_ADAPTATION_REQUIRED` avec `proposalId` et, par nœud, `inputChannels`/`outputChannels` `{ process, imposed }` ; aucune connexion n’est déplacée ni abandonnée ;
4. chaque extrémité est disponible maintenant (canal ouvert par le processus, canal physique présent), sinon 409 `PROFILE_MISMATCH` (`endpoint-unavailable`).

Si tout concorde, chaque client lié garde les canaux de son nœud (tant que ce processus vit, y compris s’il recrée le pilote) et les connexions absentes sont créées sur les mêmes numéros de canaux en une seule révision : réponse `{ "waitingForClientReset": false, "connectionCount": n }`. Renvoyer la requête avec `acceptProposalId` applique exactement la proposition : les canaux imposés sont annoncés (le pilote demande une réinitialisation à son hôte) et la réponse est `{ "waitingForClientReset": true, … }` ; les connexions ne sont créées qu’une fois les canaux réellement ouverts par l’hôte. L’attente, en mémoire seulement, est visible dans `state.pendingProfileApplications` ; elle est abandonnée (et journalisée) si un processus lié se termine, si une nouvelle application lie l’un de ses processus ou si la configuration change. 409 `PROPOSAL_STALE` si le profil, les liaisons ou les canaux d’un processus lié ont changé depuis la proposition ; 409 `CONFIGURATION_CONFLICT` si `expectedConfigurationRevision` diffère. Aucune erreur ne laisse d’état partiel.

Après l’ouverture explicite d’un pilote physique, le champ `name` de ses endpoints reprend le nom de canal renvoyé par `IASIO::getChannelInfo`. Si le pilote ne fournit pas de nom exploitable, le moteur publie un nom de remplacement composé du nom du pilote, de la direction et du numéro de canal. Avant l’ouverture, les endpoints et capacités physiques sont vides.

## WebSocket

Chaque commande est un message JSON :

```json
{
  "id": "request-42",
  "command": "configuration.apply",
  "payload": {
    "physicalDriverId": "physical-driver-stable-id",
    "sampleRate": 48000,
    "bufferFrames": 256,
    "routes": [
      {
        "id": "route-1",
        "sourceEndpointId": "virtual:TimoxVasio:1234:output:1",
        "destinationEndpointId": "physical:physical-driver-stable-id:output:1",
        "gainDb": 0.0,
        "mute": false
      }
    ]
  }
}
```

`id` est une chaîne non vide de 1 à 128 caractères et doit être unique parmi les commandes en attente sur cette connexion. La commande `configuration.apply` remplace le pilote physique, la fréquence, la taille de buffer et la liste complète des routes. L’objet complet est validé avant mutation. Une répétition ne duplique pas les routes; elle peut néanmoins interrompre brièvement le flux pendant la reconfiguration.

`GET /api/v1/state` expose `configurationRevision`, incrémenté après chaque configuration enregistrée. Un client qui édite une copie de l'état peut envoyer `expectedConfigurationRevision` dans le payload de `configuration.apply`. Si une autre application a appliqué une configuration entre-temps, l'API répond `CONFIGURATION_CONFLICT` avant toute mutation. Les clients qui omettent ce champ conservent le comportement historique de remplacement complet ; ils doivent relire l'état et préserver les routes des autres applications.

Après un refus, `GET /api/v1/state` garde le pilote, la fréquence, le tampon et les connexions enregistrés ; `lastError` nomme la carte refusée. Si le pilote ne répond pas en 5 s, `engine.status` passe en `error` ; la demande reste en attente et s’applique si le pilote finit par répondre.

`sampleRate` et `bufferFrames` sont les valeurs du pilote physique choisi. `null` demande respectivement le taux courant et la taille préférée annoncés par ce pilote. Le moteur fixe le taux physique, relit ses capacités dépendantes du taux et refuse toute taille qu’il n’annonce pas. TimoxVasio reçoit exactement ces valeurs ; il n’a pas de réglage de fréquence ou de taille indépendant.

`GET /api/v1/state` et `GET /api/v1/drivers` incluent `stereoPairs`. Ce sont
les paires de sorties L/R adjacentes d’un même client, dont les deux canaux sont
ouverts et reliés par une route. `audio.correlation.start` sélectionne une paire
par son `stereoPairId`; `audio.correlation.stop` arrête la mesure. La sélection
est globale au moteur et une seule paire est mesurée à la fois.

Les commandes `{ "id": "start-1", "command": "engine.start" }` et
`{ "id": "stop-1", "command": "engine.stop" }` n’ont pas de payload.

La commande `{ "id": "mesures-1", "command": "performance.measurements.set", "payload": { "enabled": true } }` active les mesures par étape ; `false` les arrête et efface la fenêtre précédente. Elle est idempotente. Les mesures sont désactivées à chaque démarrage du moteur. `GET /api/v1/state` expose toujours `performanceMeasurements` avec `enabled`, `sampleEveryCallbacks: 16` et `window`. La fenêtre vaut `null` avant cinq secondes complètes ou lorsque la collecte est désactivée. Une fenêtre complète porte `durationMs: 5000`, `clients` et `physical`. Chaque client identifié par `processId` et `driverId` expose `hostCallback`, `ringWrite`, `ringWait` et `ringWaitDiscardedBlocks` ; le moteur physique expose `clientRead`, `routing` et `outputCopy`. Chaque durée vaut `null` sans observation, ou contient `samples`, `meanNs`, `worstNs` en nanosecondes. L'attente de l'anneau mesure la publication jusqu'à la lecture d'un bloc entier correspondant ; les lectures partielles sont écartées. La remise au tampon physique ne mesure pas la latence matérielle ou acoustique. Cette collecte n'ajuste ni tampon ni phase.

Chaque client de `virtualDrivers[].clients` dans `/api/v1/state` et `/api/v1/drivers` expose aussi `processCpuPercent` et `processCpuWindowMs`. Le pourcentage est le temps CPU du processus Windows divisé par le temps écoulé et le nombre de processeurs logiques actifs ; il vaut `null` avant le deuxième relevé ou si le processus ne peut pas être interrogé. La fenêtre vaut alors également `null`. La mesure est effectuée lors des requêtes API, hors du callback audio, et ne détaille pas les VST hébergés par l'application.
`engine.start` réapplique la dernière configuration confirmée; la commande est
idempotente et laisse le moteur arrêté si aucune route n’est configurée.
`engine.stop` arrête le flux audio, ferme le pilote matériel et conserve la
configuration afin qu’un prochain `engine.start` puisse la restaurer. Cette
commande est refusée avec `ENGINE_CLIENTS_CONNECTED` tant qu’un client ASIO
TimoxVasio est connecté. Les deux commandes ne ferment pas le processus hôte ni
le serveur HTTP/WebSocket. Un programme externe peut donc contrôler le moteur
tant que cet hôte API a déjà été lancé par Timox VASIO Control ou un
superviseur; l’API ne peut pas démarrer un processus hôte qui n’existe pas.

La commande `{ "id": "reset-1", "command": "engine.reset" }` rouvre le pilote physique avec la dernière configuration enregistrée, même si le moteur tourne déjà. Elle conserve les connexions et interrompt brièvement le son ; elle n'applique pas les modifications en attente dans l'interface. Une seule tentative est exécutée : un refus ou un échec est retourné, sans nouvelle tentative automatique.

La commande explicite `{ "id": "diagnose-1", "command": "driver.diagnose" }` diagnostique le pilote ASIO physique configuré. Le payload facultatif `driverId` désigne autrement l’identifiant exact d’un pilote ASIO retourné par `GET /api/v1/drivers`. Elle contrôle l'inscription du pilote, la DLL, les processus qui l'ont chargée et, si le pilote n'est pas déjà ouvert par le moteur, son activation et son initialisation. La réponse `result.steps` est une liste d'étapes `{ "step": "…", "ok": true, "detail": "…" }`. Un succès de la commande ne signifie pas que toutes les étapes sont réussies : lire leur champ `ok`. Si aucun pilote ASIO n'est sélectionné ou si l’identifiant sélectionné est une sortie WASAPI, le diagnostic rapporte l'impossibilité, sans sélectionner un autre pilote.

Un succès est acquitté avec le même identifiant :

```json
{ "id": "request-42", "success": true, "result": { "accepted": true } }
```

Un refus ou un échec renvoie une erreur structurée :

```json
{
  "id": "request-42",
  "success": false,
  "error": {
    "code": "UNSUPPORTED_SAMPLE_RATE",
    "message": "Le pilote matériel ne prend pas en charge 88200 Hz",
    "operation": "open",
    "driverId": "physical-driver-stable-id",
    "asioError": -998
  }
}
```

Les codes d’erreur sont stables et leur texte peut être localisé :

| Code | Signification |
|---|---|
| `INVALID_CONFIGURATION` | Champs manquants ou configuration mal formée |
| `ENDPOINT_UNAVAILABLE` | Une extrémité n’existe pas dans l’inventaire courant, ou un port virtuel n’est pas ouvert par son processus (raison dans le message) |
| `DUPLICATE_CONNECTION` | Deux connexions ont la même source et la même destination |
| `INVALID_ROUTE_DIRECTION` | Le lien n’est pas l’un des trois types autorisés |
| `UNSUPPORTED_SAMPLE_RATE` | Le taux n’est pas accepté par le pilote ASIO physique choisi |
| `UNSUPPORTED_BUFFER_SIZE` | Le pilote refuse le nombre de frames demandé |
| `PHYSICAL_DRIVER_OPEN_FAILED` | Le pilote matériel ne peut pas être ouvert ou démarré |
| `AUDIO_ENGINE_UNAVAILABLE` | Le moteur ou le transport d’un client VASIO est indisponible |
| `INTERNAL_ERROR` | Erreur non classée pendant l’application de configuration |

## Interruption de configuration

Pendant la lecture, une modification des câbles à pilote, horloge, fréquence et taille de tampon inchangés conserve le flux actif. Le moteur prépare le graphe puis le publie au callback audio. Retirer le dernier câble laisse le flux en état `running`. Une erreur de préparation conserve le graphe en cours.

Le maître ASIO réserve toutes les entrées et sorties annoncées au démarrage. Elles restent disponibles pour le câblage à chaud. Les sorties sans route restent silencieuses. Cette réservation peut augmenter la charge sur les grandes interfaces.

Changer de périphérique ou de format peut interrompre le flux pendant `reconfiguring`. L’état `idle` indique que le pilote est configuré sans flux actif. Après `engine.stop`, l’état `stopped` peut contenir des routes mémorisées pour `engine.start`. Le serveur HTTP/WebSocket reste disponible dans les deux cas pendant la durée de vie du processus moteur; à la fermeture de la fenêtre Electron, le processus moteur reste disponible pour les clients API qui en dépendent.

## Événements

Chaque événement a la forme `{ "event": "<nom>", "payload": { ... } }` et n’a pas de champ `id`.

Les événements sont poussés quand l’état change, jamais renvoyés à l’identique. Une réponse porte l’`id` de sa commande et peut être précédée d’événements. Le paramètre `?events=a,b` limite l’abonnement à ces événements ; `?events=` sans nom n’en reçoit aucun (les réponses restent envoyées) ; sans paramètre, tous les événements sont envoyés. Les mesures (`audio.meter`, `clients.activity`, `audio.performance`, `audio.correlation`) ne sont diffusées que pendant un abonnement.

| Événement | Payload |
|---|---|
| `engine.status` | État complet `state`, `physicalDriverId`, `sampleRate`, `bufferFrames`, `lastError` |
| `devices.changed` | Inventaires `physicalDrivers` et `virtualDrivers` conformes à `/api/v1/drivers`, envoyés quand leur structure change (client, canaux, pilote ASIO installé ou retiré) |
| `clients.activity` | Mesure à chaque demi-seconde d’audio traitée : `clients[]` avec `pid`, `processCpuPercent`, `processCpuWindowMs`, `activity` |
| `audio.performance` | Mesure : `bufferHealth` et `performanceMeasurements`, comme dans l’état, envoyés quand une fenêtre change |
| `pwar.client.status` | État du client PWAR |
| `connection.recovery.changed` | `connectionRecoveryRevision` après une mise à jour enregistrée de `/api/v1/connection-recovery` ; relire par GET |
| `virtualSoundCard.changed` | État complet de la carte son virtuelle, comme `GET /api/v1/virtual-sound-card`, à chaque changement |
| `diagnostics.entry` | Une ligne ajoutée au journal du moteur, comme une entrée de `GET /api/v1/diagnostics` |
| `routes.changed` | Liste complète et confirmée `routes` |
| `routes.contested` | Une paire de points vient d'être créée puis détruite au moins 3 fois en 10 s par au moins deux origines (entrée de `contestedConnections`) avec `state: "started"`, puis une fois avec `state: "ended"` quand la fenêtre passe ; rien n'est bloqué |
| `audio.meter` | `endpointId`, `peakDbfs`, `shortTermLufs` (null pendant la mesure initiale de 3 s), `lufsWindowSeconds`, compteurs cumulatifs `underruns` et `overruns` |
| `engine.error` | Erreur structurée avec `code`, `message` et, si disponible, opération, pilote et code ASIO |
| `audio.stereoPairs.changed` | `{ "stereoPairs": [...] }`, liste complète des paires L/R ouvertes et routées |
| `client.routing.changed` | `clientRoutingsRevision`, liste complète `clientRoutings` et erreurs courantes `clientRoutingErrors`, une fois par changement du registre |
| `audio.testSignal.changed` | État du signal généré, actif ou arrêté |
| `audio.recording.changed` | Endpoint, chemin WAV, fréquence et compteur d’overruns de l’enregistrement |
| `audio.correlation` | `stereoPairId`, identifiants L/R, coefficient borné à `[-1, 1]` ou `null`, et `state` (`measuring`, `no_signal` ou `stopped`) |

Les événements de mesure sont émis pour les extrémités présentes dans une route, à chaque demi-seconde d’audio traitée. Le callback signale la mesure : sans audio ou sans abonné, rien ne se réveille. Cette cadence de publication API est indépendante de l'affichage et de la fenêtre LUFS. `peakDbfs` décrit la crête du bloc audio le plus récent. `shortTermLufs` est la mesure de loudness court terme BS.1770, filtrée K et calculée sur une fenêtre glissante de 3 secondes; une fois la fenêtre remplie, sa valeur est actualisée au fil du signal. Elle vaut `null` pendant le remplissage initial. `lufsWindowSeconds` indique la durée de cette fenêtre. Les compteurs des endpoints virtuels sont cumulatifs par sens pendant la vie du client, y compris lors du remplacement d'une génération du transport audio; ils sont remis à zéro à la création d'un nouveau contrôle client. Ceux des endpoints physiques valent zéro. Ces événements ne servent pas de transport audio. Le callback temps réel copie seulement les blocs, et uniquement tant qu’un client est abonné à `audio.meter`. Le serveur calcule et publie les mesures sur son propre fil. Un changement de route conserve la fenêtre LUFS des extrémités restées reliées.

La corrélation compare les échantillons synchrones des deux sorties du client
sur des fenêtres de 100 ms. Le calcul est un coefficient de corrélation
normalisé à décalage nul, centré sur la moyenne. Il est publié à 10 Hz. Si le
signal RMS de l’un ou l’autre canal est inférieur à −90 dBFS, `correlation` est
`null` et `state` vaut `no_signal`; zéro signifie alors une faible corrélation,
pas un silence. Le coefficient décrit une cohérence large bande et n’est pas
un angle de phase en degrés. Les échantillons restent dans le callback natif :
aucun PCM n’est transmis à l’API.

Le signal de test est une source mono fixe `test-signal:source` du graphe.
Crée une route ordinaire vers toute entrée compatible, puis envoie
`{"id":"start","command":"audio.testSignal.start"}` pour démarrer le
sinus 1 kHz à −30 dBFS. Le gain, le mute et les validations de route habituels
s'appliquent. `audio.testSignal.stop` l'arrête. Aucun rapport SCMixer n'est
nécessaire. L'état `active`, `frequencyHz` et `levelDbfs` est exposé dans
`GET /api/v1/state` et dans l'événement `audio.testSignal.changed`.

`audio.recording.start` copie deux endpoints moteur actifs vers un WAV stéréo IEEE
float 32 bits (`wav-f32le-stereo`). Le payload contient `leftEndpointId`,
`rightEndpointId` et `filePath`.
le chemin doit être absolu, son dossier doit exister et un fichier déjà présent
ne sera jamais remplacé. `audio.recording.stop` vide le tampon puis finalise
l'en-tête WAV avec le nombre de trames par canal dans le bloc `fact`. Les fichiers
RIFF WAV sont limités à 4 Gio. Le tap utilise une file bornée de cinq secondes et n'attend pas
le disque dans le callback; `recording.overrunCount` indique les blocs tronqués
si le lecteur de fichier ne suit pas le flux. L'état figure dans
le champ `recording` de `GET /api/v1/state` et dans `audio.recording.changed`.

### Mesurer un câble dans Analysis → Signal quality

Choisissez un câble actif non muet. Pour une paire stéréo, mesurez chaque canal séparément. **Current audio** observe dix secondes de lecture sans changer le routage. La destination peut contenir le mixage de plusieurs sources. Les incidents du client ASIO concernent toutes ses sorties. Un tiret signifie que le compteur est indisponible.

**Test signal** remplace temporairement la contribution du câble choisi après confirmation. Baissez les écoutes et vérifiez que le retour ne repart jamais vers la sortie. Cette mesure exige une destination avec une seule source non muette et un gain de route inférieur ou égal à 0 dB. Le signal de référence comprend un marqueur, un sinus de 1 kHz à −30 dBFS et du silence. Le moteur cesse de l’envoyer après dix secondes de trames, même si le panneau ne répond plus. **Stop test** ou quitter l’onglet demande l’arrêt dès le prochain bloc. Les connexions enregistrées restent inchangées.

La mesure interne s’arrête au mixage de destination, avant la consommation par le pilote ou l’application. Un délai de zéro signifie que les deux points sont dans le même bloc. Pour un aller-retour physique, reliez la sortie à une entrée ligne déjà ouverte et routée vers une destination sûre, puis choisissez cette entrée dans **Measure at**. La mesure inclut alors les convertisseurs. Le câble peut produire du larsen si le retour est renvoyé vers cette sortie.

Le WebSocket accepte la commande `audio.quality`. Utilisez un identifiant de session unique par test. Remplacez les identifiants d’exemple par ceux de `state.routes`. Pour observer le mixage interne, laissez `input` vide.

```json
{"id":"q1","command":"audio.quality","payload":{"action":"start","session":"test-1","source":"virtual:TimoxVasio:123:output:1","destination":"physical:device:output:1","input":"","inject":false}}
```

Envoyez `{"id":"q2","command":"audio.quality","payload":{"action":"read","session":"test-1"}}` avec un nouvel identifiant de requête à chaque lecture. La réponse contient `accepted` pendant la capture puis `quality` une seule fois. L’action `stop` annule la session. Une reconfiguration peut interrompre la mesure. Aucun enregistrement WAV ni flux permanent de télémétrie n’est créé.

Le rapport contient la fréquence et le nombre de trames, les crêtes des deux points sur 250 intervalles de 40 ms en dBFS (plancher −180), les échantillons de destination à pleine échelle et, si disponibles, les incidents de sortie du client source. En mode référence, le moteur recherche le marqueur jusqu’à 250 ms pour un retour physique. Il mesure le gain à 1 kHz et la distorsion harmonique H2 à H5 sur une seconde, puis le bruit RMS non pondéré sur la dernière seconde. Une mesure invalide est signalée dans `issue`. **Export report** sauvegarde les mesures en JSON sans les échantillons audio.

### Publication du routage interne d’un client

Un client capable de décrire son mixeur publie son état complet sur le WebSocket
avec `client.routing.publish`. Pour SCMixer, `clientId` vaut `scmixer`; le PID et
le nom désignent l’instance scsynth dont les canaux sont décrits. Le moteur
accepte la publication seulement si ce processus est actuellement connecté à
TimoxVasio. `processStart` est facultatif : présent, la paire `processId` +
`processStart` doit correspondre au client attaché ; absent, le moteur prend le
client attaché sous ce PID. `processName` n’est qu’un texte affiché, jamais
vérifié. Les numéros de canaux commencent à 1 et les gains sont linéaires
(entre 0 et 16). `revision` augmente à chaque instantané complet.

```json
{
  "command": "client.routing.publish",
  "payload": {
    "clientId": "scmixer",
    "processId": 11144,
    "processName": "scsynth.exe",
    "revision": 1,
    "sources": [
      { "id": "src-10.in1", "name": "renoise910 · Master", "inputChannels": [9, 10], "gain": 1, "mute": false },
      { "id": "src-10.in3", "name": "renoise910 · Entrées 13–14", "inputChannels": [13, 14], "gain": 1, "mute": false },
      { "id": "src-11.in1", "name": "mixxx · Batterie", "inputChannels": [9, 10], "gain": 1, "mute": false }
    ],
    "outputs": [
      { "id": "master", "name": "Master", "outputChannels": [1, 2], "gain": 1 },
      { "id": "cue", "name": "Cue", "outputChannels": [3, 4], "gain": 1 }
    ],
    "routes": []
  }
}
```

L’API accepte jusqu’à 256 sources, 64 sorties et 4096 routes. [SCMixer](integrations/scmixer/README.md) publie une entrée de `sources` par paire et par source et accepte 64 paires d’entrée par session.
L’`id` reprend l’identifiant interne stable de la paire et le `name` reprend
son `displayName`. Un renommage ou un changement de canaux conserve l’`id`
et déclenche un nouvel instantané avec une `revision` supérieure. L’ordre
des canaux est celui publié. Chaque entrée a un identifiant unique. Deux
paires peuvent partager les mêmes canaux avec des identifiants distincts.
Le graphe TimoxVasio affiche leurs deux noms sur les ports ASIO partagés,
et les connexions continuent de cibler les canaux scsynth.

SCMixer publie Master et Cue dans `outputs` et laisse `routes` vide. La
commande générique permet aussi de décrire des routes internes avec les
identifiants des deux listes. SCMixer vérifie l’activation sur l’union des
canaux de toutes les paires et dimensionne les entrées jusqu’au canal le
plus élevé. Le refus de la 65e paire relève de SCMixer.

Le client garde sa connexion WebSocket ouverte et republie un instantané
complet à chaque changement. `GET /api/v1/state` expose les publications
dans `clientRoutings`, et `client.routing.changed` les diffuse aux abonnés.
La fermeture de la connexion retire son instantané.

Un client peut aussi déclarer des câbles dans `cables[]`
(`sourceEndpointId`, `destinationEndpointId`, `gainDb`, `mute`). Chacun devient
une connexion ordinaire, sans propriétaire, dans une seule nouvelle révision de
configuration. Un câble déjà présent est ignoré ; republier sans un câble ne le
détruit pas (la destruction passe par `configuration.apply` ou par la règle des
processus terminés). Si une extrémité n’est pas disponible maintenant, toute la
publication est refusée avec `ENDPOINT_UNAVAILABLE` : aucun câble n’est ajouté et
le routage publié n’est pas appliqué.

![Graphe de routage avec les noms des paires SCMixer sur les entrées de scsynth.exe](images/routing-scmixer-pairs.png)

Les noms publiés apparaissent sur les entrées de `scsynth.exe`. Sur cette capture, les quatre paires de Mixxx occupent les entrées 1 à 8 et la paire de Renoise occupe les entrées 9 et 10.

[Consigne SCMixer sur la publication des paires](https://github.com/timox/SCMixer/blob/b8114b4/assets/design-system/consignes-agents/sources-paires-agent.md#L69-L98)

Le contrôle SSL 12 accepte aussi `{ "bus": "headphoneA"|"headphoneB", "mode": "mono"|"cut"|"follow", "value": true|false }`.
Ces trois modes casque reprennent les réglages Douze (contrôles 2, 4 et 7,
écriture `0x6b/0x07`, instances 4 et 6). L'interface ne les acquitte pas :
`headphoneBusModes` indique uniquement la dernière valeur envoyée par Timox.

`{ "directRoute": { "strip": 5..8, "enabled": true|false } }` reproduit le
DIR de Douze pour les retours Playback : Playback 1–2 vers Monitor, 3–4 vers
Line 3–4, 5–6 vers Headphones A et 7–8 vers Headphones B. L'activation règle
la route à 0 dB; la désactivation la coupe. Ces réglages réutilisent les faders
et sends de matrice persistants.

## Règles de routage

Une route est canal par canal et contient `id`, `sourceEndpointId`, `destinationEndpointId`, `gainDb` entre -120 et +24 et `mute`. Seuls ces liens sont acceptés :

1. sortie TimoxVasio vers entrée TimoxVasio ;
2. sortie TimoxVasio vers sortie ASIO physique ;
3. entrée ASIO physique vers entrée TimoxVasio.

Les identifiants doivent exister et leurs directions doivent correspondre. Les taux ou formats incompatibles sont refusés ; aucune conversion implicite de fréquence n’est effectuée. TimoxVasio annonce une capacité maximale de 256 entrées et de 256 sorties. L’API publie uniquement les canaux réellement alloués par chaque client, tandis que les endpoints physiques reflètent les capacités découvertes après application du taux.

## Sécurité locale et frontière client

Le moteur ne se lie pas aux interfaces réseau externes. Il accepte les connexions WebSocket locales sans en-tête `Origin` depuis le client natif et l’origine applicative VASIO déclarée ; les autres origines sont rejetées. La GUI obtient les inventaires, routes, erreurs et diagnostics uniquement par cette API. Le format des structures de mémoire audio et leur gestion restent privés au moteur et aux DLL.

L’[accès distant](FONCTIONS.md#accès-distant) ne change pas cette règle : la page web est servie par l’application Electron (port TCP 52530), qui vérifie le code et le droit de modifier avant de transmettre une commande au moteur.

## Diagnostic et cycle de vie

`GET /api/v1/diagnostics?limit=N` retourne le niveau de journalisation (`info` ou `debug`) et les entrées les plus récentes. `limit` vaut 200 par défaut et accepte 1 à 500. Chaque entrée contient `timestamp`, `level`, `component` et `message`.

`PUT /api/v1/diagnostics` accepte exactement `{ "level": "info" }` ou `{ "level": "debug" }` et persiste ce choix. Les journaux sont écrits sous `%LOCALAPPDATA%\TimoxVasio\logs\engine.log`; quatre archives sont conservées. Les callbacks audio n’écrivent jamais dans le journal.

`engine.start` et `engine.stop` arrêtent ou redémarrent le flux audio sans fermer le processus hôte ni son API. `engine.stop` est refusée avec `ENGINE_CLIENTS_CONNECTED` tant qu’un client TimoxVasio est attaché. À la fermeture de la fenêtre Electron, le processus moteur reste disponible pour les clients API qui en dépendent.

## Source de cadence du moteur

`engine.clockSource.kind` vaut `asio`, `software`, `wasapiShared` ou `wasapiExclusive`. `engine.clockCapabilities` décrit les fréquences et tailles de bloc disponibles, ou vaut `null` sans horloge configurée. `physicalDrivers` liste les pilotes ASIO et les sorties Windows actives dont le format est lisible. Le choix de la sortie est explicite et ne crée aucune route. Pour en choisir une, envoyer son identifiant opaque dans `physicalDriverId`, le mode WASAPI dans `clockSource.kind` et `null` pour `sampleRate` et `bufferFrames`. Le moteur démarre même sans client connecté.

La commande WebSocket `wasapi.output.test` attend `payload.driverId`, l’identifiant opaque d’une sortie WASAPI disponible dans `physicalDrivers`. Elle joue deux notes à −30 dBFS en mode partagé pendant 700 ms au total, puis renvoie `result.driverId`. La réponse confirme la lecture technique. Seul l’utilisateur peut confirmer qu’il a entendu les notes. Le test ne crée ni pont ni route et ne modifie pas le volume.

`configuration.apply.payload.clockSource` est optionnel : son absence conserve la source courante dans la transaction contrôlée par `expectedConfigurationRevision`. Une ancienne configuration disque sans ce champ conserve le mode ASIO. Les champs existants restent requis. En mode logiciel, `physicalDriverId` doit valoir `null`, `sampleRate` doit être un entier entre 8000 et 384000 et `bufferFrames` entre 16 et 8192. Le moteur peut alors cadencer le graphe sans périphérique physique. Les connexions vers du matériel non sélectionné restent enregistrées mais inactives.

`engine.start`, `engine.stop` et `engine.reset` s'appliquent également à la cadence logicielle. Une panne du worker d'horloge arrête l'audio et publie un état d'erreur ; la reprise est explicite. Les événements `engine.status` exposent la même source et les mêmes capacités que l'état HTTP.

## Contrat 2.0

Les chemins `/api/v1` et le sous-protocole WebSocket `vasio.api.v1` restent inchangés. L'état annonce `apiVersion: "2.0"` et le document OpenAPI `info.version: "2.0.0"`. Par rapport à 1.1 :

- retirés : `PUT /api/v1/application-instances` et les numéros d’instance, `GET`/`PUT /api/v1/application-profiles`, `virtualDrivers[].clients[].routingInstance`, les identifiants `virtual:TimoxVasio:app:<exe>…` ;
- renommé : `virtualDrivers[].clients[].routingProcessStart` devient `processStart` ;
- modifiés : forme enregistrée `<pid>@<processStart>` des ports virtuels, contrôle des ports ouverts et erreurs `DUPLICATE_CONNECTION` / `ENDPOINT_UNAVAILABLE` dans `configuration.apply`, `processStart` facultatif dans `client.routing.publish` ;
- ajoutés : `/api/v1/profiles…`, `defaultClientChannels`, `announcedInputChannels`/`announcedOutputChannels`, `connectionPoints`, `routeHealth`, `nodeHealth`, `graphLoops`, `contestedConnections`, `pendingProfileApplications`, l’événement `routes.contested`, `cables[]` dans `client.routing.publish`, les erreurs `PROFILE_*` et `PROPOSAL_STALE`.

Le sélecteur `processName` des ponts `processLoopback` est encore présent dans cette version ; il sera remplacé par une liaison explicite à un processus (`processId` + `processCreationTime`).

## Ponts WASAPI

Les ponts WASAPI sont apparus avec le contrat 1.1. `GET /api/v1/wasapi-devices` rafraîchit l'inventaire des endpoints ; l'état courant utilise un inventaire en cache. Chaque endpoint peut aussi publier son `containerId` Windows (facultatif), qui permet de regrouper les entrées et sorties du même périphérique matériel.

Les moteurs qui prennent en charge la copie audio par processus exposent `capabilities.wasapiProcessLoopback: true` dans `/api/v1/state`. Ce champ facultatif permet aux clients de distinguer cette capacité des autres fonctions WASAPI ; son absence signifie qu'elle n'est pas annoncée par le moteur connecté.

`GET /api/v1/windows-audio-applications` actualise explicitement les sessions audio Windows actives associées à un seul processus. La réponse contient le PID, l'heure de création, le chemin de l'exécutable, le nom affiché et les sorties Windows utilisées, ainsi que `windowsAudioApplicationInventoryError`. Si ce champ n'est pas `null`, l'énumération a échoué : un tableau vide ne signifie alors pas qu'aucune session n'existe. Cela atteste une lecture par le mixeur audio partagé de Windows, pas l'API appelée par l'application. Les clients ASIO Timox restent visibles séparément dans l'inventaire des pilotes virtuels ; un processus peut apparaître dans les deux.

Le paramètre facultatif `?scope=groups` inclut les sessions inactives et les créateurs de sessions multiprocessus. Le champ `active` indique si au moins une session est active, et `sharedSession` signale un PID de créateur qui ne permet pas d’attribuer tous les flux à un processus unique. Ce mode sert à choisir un groupe par nom. Pour rediriger une sortie, utiliser la requête sans paramètre. Les noms des exécutables ouverts sans session audio sont énumérés localement par l’interface Windows et ne sont pas exposés par cette API.

Pour écouter uniquement la copie, appelez `PUT /api/v1/windows-audio-applications/original-output` avec le `processId` et la chaîne `creationTime` de cet inventaire. Dans `silentEndpointId`, fournissez l’identifiant d’une sortie virtuelle active de `GET /api/v1/wasapi-devices` dont le signal ne repart pas vers les enceintes. Envoyez ensuite les mêmes champs avec `silentEndpointId` à `null` pour restaurer les préférences précédentes. La redirection reste active jusqu’à cette demande explicite, même après un redémarrage du moteur. Utilisez alors l’identité d’une instance en cours du même exécutable. Windows peut appliquer ce choix à plusieurs instances. La réponse indique les sorties effectivement observées sur ce PID dans `observedRenderEndpointIds`. Si l’ancienne sortie y figure encore, l’application peut devoir rouvrir son flux ou changer sa sortie dans ses propres réglages.

Dans le graphe, un client ASIO Timox est une adhésion directe : l'application a ouvert `TimoxVasio.dll` et lui remet ses buffers. Un pont `processLoopback` est une copie audio créée par Timox : il ajoute l'audio partagé du processus comme source distincte. Cette copie ne raccorde pas l'application au pilote, ne redirige pas sa lecture et ne prouve pas quel pilote audio elle a choisi. Les deux sources restent distinctes même si elles correspondent au même processus.

Chaque client ASIO expose aussi `activity` : état du pilote, nombre de callbacks reçus depuis le dernier démarrage, échanges de blocs complets, frames échangées et âge du dernier callback. `available` indique si le statut partagé du pilote a pu être lu ; `stable` précise si les compteurs forment un instantané cohérent. Ces compteurs prouvent qu'un callback ou un échange de bloc a eu lieu, pas qu'il contenait un signal audible. Dans `bufferHealth`, `callbackCount: 0` avec un état `insufficient` signifie qu'aucun callback du pilote ASIO physique maître n'est arrivé pendant cette fenêtre : les clients ASIO ne peuvent alors pas recevoir de blocs cadencés, même si l'état général du moteur est `running`.

`configuration.apply.payload.wasapiBridges` contient la configuration souhaitée : `id`, `kind` (`capture`, `render`, `endpointLoopback`, `processLoopback`), exactement un sélecteur `endpointId` ou `defaultRole` (`console`, `multimedia`, `communications`) pour les périphériques, et les options `enabled` et `bufferDuration100ns`. `processLoopback` accepte `processName` (nom de l’exécutable, nouveau sélecteur persistant) ou l’ancien triplet `processId`, `processCreationTime` et `processImagePath`. Les anciennes configurations PID restent lisibles. Le pont par nom reste sauvegardé sans instance active et regroupe sous un ID de graphe unique les racines de processus correspondantes ; Timox somme leurs flux dans la source commune et réévalue le groupe lors des démarrages et arrêts. `wasapiBridges[].matchedProcessIds` indique les PID capturés. Le pont crée dans le graphe une source indépendante à partir d’une copie du flux audio partagé des processus cibles **et de leurs processus enfants** ; la lecture d’origine continue séparément. Raccorder la copie à la même sortie que l’original peut produire un doublon. Les flux ASIO et WASAPI exclusifs ne sont pas capturés. Omettre le tableau conserve les ponts existants ; `[]` les supprime. Les routes associées doivent être retirées explicitement lors d'une suppression.



`configuration.apply.payload.defaultClientChannels` (`{ "inputs": 1..256, "outputs": 1..256 }`, 8/8 par défaut) fixe le nombre de canaux annoncé à tout client ASIO sans réglage propre. Il est enregistré dans la configuration du moteur et exposé par `GET /api/v1/state` sous `defaultClientChannels`. Omis, il est conservé ; une valeur hors bornes est refusée (`INVALID_CONFIGURATION`). Un client déjà ouvert reçoit une demande de reset de son hôte lorsque son nombre de canaux change.

L'état distingue `configuredWasapiBridges` de `wasapiBridges` : ce dernier expose le format effectif, la génération, la reprise et les compteurs `health` (pertes, silence, dérive et erreurs). Les ports du graphe utilisent `wasapi:<id>:input:<canal>` ou `wasapi:<id>:output:<canal>`, avec des canaux à partir de 1. La configuration d'un pont précède la découverte de ses ports.

`health.controlBacklogUpdates` compte les observations de régulation forcées après 100 ms de traitement inachevé des données en attente. Cumulatif pour la génération courante, ce diagnostic signale une mesure sur une portion du traitement ; il ne compte pas les pertes audio. Son absence sur un ancien moteur API 1.1 signifie « non disponible », pas zéro. `correctionPpm` inclut la réaction au remplissage et ne mesure pas directement la dérive de l'horloge matérielle.

Cette étape prend en charge le mode partagé, le loopback d'endpoint et le loopback par processus du son partagé. Elle ne fournit pas de pilote Windows virtuel natif et ne capture pas les flux exclusifs ou ASIO. Voir le [guide ASIO/WASAPI](ASIO_WASAPI_GUIDE.md) et le schéma JSON pour les champs et limites exacts.

## Rattachement d’un insert à une piste

Un client peut publier un titre `displayName` et un objet `attachment` dans `client.routing.publish`. Pour un insert, il envoie seulement ce qu’il est seul à savoir : `kind: "pluginInsert"`, la piste (`label`) et `transport: "sharedMemory"`. Le client qui publie doit être un client attaché.

Le moteur en déduit, une seule fois à la publication, le processus qui charge le plug-in (`pluginProcess`, le parent du client) et l’application hôte (`hostApplication`, le parent de ce processus). Chaque parent doit avoir été créé avant son enfant, sinon son PID a été réutilisé. Un client qui n’est pas lancé directement par le processus du plug-in peut le nommer : `pluginProcess: {processId, processStart}`, avec sa date de création en ticks FILETIME comme `virtualDrivers[].clients[].processStart`. Ce processus doit être un ancêtre du client. Le moteur refuse un client sans parent en vie, un processus nommé absent, réutilisé ou qui n’est pas un ancêtre, et un hôte absent (`ATTACHMENT_PROCESS_NOT_RUNNING`). Il ajoute `processName` aux deux processus.

Le moteur garde ouverts le client, le processus du plug-in et l’hôte, et Windows le prévient de leur fin. Dès que l’un d’eux se termine, le rapport est retiré, `clientRoutingsRevision` augmente et `client.routing.changed` est diffusé. Rien n’est revérifié à la lecture. Si Windows refuse d’attendre la fin de l’un d’eux, par exemple un hôte lancé en administrateur, le rattachement est accepté avec `verified: false`. `pluginFormat` (`vst3`, `au`, `clap`) et `latency` sont des informations d’affichage facultatives.

Une source peut déclarer `hostSide: "replacesTrackInput"`, une sortie `hostSide: "replacesTrackOutput"`. Dans les deux cas, `active: false` signifie que ce côté utilise la piste du DAW. Le patchbay dessine un client rattaché comme un cercle posé sur le bandeau de son hôte ; le bandeau n’est pas une route. Les câbles audio et le format du flux restent indépendants de ces métadonnées.

### Préparer la capacité ASIO avant le lancement de scsynth

Avant que le pilote interroge le moteur, SCMixer envoie sur le WebSocket une demande pour le prochain scsynth lancé par son processus sclang vivant.

```json
{"id":"prepare-1","command":"client.routing.prepare","payload":{"sclangPid":42,"inputs":16,"outputs":8}}
```

La réponse de succès contient `result.accepted`, `result.inputs` et `result.outputs`. Chaque nombre de canaux doit être entier entre 1 et 256. Une demande invalide produit `INVALID_CLIENT_ROUTING`. L’association utilise le PID et la date de création du lanceur. Elle est consommée au premier attachement de son scsynth, direct ou via cmd.exe. Une demande ultérieure pour le même lanceur remplace la précédente avant consommation. Aucun profil ni réglage global ne change.

Après ouverture, `client.routing.publish` déclare les paires et sorties sans attendre de réponse. Une vérification d’état éventuelle est une opération distincte. L’acquittement de la préparation ne confirme pas le démarrage audio.

### Publication complète des entrées ASIO

Si la réponse de `client.routing.prepare` contient `manageInputs: true`, le client peut envoyer `manageInputs: true` dans `client.routing.publish`, avec le PID et `processStart`, sans `attachment` ni `cables`. La liste des sources remplace la précédente. Une liste vide retire toutes les entrées publiées. Pour une instance préparée, le graphe suit les affectations sans réduire la réserve ASIO. Une entrée déjà câblée reste accessible pour retirer le câble.

Hors réserve, une publication qui demande la gestion ajuste le nombre annoncé au dernier numéro demandé (minimum technique de 1). Les sorties restent inchangées. Le pilote en activité peut demander une réinitialisation ASIO. Seule l’application peut rouvrir les buffers. Les publications classiques sans cette option restent descriptives.

Envoyer une seule fois `client.routing.publish` sans `id`. Le serveur ne répond pas à cet envoi. Si le client souhaite vérifier l’état, il demande explicitement un instantané `GET /api/v1/state` ; ce n’est pas une étape de publication. Un instantané antérieur ne déclenche ni nouvelle lecture ni nouvelle publication. Les événements décrivent les changements d’état, sans acquittement ni relecture automatique. Le journal signale les publications rejetées. Une enveloppe contenant un `id` est invalide et refusée sans appliquer la publication.

Dans l’instantané demandé, `clientRoutingErrors` conserve le dernier refus identifiable de chaque connexion jusqu’à sa prochaine publication réussie ou sa fermeture. Comparer les quatre champs `clientId`, `processId`, `processStart` et `revision` avant de présenter l’erreur.

### Configuration et activité ASIO

Dans `GET /api/v1/state`, identifier la publication dans `clientRoutings` par `clientId`, `processId`, `processStart` et `revision`. Retrouver la même instance par `pid` et `processStart` dans `virtualDrivers[].clients[]`.

- `routingConfiguration = unpublished` indique l’absence de déclaration pour cette instance.
- `published` indique une déclaration acceptée dont au moins un canal dépasse la capacité annoncée.
- `configured` confirme que la capacité couvre toutes les entrées et sorties déclarées par les éditeurs de ce processus. Cette configuration reste valable quand le moteur audio est arrêté.
- `buffersReady` indique que l’hôte a ouvert tous les buffers déclarés. `missingInputs` et `missingOutputs` détaillent les écarts.

Pour confirmer l’activité, vérifier aussi que le moteur et `activity.state` valent `running` et que `activity.callbackCount` progresse sur la même instance. Utiliser les événements `clients.activity` pour comparer les compteurs. Un compteur immobile ne remet pas en cause la configuration. Sans processus attaché, la session reste locale et la publication attend le démarrage.
