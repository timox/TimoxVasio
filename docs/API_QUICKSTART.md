# TimoxVasio API — architecture et quick start

**Français** | [English](API_QUICKSTART.en.md)

Ce guide présente les composants et les premières requêtes utiles pour
intégrer un outil au moteur. Pour le contrat complet, les schémas et la liste
des erreurs, voir la [référence API](API.md), le
[contrat OpenAPI](../api/openapi-v1.json) et les
[schémas JSON](../api/schemas/api-v1.json). Les vues et mesures de Timox VASIO Control
sont illustrées dans le [guide des fonctions](FONCTIONS.md).

Avec **TimoxVasio 1.17.2**, le contrat **API 2.0** conserve les chemins `/api/v1/`. Pour essayer le [SDK 1.4.0](../sdk/client/README.md), démarrez le moteur et lancez `.\bin\TimoxConsole.exe show devices` depuis le dossier d’installation avec la console ou la racine du ZIP extrait. La commande `.\bin\TimoxConsole.exe setup` guide le choix ASIO ou WASAPI. Le schéma ci-dessous illustre le cas d’une interface ASIO physique. Le [pont WASAPI principal](FONCTIONS.md) peut aussi fournir l’horloge et la sortie.

## Architecture complète

```mermaid
flowchart LR
    subgraph Hosts[Applications audio compatibles ASIO]
        H1[Application A]
        H2[Application B]
    end

    Driver[TimoxVasio.dll<br/>pilote ASIO virtuel<br/>256 canaux par direction]
    Transport[Transport audio partagé]
    Engine[TimoxVirtualAsioEngine.exe<br/>clients, horloge, graphe de routes]
    Physical[API ASIO physique<br/>pilote maître sélectionné]
    Device[Périphérique audio]

    subgraph Control[Timox VASIO Control]
        Renderer[Interface React]
        Main[Processus principal Electron]
        Swagger[Swagger UI<br/>OpenAPI embarqué]
        Renderer <-->|IPC| Main
        Renderer --> Swagger
    end

    API[API locale<br/>HTTP + WebSocket<br/>127.0.0.1]
    Profiles[(Profils-graphes enregistrés)]
    Logs[(Diagnostics et journaux)]

    H1 <-->|ASIO : buffers et callbacks| Driver
    H2 <-->|ASIO : buffers et callbacks| Driver
    Driver <-->|échantillons audio| Transport
    Transport <-->|échantillons audio| Engine
    Engine <-->|ASIO : graphe de routes, audio| Physical
    Physical <-->|ASIO : fréquence et buffer maître| Device
    Main <-->|HTTP : état, inventaire, profils, diagnostics| API
    Main <-->|WebSocket : configuration et événements| API
    API --> Profiles
    API --> Logs
    Swagger -.->|contrat OpenAPI local| API
```

Le chemin audio passe par le pilote, le transport partagé, le moteur et les
routes vers le pilote physique. L’API sert au contrôle et à l’observation; elle
ne transporte pas les échantillons audio. L’interface Electron consomme cette
même API. Swagger présente le contrat embarqué.

## 1. Se connecter et lire l’état

Le serveur écoute uniquement sur `127.0.0.1`. Le port par défaut est `52525`;
si le moteur démarre sur un port attribué dynamiquement, il annonce le port dans
son événement de démarrage `{"event":"api.ready","port":...}`. L’API n’est
pas exposée au réseau.

Exemples PowerShell :

```powershell
$port = 52525
$base = "http://127.0.0.1:$port"

$state = Invoke-RestMethod "$base/api/v1/state"
$state.engine | Format-List
$state.routes | Format-Table id, sourceEndpointId, destinationEndpointId
$state.configuredRoutes | Format-Table id, sourceEndpointId, destinationEndpointId
$state.stereoPairs | Format-Table id, label

$drivers = Invoke-RestMethod "$base/api/v1/drivers"
$drivers.physicalDrivers | Select-Object name, id, capabilitiesKnown
```

`/api/v1/state` fournit l’état confirmé, les routes et les inventaires.
`configuredRoutes` contient toutes les routes enregistrées; `routes` contient
celles qui sont actives avec les clients actuellement connectés. Les
identifiants `id` des pilotes et des extrémités sont opaques : réutilisez
exactement ceux retournés par l’API. Les extrémités physiques peuvent ne pas
avoir de capacités connues avant l’ouverture du pilote.

## 2. Appliquer un profil-graphe

Un profil s’applique à des processus que vous désignez (`pid` et `processStart`
lus dans `virtualDrivers[].clients[]` de `/api/v1/state`) :

```powershell
$body = @{ bindings = @(
    @{ nodeId = 'daw'; pid = 4242; processStart = '133000000000000000' },
    @{ nodeId = 'out'; physicalDriverId = $drivers.physicalDrivers[0].id }
) } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "$base/api/v1/profiles/renoise-live/apply" `
    -ContentType 'application/json' -Body $body
```

Une réponse 409 `PROFILE_ADAPTATION_REQUIRED` donne `proposalId` et les canaux
actuels et imposés par nœud ; renvoyez la même requête avec `acceptProposalId`
pour les imposer. Les connexions sont créées une fois les canaux réellement
ouverts par l’application (`state.pendingProfileApplications` en attendant).

## 3. Appliquer une configuration audio

La configuration se transmet par WebSocket, avec le sous-protocole
`vasio.api.v1`, à `ws://127.0.0.1:<port>/api/v1/ws`. À l’ouverture, le moteur
envoie `engine.status` puis `devices.changed`. Les identifiants de source et de
destination ci-dessous sont des exemples : remplacez-les par les identifiants
présents dans l’état courant.

