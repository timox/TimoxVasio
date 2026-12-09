# Utiliser TimoxVasio

**Français** | [English](FONCTIONS.en.md)

Cette page décrit l'interface de [TimoxVasio 1.3.3](https://github.com/timox/TimoxVasio/releases/tag/v1.3.3) et les changements de `main` qui ne sont pas encore publiés (voir le [changelog](../CHANGELOG.md)). L'interface est en anglais. Le rail d'icônes à gauche donne accès aux vues :

| Vue | Usage principal |
| --- | --- |
| **Audio setup** | Choisir le pilote ASIO physique ou l'horloge logicielle, la fréquence et la taille de bloc ; gérer les profils de canaux des applications. |
| **Routing** | Patchbay : blocs ASIO, applications, relais de plug-ins, ponts WASAPI, générateur de signal ; connexions, matrice de canaux et apparence. |
| **MIDI** | Patchbay MIDI. Affichée seulement si le moteur annonce `midiPatchbay` ; le build distribué n'inclut pas MIDI. |
| **SSL 12** | Contrôle direct de la SSL 12. Affichée seulement si le module optionnel est installé. |
| **Recording** | Enregistrer deux canaux routés en WAV stéréo float32. |
| **Analysis** | Historique des mesures de Performance, incidents du transport et corrélation stéréo ; export CSV. |
| **Performance** | Vérifier que le callback du pilote physique tient dans le temps d'un bloc et mesurer chaque étape du trajet audio. |
| **API and Swagger** | Lire le contrat embarqué et envoyer des requêtes HTTP ou des commandes WebSocket depuis la console intégrée. |
| **Logs** | Événements du moteur, niveau de diagnostic et journal du routage. |
| **À propos** | Versions et empreintes des composants installés. |

## Trois composants et deux chemins distincts

```mermaid
flowchart LR
    A[Applications audio ASIO] <-->|buffers ASIO| D[TimoxVasio.dll]
    D <-->|transport audio partagé| E[TimoxVirtualAsioEngine.exe]
    E <-->|callbacks ASIO et horloge| P[Pilote ASIO physique]
    U[Interface TimoxVasio] <-->|HTTP et WebSocket locaux| API[API du moteur]
    API <--> E
```

Les échantillons suivent le chemin du haut. L’interface, Swagger et la console utilisent l’API locale pour lire l’état et envoyer des commandes; ils ne transportent pas les échantillons. Le moteur doit fonctionner avant qu’une application ASIO puisse ouvrir ses buffers TimoxVasio. Le guide [Installation](INSTALL.md) décrit l’ordre de lancement.

## Canaux ouverts, routes et vumètres

**Routing** s'ouvre sur le patchbay. Le graphe affiche un bloc par interface ASIO physique (sorties au-dessus des entrées), un bloc par application connectée et les profils enregistrés d'applications absentes. La barre d'outils au-dessus du graphe regroupe la recherche de sources et de destinations, le zoom, **Recenter graph**, **Auto-arrange**, **Expand all** / **Collapse all** et la légende. Une minicarte aide à se repérer. La poignée ✥ déplace un bloc ; **Rename block…** lui donne un nom local sans changer son nom ASIO.

Les actions partent du menu contextuel :

- **fond du graphe** : **Add a connection…**, **Add signal generator**, **Add Windows audio bridge…**, **Manage PWAR client…**, **Native Windows audio status…**, **Edit appearance of several connections…** ;
- **bloc d'application** : **Configure process…** (profil d'entrées/sorties, 2/2 proposé au départ), **Process and channel detail**, apparence des connexions du processus, **Remove this block…** pour un bloc « Process not open » ou « Saved profile » ;
- **câble** : **Modify connection…**, **Channel matrix…**, **Appearance…**, **Remove connection**.

Les formulaires s'ouvrent dans des boîtes de dialogue. Sélectionner un câble seul n'ouvre aucun panneau.

**Les changements de routage s'appliquent immédiatement** (version de `main`, après la 1.3.3) : créer, modifier, reconnecter ou supprimer une connexion, ajouter un pont WASAPI ou transférer les connexions d'un processus envoie la modification au moteur sans étape de validation. La barre d'outils indique l'état (en cours, appliqué, échec) ; après chaque commande, l'interface vérifie dans l'état du moteur que les liens touchés sont bien présents et signale un échec sinon. La vue **Logs** garde le **Routing journal**, y compris les commandes qui ne changent rien. Les réglages de périphérique et d'horloge restent dans **Audio setup**. Dans la 1.3.3 publiée, les changements restent en brouillon jusqu'à **Apply configuration**.

