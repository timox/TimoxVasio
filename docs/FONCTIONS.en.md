# Using Timox VASIO Control

[Français](FONCTIONS.md) | **English**

This guide describes [TimoxVasio 1.2.7](https://github.com/timox/TimoxVasio/releases/tag/v1.2.7). The application has six views:

| View | Main use |
| --- | --- |
| **Configuration** | Select the physical ASIO driver, sample rate, and buffer size; set the channel count announced by default to ASIO applications. |
| **Routing** | Inspect patchbay connections, save the graph as a profile, apply a profile to chosen processes, then open the matrix for one connection. |
| **Analysis** | Explore Performance history, transport incidents and stereo correlation; export session data. |
| **Performance** | Check that the physical driver callback fits within one block and measure each stage of the audio path. |
| **API and Swagger** | Read the embedded contract and send HTTP requests or WebSocket commands from the integrated console. |
| **Logs** | Inspect engine events and set the diagnostic level. |

## Three components, two paths

```mermaid
flowchart LR
    A[ASIO audio applications] <-->|ASIO buffers| D[TimoxVasio.dll]
    D <-->|shared audio transport| E[TimoxVirtualAsioEngine.exe]
    E <-->|ASIO callbacks and clock| P[Physical ASIO driver]
    U[Timox VASIO Control] <-->|local HTTP and WebSocket| API[Engine API]
    API <--> E
```

Samples follow the audio path. Control, Swagger, and the console use the local API to read state and send commands; they do not transport samples. The engine must be running before an ASIO application opens TimoxVasio buffers. See [Installation](INSTALL.en.md) for startup order.

## Open channels, routes, and meters

**Routing** opens on the patchbay and shows saved connections. **Connection pair** focuses one source/destination pair. Right-click the background or a process and choose **Add a connection…** to add a mono/stereo connection. A process block holds its inputs on the left and outputs on the right. The −, + and **Recenter graph** controls adjust the view; drag the background to pan. The ✥ handle moves a block; **Rename block…** in its context menu assigns a local name without changing its ASIO name.

**Auto-arrange**, next to the zoom controls, automatically arranges visible blocks: physical inputs on the left, applications in the middle, physical outputs on the right. Spacing follows block dimensions and the view is recentered. Positions are saved locally; names, connections and audio settings are preserved. No **Apply configuration** action is needed.

The channel count an ASIO application sees is set in **Audio setup → ASIO → ASIO client channels**: one global input and output value (8/8 by default), announced to every application without an applied profile. 256 is an internal limit, not a set of ports shown by default. The background context menu offers **Save graph as profile…**, which saves the present processes (with the channel counts the engine announces to them), the physical inputs and outputs and their connections under a free name; each application node keeps an editable targeted application name. **Load a profile…** opens the catalog, with a text search, to load or delete a profile. Loading a profile opens a dialog where each node is bound by hand to a running process or a physical driver; nothing is chosen from a name. The engine refuses a process whose executable does not match the targeted application, or an unavailable end, and Control shows the reason per node. When the channel counts differ, it proposes the counts to impose; **Validate** imposes them, the application is reset and the connections are created once its channels are open (a notice above the graph says so meanwhile). Only channels opened by the application become active endpoints. An open channel is not automatically connected. Process and meter details remain collapsed below the graph.

Graph blocks distinguish physical hardware, ASIO processes, Windows bridges and the test generator. When the engine reports problems (dead, orphan, duplicate or unusable connection, dead node, loop, contested connection), a collapsible **Graph health** box lists them in the graph. Physical and virtual ports use different colors and shapes. A solid cable is saved, a dashed cable has pending changes, and a dotted cable is muted; ▲ indicates positive gain. Right-clicking a cable opens its properties in a dialog: state, gain, mute, and a matrix restricted to linked channels between the two blocks. Selecting a cable alone does not open a panel. An applied connection becomes active only when both ASIO channels are open. Audio changes remain pending until **Apply configuration**. Custom labels and colors are local to Control and do not affect audio processing.

```mermaid
flowchart LR
    O[Channel opened by application] --> R{Active route?}
    R -- No --> N[Channel visible without meter]
    R -- Yes --> M[Meter in Channels]
    M --> S[WebSocket audio.meter event]
```

`audio.meter` associates a dBFS peak with an `endpointId` and includes cumulative `underruns` and `overruns` counters for client transport:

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

The API emits measurements about twice per second. Silence is represented as `-120` dBFS. The UI bar covers `-60` to `0` dBFS while its numeric label retains the received value. These counters describe virtual transport rings; alone they do not measure missed physical callback deadlines.

## L/R stereo correlation

**Analysis** offers adjacent output pairs from one application when both channels are open and routed. Select a pair and start analysis. The graph plots a coefficient from `-1` to `+1`:

| Value | Meaning |
| --- | --- |
| Near `+1` | Signals vary together. |
| Near `0` | Weak correlation over the measured window. |
| Near `-1` | Signals vary in opposition. |
| `null`, state `no_signal` | At least one channel is silent or too quiet for reliable measurement. |

The engine computes a normalized, zero-lag correlation over roughly 100 ms windows. If either channel's RMS is below `-90` dBFS, it reports `no_signal`. The coefficient describes the relationship between L and R, not a phase angle in degrees; `0` does not mean silence.

```mermaid
sequenceDiagram
    participant U as Analysis / API client
    participant A as WebSocket API
    participant E as Audio engine
    U->>A: Read /api/v1/state and stereoPairs
    U->>A: audio.correlation.start {stereoPairId}
    A->>E: Select two active outputs
    loop About 10 times per second
        E-->>A: Coefficient or no signal
        A-->>U: audio.correlation {correlation, state}
    end
    U->>A: audio.correlation.stop
```

## Persistent routes across reconnections

`GET /api/v1/state` contains `configuredRoutes` (all saved routes) and `routes` (those currently active with open channels). A virtual route is saved for one process, `virtual:TimoxVasio:<pid>@<processStart>:output:1`: it is never given to another process, even one with the same name. If the application closes and reopens the driver without ending, the route becomes active again. If the process ends, the engine destroys its connections and logs it; a new instance of the application is another process, to be connected again, for example by applying a profile.

```mermaid
stateDiagram-v2
    [*] --> Active: Route created, process present and channel open
    Active --> Waiting: Driver closed or channel removed, process alive
    Waiting --> Active: Channel reopened by the same process
    Active --> Destroyed: Process ended
    Waiting --> Destroyed: Process ended
    Destroyed --> [*]
```

A new virtual route requires the process to have that channel open now; otherwise `configuration.apply` refuses it with `ENDPOINT_UNAVAILABLE`. `configuration.apply` replaces the entire list: send **all** routes you want to keep. Reconfiguration may briefly interrupt audio. Routes saved by an earlier version under an executable name are not carried over; see [API.en.md](API.en.md#files-from-earlier-versions).

## Performance: callback budget and stage timing

The **Performance** view shows the sample → ASIO buffers → block diagram and answers two questions: does the physical driver callback fit within one block, and where does the time go between the application and the interface. One block lasts `bufferFrames / sampleRate`. **Routed application load** also shows Windows process CPU (averaged across all logical processors) and, when stage timing is enabled, the worst application callback as a percentage of one block. A value above 100% indicates that a sampled callback missed its audio deadline; these measurements cannot identify a particular VST.

**Physical callback budget.** For each five-second window the engine publishes `bufferHealth` in `GET /api/v1/state`: the slowest callback, the time available for one block (`bufferFrames / sampleRate`), the remaining margin or overrun (*Time left* / *Over time*), the number of delayed starts, processing overruns and observed callbacks. The state is `healthy`, `warning`, or `insufficient` when the window does not hold enough callbacks. A delayed start is a scheduling observation, not proof of an audible dropout. Nothing is adjusted automatically: raising the buffer size remains the user's decision.

**Stage timing.** The *Enable stage measurements* checkbox sends the `performance.measurements.set` WebSocket command. Collection is off when the engine starts; once enabled it samples at most one callback in sixteen and publishes, for the last complete five-second window, the mean, worst value and sample count of each stage:

| Stage | What is measured |
| --- | --- |
| *Host callback* | The ASIO application's `bufferSwitch` call, that is all the work it does during that call. |
| *Virtual ring write* | Copying the application's outputs into the shared ring. |
| *Ring wait* | The wait between publishing a complete block and the engine reading it. |
| *Client read* | The physical callback reading the client rings. |
| *Routing* | Applying routes, gains and mutes. |
| *Physical output copy* | Copying into the physical driver's buffer. |

An unobserved stage stays blank. The physical copy ends at the driver handoff: these numbers measure neither hardware latency nor when sound is heard, and worst values from separate stages do not add up to a total latency.

```json
{ "id": "measure-1", "command": "performance.measurements.set", "payload": { "enabled": true } }
```

The command is idempotent; `false` stops collection and clears the window. `GET /api/v1/state` exposes `performanceMeasurements` with `enabled`, `sampleEveryCallbacks` (16) and `window` (`null` until a window completes). In PowerShell:

```powershell
$state = Invoke-RestMethod 'http://127.0.0.1:52525/api/v1/state'
$state.bufferHealth | Format-List state, callbackCount, delayedStartCount, processingOverrunCount
$state.performanceMeasurements.window.physical | Format-List
```

## Analysis: measurement history

The **Analysis** tab plots measurements collected in Performance: physical callback time relative to a block, routed process CPU, and worst application callback time relative to a block. It samples state every five seconds; history calculations do not run on the audio thread. Ring underrun and overrun incidents are plotted by application and direction as differences between cumulative counters. The first point is a baseline, not a new incident. Counters are shared by channels in one transport and cannot identify the individual channel responsible.

The channel section distinguishes **configured** routes, channels **opened** by the application, and channels **routed now**. A routed channel does not prove that audio is present. History is retained in memory while Control is open (up to 1,800 performance and 7,200 transport snapshots); **Export CSV** supports later analysis. Frequency distribution is not available from the current API: it would require occasionally copying a selected channel block and computing its spectrum outside the audio callback.

## Integrated API console and programming examples

Open **API and Swagger**. Swagger describes HTTP endpoints, WebSocket commands, and schemas. The **API Console** provides request templates, a JSON editor, and a response panel. `configuration.apply` and `engine.stop` require confirmation in Control.

To read state without changing the engine, select **HTTP request** and enter:

```json
{ "method": "GET", "path": "/api/v1/state" }
```

The same request in PowerShell (`52525` is the default port; if the engine picked another one, Control shows it):

```powershell
$state = Invoke-RestMethod 'http://127.0.0.1:52525/api/v1/state'
$state.engine | Format-List
$state.configuredRoutes | Format-Table id, sourceEndpointId, destinationEndpointId
$state.stereoPairs | Format-Table id, label
```

To start correlation in the WebSocket console, use an `id` actually returned in `stereoPairs`:

```json
{
  "id": "analysis-1",
  "command": "audio.correlation.start",
  "payload": { "stereoPairId": "stereo:TimoxVasio:1234:output:1-2" }
}
```

To receive measurements in Node.js, install `ws` with `npm install ws` and use the documented `vasio.api.v1` subprotocol:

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

To activate correlation in a program, first read `GET /api/v1/state`, select a pair from `stereoPairs`, and send the `audio.correlation.start` command above. A missing or unrouted pair is rejected. See the [API contract](API.en.md) and [API quick start](API_QUICKSTART.en.md) for configuration and diagnostics.