Si le pilote physique n’a pas encore été ouvert, son inventaire peut annoncer
`capabilitiesKnown: false` et ne pas encore fournir d’extrémités. Dans ce cas,
envoyez d’abord une configuration sans route pour sélectionner et ouvrir le
pilote :

```json
{
  "id": "open-driver-1",
  "command": "configuration.apply",
  "payload": {
    "physicalDriverId": "<id physique retourné par l’API>",
    "sampleRate": null,
    "bufferFrames": null,
    "routes": []
  }
}
```

Après l’acquittement, relisez `/api/v1/state` ou `/api/v1/drivers` pour obtenir
les extrémités physiques. Lancez aussi l’application ASIO source et relisez
l’état pour obtenir ses extrémités virtuelles effectivement ouvertes. Utilisez
ensuite ces identifiants pour construire les routes. Si le pilote et les
extrémités sont déjà présents dans l’inventaire, passez directement à l’étape
suivante.

Cet exemple Node.js utilise le paquet `ws` (`npm install ws`) :

```javascript
const WebSocket = require('ws');

const port = Number(process.env.VASIO_API_PORT || 52525);
const socket = new WebSocket(
  `ws://127.0.0.1:${port}/api/v1/ws`,
  'vasio.api.v1'
);

socket.on('message', (data) => {
  const message = JSON.parse(data.toString());

  if (message.id === 'apply-1') {
    if (message.success) console.log('Configuration acceptée');
    else console.error('Configuration refusée', message.error);
    return;
  }

  if (message.event) console.log(message.event, message.payload);
});

socket.on('open', () => {
  socket.send(JSON.stringify({
    id: 'apply-1',
    command: 'configuration.apply',
    payload: {
      physicalDriverId: '<id physique retourné par l’API>',
      sampleRate: null,
      bufferFrames: null,
      routes: [{
        id: 'route-1',
        sourceEndpointId: 'virtual:TimoxVasio:<pid>:output:1',
        destinationEndpointId: 'physical:<driverId>:output:1',
        gainDb: 0,
        mute: false
      }]
    }
  }));
});
```

`sampleRate: null` demande le taux courant du pilote choisi et
`bufferFrames: null` sa taille préférée. On peut fournir des valeurs explicites
annoncées par le pilote. Les types de routes autorisés sont décrits dans la
[référence](API.md#règles-de-routage).

`configuration.apply` remplace le pilote, les paramètres et la liste entière
des routes : incluez toutes celles à conserver. Modifier uniquement les câbles conserve le flux en cours. Un changement de pilote ou de format peut interrompre le son.
Une route virtuelle n’est acceptée que si le processus a ouvert ce canal
maintenant ; sinon la commande est refusée avec `ENDPOINT_UNAVAILABLE`. Deux
routes de même source et même destination sont refusées avec
`DUPLICATE_CONNECTION`. Le moteur enregistre le port sous
`virtual:TimoxVasio:<pid>@<processStart>:…` et le retire quand le processus se
termine. La réponse avec le même `id` acquitte ou rejette la commande;
les événements suivants, dont `engine.status` et `routes.changed`, indiquent
l’état confirmé. Les événements `audio.meter` donnent un niveau de crête et
des compteurs de sous-débordement/sur-débordement; ils ne transportent pas
l’audio.

## 4. Observer les niveaux et la corrélation

`audio.meter` publie la crête dBFS des extrémités routées et, après remplissage
d’une fenêtre de 3 s, le loudness court terme en LUFS (`shortTermLufs`). Dans
l’interface, les vumètres de la vue **Canaux** sont limités aux canaux clients
ouverts et routés. Les compteurs `underruns` et `overruns` décrivent le transport partagé.

Les paires disponibles pour l’analyse L/R sont dans `stereoPairs`. Choisissez
un `id` réellement retourné par `/api/v1/state`, puis envoyez :

```json
{
  "id": "analyse-1",
  "command": "audio.correlation.start",
  "payload": { "stereoPairId": "stereo:TimoxVasio:1234:output:1-2" }
}
```

Les événements `audio.correlation` renvoient un coefficient de `−1` à `+1`.
En absence de signal mesurable, `correlation` est `null` et `state` vaut
`no_signal`. Pour terminer, envoyez
`{"id":"analyse-fin","command":"audio.correlation.stop"}`. Le [guide
des fonctions](FONCTIONS.md) donne un schéma du cycle et un exemple Node.js.

## 5. Consulter les diagnostics

```powershell
$diagnostics = Invoke-RestMethod "$base/api/v1/diagnostics?limit=50"
$diagnostics.level
$diagnostics.entries | Format-Table timestamp, level, component, message
```

Pour activer les détails supplémentaires :

```powershell
Invoke-RestMethod `
    -Method Put `
    -Uri "$base/api/v1/diagnostics" `
    -ContentType 'application/json' `
    -Body '{"level":"debug"}'
```

Les journaux sont enregistrés sous `%LOCALAPPDATA%\TimoxVasio\logs\engine.log`.
Le mode `debug` ajoute des événements de contrôle; aucun échantillon audio
n’est écrit.

Avec le SDK 1.4.0, utilisez `TimoxConsole.exe show clients` pour distinguer la capacité configurée, les buffers ouverts et les callbacks. Consultez [le contrat ASIO](API.md#configuration-et-activité-asio) avant d’activer des routes.