Un profil s'applique à l'exécutable au prochain démarrage ASIO ; 256 est une limite interne, pas un nombre de ports affichés. Seuls les canaux ouverts par l'application avec `createBuffers` deviennent des extrémités actives, et un canal ouvert n'est pas connecté automatiquement. Une connexion ne devient active que lorsque ses deux canaux sont ouverts.

Les blocs distinguent matériel physique, processus actif et profil sauvegardé. Un câble continu est actif, un câble en tirets attend un canal disponible ou une application en cours, un câble pointillé est muet ; ▲ indique un gain positif. Le tracé **Circuit** contourne les blocs. Les libellés et couleurs personnalisés sont locaux à l'interface et ne modifient pas le traitement audio.

### Relais de plug-ins

Un plug-in inséré dans une application hôte (par exemple les effets [SC-VST](https://github.com/timox/SC-VST)) apparaît comme une carte **RELAI** dans une zone translucide sous le bloc de l'hôte, qui garde ses propres ports. L'entrée et la sortie du relais sont routées par TimoxVasio ou restent sur la piste de l'hôte, indépendamment (points gris en pointillés, non connectables). Plusieurs relais de même nom sont distingués par leur processus. Le client publie ce rattachement par l'API (`attachment`, voir la [référence API](API.md)).

### Ponts WASAPI, générateur et enregistrement

**Add Windows audio bridge…** relie une entrée ou une sortie audio Windows, ou le son d'un processus, au graphe. Le [guide ASIO/WASAPI](ASIO_WASAPI_GUIDE.md) décrit les chemins. **Add signal generator** crée un bloc de test (sinus fixe) : connectez-le à une sortie puis démarrez le signal depuis le bloc ; une flèche suit chaque câble de test actif. **Recording** enregistre deux canaux routés actifs, choisis pour la gauche et la droite, dans un fichier WAV stéréo float32 à la fréquence du moteur. Un fichier existant n'est jamais écrasé ; les blocs perdus sont signalés.

### Modules optionnels

Le Setup propose [SSL 12 Direct Control et PWAR](MODULES.md). **Manage PWAR client…** ouvre une seule boîte de dialogue avec l'adresse IPv4 et le port locaux, l'adresse et le port distants (UDP, 8321 par défaut), l'état, les compteurs et le journal PWAR. Le bloc du client supervisé affiche son état et ses points de terminaison UDP. Ces réglages et ce journal sont dans `main`, pas encore dans la 1.3.3.

```mermaid
flowchart LR
    O[Canal ouvert par l’application] --> R{Route active ?}
    R -- Non --> N[Canal visible sans vumètre]
    R -- Oui --> M[Vumètre dans Canaux]
    M --> S[Mesure audio.meter via WebSocket]
```

L’événement `audio.meter` associe un niveau de crête en dBFS à un `endpointId` et fournit les compteurs cumulés `underruns` et `overruns` du transport client :

```json
{
  "event": "audio.meter",
  "payload": {
    "endpointId": "virtual:TimoxVasio:1234:output:1",
    "peakDbfs": -9.0,
    "underruns": 0,
    "overruns": 0
  }
}
```

L’API publie les mesures environ deux fois par seconde. Elle représente le silence par `-120` dBFS. La barre de l’interface couvre `-60` à `0` dBFS, tandis que le nombre affiché conserve la valeur reçue. Les compteurs concernent les anneaux du transport virtuel; ils ne mesurent pas à eux seuls les échéances manquées du callback physique.

## Corrélation stéréo L/R

La vue **Analysis** propose les paires de sorties adjacentes d’une même application dont les deux canaux sont ouverts et routés. Choisissez une paire, puis lancez l’analyse. Le graphique montre l’évolution du coefficient entre `−1` et `+1` :

| Valeur | Lecture |
| --- | --- |
| Proche de `+1` | Les deux signaux évoluent ensemble. |
| Proche de `0` | Faible corrélation sur la fenêtre mesurée. |
| Proche de `−1` | Les signaux évoluent en opposition. |
| `null`, état `no_signal` | Un canal est silencieux ou trop faible pour une mesure fiable. |

Le moteur calcule une corrélation normalisée à décalage nul sur des fenêtres d’environ 100 ms. Sous `−90` dBFS RMS sur l’un des deux canaux, il publie `no_signal`. Le coefficient indique une relation entre les signaux L/R; il ne mesure pas un angle de phase en degrés et `0` ne signifie pas « silence ».

```mermaid
sequenceDiagram
    participant U as Analyse / client API
    participant A as API WebSocket
    participant E as Moteur audio
    U->>A: Lire /api/v1/state et stereoPairs
    U->>A: audio.correlation.start {stereoPairId}
    A->>E: Sélectionner les deux sorties actives
    loop Environ 10 fois par seconde
        E-->>A: Coefficient ou absence de signal
        A-->>U: audio.correlation {correlation, state}
    end
    U->>A: audio.correlation.stop
```

## Routes persistantes quand une application se reconnecte

`GET /api/v1/state` contient deux listes : `configuredRoutes` regroupe toutes les routes enregistrées; `routes` ne contient que celles qui peuvent être activées avec les canaux actuellement ouverts. Une route virtuelle enregistrée sous le nom de l’exécutable, par exemple `virtual:TimoxVasio:app:renoise.exe:output:1`, attend la reconnexion de l’application. Une fois le canal ouvert, l’API publie la route active avec le PID courant dans son `endpointId`.

```mermaid
stateDiagram-v2
    [*] --> EnAttente: Route enregistrée par nom d’exécutable
    EnAttente --> Active: Application connectée et canal ouvert
    Active --> EnAttente: Application fermée ou canal retiré
```

Un exemple d’état sans application connectée est `configuredRoutes: 8`, `routes: 0`. Le moteur conserve les huit routes; il ne lance aucun flux physique tant qu’aucune route n’est active. Pour créer une nouvelle route en attente, l’application doit disposer d’un profil dans `GET /api/v1/application-profiles`, et le numéro de canal doit rester dans les limites de ce profil. Lors d’un `configuration.apply`, envoyez **toutes** les routes à conserver : la commande remplace la liste complète et peut interrompre brièvement le flux.

## Performance : budget du callback et durées par étape

La vue **Performance** montre le schéma échantillon → tampons ASIO → bloc et répond à deux questions : le callback du pilote physique tient-il dans le temps d'un bloc, et où passe le temps entre l'application et la carte. La durée d'un bloc est `bufferFrames / sampleRate`. La zone **Routed application load** affiche aussi le CPU du processus Windows (moyenne sur tous les processeurs logiques) et, quand les mesures par étape sont activées, le pire callback de l'application en pourcentage du bloc. Un dépassement de 100 % signale une échéance audio manquée dans l'échantillon mesuré ; ces chiffres ne désignent pas un VST précis.

**Budget du callback physique.** Sur chaque fenêtre de cinq secondes, le moteur publie `bufferHealth` dans `GET /api/v1/state` : le callback le plus lent (*Slowest callback*), le temps disponible pour un bloc (*Time available*, soit `bufferFrames / sampleRate`), la marge restante ou le dépassement (*Time left* / *Over time*), le nombre de démarrages retardés (*Delayed starts*), de dépassements de traitement (*Processing overruns*) et de callbacks observés. L'état vaut `healthy`, `warning` ou `insufficient` quand la fenêtre n'a pas assez de callbacks. Un démarrage retardé est une observation d'ordonnancement, pas la preuve d'une coupure audible. Rien n'est ajusté automatiquement : augmenter la taille de buffer reste une décision de l'utilisateur.

**Durées par étape.** La case *Enable stage measurements* envoie la commande WebSocket `performance.measurements.set`. La collecte est désactivée au démarrage du moteur ; une fois activée, elle échantillonne au plus un callback sur seize et publie, pour la dernière fenêtre complète de cinq secondes, la moyenne, le maximum et le nombre d'échantillons de chaque étape :

| Étape | Ce qui est mesuré |
| --- | --- |
| *Host callback* | L'appel `bufferSwitch` de l'application ASIO, c'est-à-dire tout le travail qu'elle fait pendant cet appel. |
| *Virtual ring write* | La copie des sorties de l'application dans l'anneau partagé. |
| *Ring wait* | L'attente entre la publication d'un bloc complet et sa lecture par le moteur. |
| *Client read* | La lecture des anneaux des clients par le callback physique. |
| *Routing* | L'application des routes, gains et mutes. |
| *Physical output copy* | La copie vers le tampon du pilote physique. |

Une étape sans observation reste vide. La copie physique s'arrête à la remise au pilote : ces durées ne mesurent ni la latence du matériel ni le moment où le son est entendu, et les maxima de plusieurs étapes ne s'additionnent pas en une latence totale.

```json
{ "id": "mesures-1", "command": "performance.measurements.set", "payload": { "enabled": true } }
```

La commande est idempotente ; `false` arrête la collecte et efface la fenêtre. `GET /api/v1/state` expose `performanceMeasurements` avec `enabled`, `sampleEveryCallbacks` (16) et `window` (`null` tant qu'aucune fenêtre n'est complète). En PowerShell :

```powershell
$state = Invoke-RestMethod 'http://127.0.0.1:52525/api/v1/state'
$state.bufferHealth | Format-List state, callbackCount, delayedStartCount, processingOverrunCount
$state.performanceMeasurements.window.physical | Format-List
```

## Analyse : historique des mesures

L'onglet **Analysis** trace les mesures récoltées dans Performance : durée du callback physique rapportée au bloc, CPU du processus routé et pire callback de l'application rapporté au bloc. Il échantillonne l'état toutes les cinq secondes ; l'historique n'est pas calculé sur le fil audio. Les incidents d'anneau (*underrun* et *overrun*) sont tracés par application et par sens, sous forme de différences entre compteurs cumulés. Le premier point est une référence, pas un nouvel incident. Les compteurs sont communs aux canaux d'un même transport et ne permettent pas de localiser l'incident sur un canal individuel.

La section canaux distingue les routes **configurées**, les canaux **ouverts** par l'application et ceux **routés maintenant**. « Routé » ne prouve pas la présence de son. L'historique est conservé en mémoire pendant l'ouverture de Control (jusqu'à 1 800 instantanés de performance et 7 200 instantanés de transport) ; **Export CSV** permet une analyse après la session. La distribution du son par fréquence n'est pas disponible dans l'API actuelle : elle demanderait de copier ponctuellement un bloc du canal choisi et de calculer son spectre hors du callback audio.

## Console API intégrée et exemples de programmation

Ouvrez **API and Swagger**. Swagger décrit les routes HTTP, les commandes WebSocket et leurs schémas. La **Console API** offre des modèles de requêtes, un éditeur JSON et une zone de réponse. Les commandes `configuration.apply` et `engine.stop` demandent une confirmation dans l’interface.

Pour lire l’état sans modifier le moteur, sélectionnez **Requête HTTP** et utilisez :

```json
{ "method": "GET", "path": "/api/v1/state" }
```

La même lecture en PowerShell (`52525` est le port par défaut ; si le moteur en a choisi un autre, Control l’affiche) :

```powershell
$state = Invoke-RestMethod 'http://127.0.0.1:52525/api/v1/state'
$state.engine | Format-List
$state.configuredRoutes | Format-Table id, sourceEndpointId, destinationEndpointId
$state.stereoPairs | Format-Table id, label
```

Pour démarrer une corrélation depuis la console WebSocket, remplacez l’identifiant par un `id` réellement renvoyé dans `stereoPairs` :

```json
{
  "id": "analyse-1",
  "command": "audio.correlation.start",
  "payload": { "stereoPairId": "stereo:TimoxVasio:1234:output:1-2" }
}
```

Un programme Node.js peut écouter les mesures en utilisant le sous-protocole documenté `vasio.api.v1` et le paquet `ws` (`npm install ws`) :

```javascript
const WebSocket = require('ws');
const socket = new WebSocket('ws://127.0.0.1:52525/api/v1/ws', 'vasio.api.v1');

socket.on('message', raw => {
  const message = JSON.parse(raw.toString());
  if (message.event === 'audio.meter') {
    const { endpointId, peakDbfs } = message.payload;
    console.log(endpointId, `${peakDbfs.toFixed(1)} dBFS`);
  }
  if (message.event === 'audio.correlation') {
    const { correlation, state } = message.payload;
    console.log(state, correlation);
  }
});

socket.on('error', error => console.error(error.message));
```

Pour activer la corrélation dans ce programme, commencez par lire `GET /api/v1/state`, choisissez une paire dans `stereoPairs`, puis envoyez la commande `audio.correlation.start` ci-dessus. Une requête sur une paire absente ou non routée est refusée. La [référence API](API.md) et le [quick start](API_QUICKSTART.md) donnent le contrat complet de configuration et de diagnostics.
