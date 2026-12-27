# TimoxVasio API — architecture and quick start

[Français](API_QUICKSTART.md) | **English**

This guide introduces the components and first requests for integrating a tool with the engine. For the complete contract, schemas, and errors, see the [API reference](API.en.md), [OpenAPI contract](../api/openapi-v1.json), and [JSON schemas](../api/schemas/api-v1.json). The [feature guide](FONCTIONS.en.md) illustrates views and measurements.

With **TimoxVasio 1.17.2**, **API 2.0** retains the `/api/v1/` paths. To try the [1.4.0 SDK](../sdk/client/README.md), start the engine and run `.\bin\TimoxConsole.exe show devices` from the installation directory or extracted ZIP root. Use `.\bin\TimoxConsole.exe setup` for guided ASIO or WASAPI selection. The diagram below shows a physical ASIO interface. A [primary WASAPI bridge](FONCTIONS.en.md) can also provide playback and timing.

## Full architecture

```mermaid
flowchart LR
    subgraph Hosts[ASIO audio applications]
        H1[Application A]
        H2[Application B]
    end
    Driver[TimoxVasio.dll<br/>virtual ASIO driver<br/>256 channels per direction]
    Transport[Shared audio transport]
    Engine[TimoxVirtualAsioEngine.exe<br/>clients, clock, route graph]
    Physical[Physical ASIO API<br/>selected master driver]
    Device[Audio device]
    subgraph Control[Timox VASIO Control]
        Renderer[React interface]
        Main[Electron main process]
        Swagger[Swagger UI<br/>embedded OpenAPI]
        Renderer <-->|IPC| Main
        Renderer --> Swagger
    end
    API[Local API<br/>HTTP + WebSocket<br/>127.0.0.1]
    Profiles[(Saved profile graphs)]
    Logs[(Diagnostics and logs)]
    H1 <-->|ASIO buffers and callbacks| Driver
    H2 <-->|ASIO buffers and callbacks| Driver
    Driver <-->|audio samples| Transport
    Transport <-->|audio samples| Engine
    Engine <-->|ASIO routes and audio| Physical
    Physical <-->|ASIO master rate and buffer| Device
    Main <-->|HTTP: state, inventory, profiles, diagnostics| API
    Main <-->|WebSocket: configuration and events| API
    API --> Profiles
    API --> Logs
    Swagger -.->|local OpenAPI contract| API
```

Audio travels through driver, shared transport, engine, routes, and physical driver. The API carries control and observation, not audio samples. Electron consumes the same API; Swagger displays the embedded contract.

## 1. Connect and read state

The server listens only on `127.0.0.1`, normally on port `52525`. If a dynamic port is chosen, startup emits `{"event":"api.ready","port":...}`. It is not exposed on the network.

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

`configuredRoutes` lists all saved routes; `routes` lists those currently active. Reuse opaque driver and endpoint `id` values exactly as returned. Physical capabilities may be unknown until opening the driver.

## 2. Apply a profile graph

A profile applies to processes you designate (`pid` and `processStart` read from
`virtualDrivers[].clients[]` in `/api/v1/state`):

```powershell
$body = @{ bindings = @(
    @{ nodeId = 'daw'; pid = 4242; processStart = '133000000000000000' },
    @{ nodeId = 'out'; physicalDriverId = $drivers.physicalDrivers[0].id }
) } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "$base/api/v1/profiles/renoise-live/apply" `
    -ContentType 'application/json' -Body $body
```

A 409 `PROFILE_ADAPTATION_REQUIRED` answer gives `proposalId` and the current and
imposed channels per node; send the same request with `acceptProposalId` to impose
them. The connections are created once the application has really opened the
channels (`state.pendingProfileApplications` meanwhile).

## 3. Apply audio configuration

Use WebSocket subprotocol `vasio.api.v1` at `ws://127.0.0.1:<port>/api/v1/ws`. On connection, the engine sends `engine.status` and `devices.changed`. Replace all example IDs below with current inventory IDs.

If the physical driver is not yet open, `capabilitiesKnown` may be `false` and endpoints unavailable. First select and open it without routes:

```json
{
  "id": "open-driver-1",
  "command": "configuration.apply",
  "payload": {
    "physicalDriverId": "<physical driver ID returned by API>",
    "sampleRate": null,
    "bufferFrames": null,
    "routes": []
  }
}
```

After acknowledgement, read `/api/v1/state` or `/api/v1/drivers` again. Start the source ASIO application and read its actually opened virtual endpoints. If driver and endpoints are already known, proceed directly.

This Node.js example uses `ws` (`npm install ws`):

```javascript
const WebSocket = require('ws');
const port = Number(process.env.VASIO_API_PORT || 52525);
const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, 'vasio.api.v1');

socket.on('message', data => {
  const message = JSON.parse(data.toString());
  if (message.id === 'apply-1') {
    if (message.success) console.log('Configuration accepted');
    else console.error('Configuration rejected', message.error);
    return;
  }
  if (message.event) console.log(message.event, message.payload);
});

socket.on('open', () => {
  socket.send(JSON.stringify({
    id: 'apply-1',
    command: 'configuration.apply',
    payload: {
      physicalDriverId: '<physical driver ID returned by API>',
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

`sampleRate: null` requests the selected driver's current rate; `bufferFrames: null` requests its preferred size. Explicit supported values are also accepted. See [routing rules](API.en.md#routing-rules). `configuration.apply` replaces the entire driver, parameter, and route configuration. Cable edits alone keep the stream running. Driver or format changes may interrupt audio. A virtual route is accepted only while its process has that channel open; otherwise the command is refused with `ENDPOINT_UNAVAILABLE`. Two routes with the same source and destination are refused with `DUPLICATE_CONNECTION`. The engine saves the port as `virtual:TimoxVasio:<pid>@<processStart>:…` and removes it when the process ends. A matching `id` response accepts or rejects the command; later events report confirmed state. `audio.meter` events carry peak and short-term loudness measurements plus transport counters, not samples.

## 4. Observe levels and correlation

`audio.meter` reports dBFS peaks for routed endpoints and, after its 3-second window fills, short-term loudness in LUFS (`shortTermLufs`). In **Channels**, client meters appear only for open, routed channels. `underruns` and `overruns` count shared transport incidents.

Find measurable L/R pairs in `stereoPairs` and use an `id` actually returned by `/api/v1/state`:

```json
{
  "id": "analysis-1",
  "command": "audio.correlation.start",
  "payload": { "stereoPairId": "stereo:TimoxVasio:1234:output:1-2" }
}
```

`audio.correlation` events return a coefficient from `-1` to `+1`. With no measurable signal, `correlation` is `null` and `state` is `no_signal`. To stop, send `{"id":"analysis-stop","command":"audio.correlation.stop"}`. See the [feature guide](FONCTIONS.en.md) for diagrams and a Node.js event listener.

## 5. Read diagnostics

```powershell
$diagnostics = Invoke-RestMethod "$base/api/v1/diagnostics?limit=50"
$diagnostics.level
$diagnostics.entries | Format-Table timestamp, level, component, message

Invoke-RestMethod `
    -Method Put `
    -Uri "$base/api/v1/diagnostics" `
    -ContentType 'application/json' `
    -Body '{"level":"debug"}'
```

Logs are stored at `%LOCALAPPDATA%\TimoxVasio\logs\engine.log`. `debug` adds control events; it does not log audio samples.

With SDK 1.4.0, use `TimoxConsole.exe show clients` to distinguish configured capacity, open buffers and callbacks. See [ASIO configuration and activity](API.en.md#asio-configuration-and-activity).
