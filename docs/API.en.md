# TimoxVasio local control API v1

[Français](API.md) | **English**

This API is the contract between the control application and the native engine. Electron main is its client; the renderer reads neither the registry, configuration file, nor shared audio memory. For an introduction with diagrams and PowerShell/Node.js examples, see the [API quick start](API_QUICKSTART.en.md). The normative machine-readable contract is [OpenAPI 3.1](../api/openapi-v1.json), including its `x-websocket` extension, and the [shared JSON schemas](../api/schemas/api-v1.json). The [feature guide](FONCTIONS.en.md) illustrates measurements and the integrated console.

The native server uses `cpp-httplib` 0.58.0 for HTTP/WebSocket and `nlohmann/json` 3.12.0 for JSON. Dependency notices and licenses are retained in `vendor/`. The physical inventory enumerates registered ASIO drivers without opening them. Until the engine explicitly selects and opens one, `capabilitiesKnown` is `false` and its capabilities are empty.

Messages use UTF-8 JSON. Units are explicit: sample rate in hertz, buffer size in frames, channel numbers starting at 1, gain in dB, and peak level in dBFS.

## Address and reads

The engine listens only on loopback `127.0.0.1`. A startup port can be specified; `0` requests a free port, which the client obtains from the engine startup information.

The engine opens no network access. From a Linux machine, the [control SDK](../sdk/client/README.md#linux) goes through an SSH tunnel to the Windows PC.

| Request | Response |
| --- | --- |
| `GET /api/v1/state` | Confirmed engine state, physical selection, TimoxVasio configuration, routes, inventories, active stereo pairs |
| `GET /api/v1/drivers` | Discovered physical ASIO drivers, the virtual TimoxVasio driver, and measurable stereo pairs |
| `GET /api/v1/devices/ssl12` | SSL Control I/F availability, actual device sample rate and bounded status-notification history (raw unknown fields and change counts), I/O Mode, preamp and monitoring states read from the interface, latest hardware peak meters in dBFS, plus the last analog input levels, sends, bus faders, loopback and USER button assignments sent by Timox |
| `PUT /api/v1/devices/ssl12` | Requests I/O Mode, preamp and monitor controls, an analog input mix level (`channel`, `valueDb`), a centered input send (`channel`, `bus`, `valueDb`), a bus-master level (`monitor`, `line34`, `headphoneA`, `headphoneB`), a verified loopback source (`0=None`, `1=Playback 1–2`, `2=Playback 3–4`), or a USER button assignment (`button` 1–3, `function` 0–5: Dim, Cut, Mono sum, Invert left phase, ALT, Talkback). Continuous faders, loopback and USER button assignments have no SSL acknowledgement; their last sent values are not device readback. Input mix is digital; analog preamp gain remains on the hardware knob. |

I/O Mode bypasses the SSL 12 mixer's routing matrix and fixes direct routing; it does not stop audio. Timox therefore does not block mixer commands solely because I/O Mode is reported active. The device's application of matrix commands in I/O Mode is not guaranteed: displayed fader and send values are the last values sent by Timox, not hardware readback. I/O Mode also allows outputs to run at 176.4/192 kHz without downsampling. Timox does not change I/O Mode automatically.
| `GET /api/v1/openapi.json` | Locally served OpenAPI document for Swagger UI |
| `GET /api/v1/schemas/api-v1.json` | Shared JSON schema referenced by OpenAPI |
| `GET /api/v1/profiles?query=` | Profile-graph catalogue, text search |
| `PUT` / `DELETE /api/v1/profiles/{id}` | Save or delete a profile graph |
| `POST /api/v1/profiles/{id}/apply` | Apply a profile with explicit node → process or driver bindings |
| `GET /api/v1/pwar` | PWAR network settings saved in `pwarASIO.cfg` |
| `PUT /api/v1/pwar` | Saves the Windows PWAR destination address and port |
| `GET /api/v1/virtual-sound-card` | State of the "TimoxVasio" Windows sound card served over USB/IP (enabled, attached, error) |
| `PUT /api/v1/virtual-sound-card` | Enables or removes the Windows sound card `{"enabled": true\|false}`. Also adds or removes its "Windows" node in the graph; requires usbip-win2 |
| `ws://127.0.0.1:<port>/api/v1/ws` | Configuration commands and state/audio events |

These two routes manage only saved Windows network settings. `PUT` returns
`reopenRequired`: restart the PWAR Windows client to load the new settings.
Timox does not start that client, and these routes do not report its ASIO
connection, network activity or audio signal. Once the client opens
`TimoxVasio.dll`, it appears in `virtualDrivers[].clients` like any other ASIO
application. In the graph, route a source to its inputs to send audio to Linux;
route its outputs to a destination to receive audio from Linux. The local
physical ASIO device remains selected independently.

HTTP requests use `http://127.0.0.1:<port>`. Responses conform to `definitions.state` or `definitions.drivers`. A physical driver reports input/output ports, reported sample rates, and buffer capabilities after opening. TimoxVasio reports processes directly attached through ASIO and the channels each allocated through `createBuffers`. A client remains listed if its `inputChannels` and `outputChannels` arrays are empty: it opened the driver but has not created routable ports yet. Direct membership alone does not prove that its buffers contain audible signal.

A client is identified by `pid` and `processStart` (process creation time in FILETIME ticks, decimal string); `processName` is display text only, never an identity. `announcedInputChannels` and `announcedOutputChannels` give the channel counts the engine announces to that process: those of an applied profile while the process lives, otherwise `defaultClientChannels` (0 only before the first announcement). The announced-count sequence (global value, applied profile, host reset) is drawn in [driver sequences](DRIVER_SEQUENCES.en.md#2-channel-count-announced-by-the-engine).

Endpoint ID forms:

```text
physical:<driverId>:input:<channel>
physical:<driverId>:output:<channel>
virtual:TimoxVasio:<client-pid>:input:<channel>
virtual:TimoxVasio:<client-pid>:output:<channel>
```

The channel suffix is a decimal number starting at 1. Reuse IDs returned by the engine verbatim. `GET /api/v1/state` distinguishes active `routes` from all saved `configuredRoutes`. A virtual port is saved as `virtual:TimoxVasio:<pid>@<processStart>:<input|output>:<channel>`: it is never given to another process, even one with the same executable name or a reused PID. `configuration.apply` accepts both forms, but a virtual port is valid only while its process has it open now.

When Windows confirms that a process has ended (PID absent or a different creation time), the engine destroys the connections that name it, both live and when loading the configuration: without name matching, they could never become valid again. Each destruction is logged and increments `configurationRevision`. A process still running keeps its connections, even after closing the driver; if Windows denies access to the process, nothing is destroyed.

### Graph health

The state describes the graph without blocking or destroying anything:

- `connectionPoints[]`: every point a connection can use, with its owner (`pid` + `processStart`, `physicalDriverId` or `bridgeId`), direction, channel, `state` (`available`, or `unavailable` with `reason`) and `routeIds`. Several connections can share one point: there is no "occupied" state. A channel a route names but that is not open or present is `unavailable`; other closed channels are not listed.
- `routeHealth[]`: one entry per `configuredRoutes` item, in this order: `duplicate` (same source and destination as an earlier route), `dead` (process `pid@processStart` no longer attached), `orphan` (an end absent or unreadable), `unusable` (process alive, channel not open), otherwise `active`, always with `reason`.
- `nodeHealth[]`: `alive` or `dead` with `reason` for each process (`process:<pid>@<processStart>`), physical driver (`physical:<driverId>`) and bridge (`bridge:<bridgeId>`). A configured bridge that is not running is `dead` and its routes are `unusable`.
- `graphLoops[]`: circuits of the configured graph (`nodeIds`, `routeIds`) and `hasExit`, true when a node of the circuit reaches a physical output, a render bridge or the Windows output. A process passes its inputs to its outputs; a driver, a bridge or Windows audio has a source side and a sink side that do not loop back.
- `contestedConnections[]`: pairs of points created then destroyed at least 3 times in 10 s by at least two origins (`origins`: WebSocket connection or engine). The `routes.contested` event reports them and the log records them.

### Files from earlier versions

On `POST /api/v1/profiles/{id}/apply`, `rememberChannels: true` remembers input and output counts for future instances with the same executable basename, ignoring case and directory. This requires one ASIO client and no connections. Include the flag again when accepting a proposal. A proposal alone changes nothing. By default the operation affects only the bound process. The engine saves counts separately in `profile-graphs.json.channels.json`. No cables are restored.

Legacy associations by executable name are no longer read. At the first start, `application-profiles.json` is renamed `application-profiles.json.pre-profile-graphs.bak`. If `configuration.json` holds routes without process identity (former `app:<exe>` IDs or a bare PID), the engine ignores them, first copies the file to `configuration.json.pre-profile-graphs.bak` and logs it. An existing copy is never replaced. These routes are neither applied nor converted.

## Profile graphs

A profile is a graph saved and loaded by hand: a free name, nodes (type, targeted application, input and output counts) and the connections between them. The engine never creates, matches or applies a profile by itself. The catalogue is stored in `%LOCALAPPDATA%\TimoxVasio\profile-graphs.json`; each save keeps the previous version in `profile-graphs.json.previous`.

- `GET /api/v1/profiles?query=<text>`: catalogue; `query` filters, case ignored, on the name and the targeted applications, as one text. Saved order, no ranking, no suggestion.
- `PUT /api/v1/profiles/{id}`: creates or replaces the profile (body = complete graph, `id` equal to the path's). Error `INVALID_PROFILE`.
- `DELETE /api/v1/profiles/{id}`: 204, or 404 `PROFILE_NOT_FOUND`.

Node types: `asio-client` (outputs are sources, inputs destinations, 1 to 256 each, `targetApplication` required), `physical-input`, `physical-output`, `test-signal` (one source, no binding). `wasapi-*` nodes can be saved but are not bindable yet: applying a profile holding one is refused (`PROFILE_MISMATCH`, `type-not-bindable`).

`POST /api/v1/profiles/{id}/apply` with `{ "bindings": [ { "nodeId": "daw", "pid": 4242, "processStart": "133…" }, { "nodeId": "out", "physicalDriverId": "…" } ], "expectedConfigurationRevision": 12 }`. Only these explicit bindings count; nothing is looked up by name. Checks, in order:

1. every node that needs one is bound to an object of its kind and every bound process is attached, else 409 `PROFILE_MISMATCH` listing the differences per node (`not-bound`, `node-type`, `type-not-bindable`, `unknown-node`, `bound-twice`, `process-absent`);
2. the bound process's executable name equals `targetApplication` (case ignored), else 409 `PROFILE_PROCESS_MISMATCH` (`process-name`): a check of the user's binding;
3. the process announces the node's channel counts, else 409 `PROFILE_ADAPTATION_REQUIRED` with `proposalId` and, per node, `inputChannels`/`outputChannels` `{ process, imposed }`; no connection is moved or dropped;
4. every end is available now (channel open by its process, physical channel present), else 409 `PROFILE_MISMATCH` (`endpoint-unavailable`).

When everything matches, each bound client keeps its node's counts (as long as that process lives, also when it recreates the driver) and the absent connections are created on the same channel numbers in one revision: `{ "waitingForClientReset": false, "connectionCount": n }`. Sending the request again with `acceptProposalId` applies exactly the proposal: the imposed counts are announced (the driver asks its host for a reset), the answer is `{ "waitingForClientReset": true, … }`, and the connections are created only once the host has really opened the channels. The wait, in memory only, is listed in `state.pendingProfileApplications`; it is dropped (and logged) when a bound process ends, when a new application binds one of its processes, or when the configuration changes. 409 `PROPOSAL_STALE` when the profile, the bindings or a bound process's channels changed since the proposal; 409 `CONFIGURATION_CONFLICT` when `expectedConfigurationRevision` differs. No error leaves a partial state.

After a physical driver is explicitly opened, endpoint `name` uses `IASIO::getChannelInfo` when usable, otherwise a fallback assembled from driver name, direction, and channel number. Before opening, physical endpoints and capabilities are empty.

## WebSocket commands

Each command is JSON:

```json
{
  "id": "request-42",
  "command": "configuration.apply",
  "payload": {
    "physicalDriverId": "physical-driver-stable-id",
    "sampleRate": 48000,
    "bufferFrames": 256,
    "routes": [{
      "id": "route-1",
      "sourceEndpointId": "virtual:TimoxVasio:1234:output:1",
      "destinationEndpointId": "physical:physical-driver-stable-id:output:1",
      "gainDb": 0.0,
      "mute": false
    }]
  }
}
```

`id` is a nonempty 1–128-character string unique among pending commands on the connection. `configuration.apply` replaces the physical driver, sample rate, buffer size, and entire route list. The whole object is validated before mutation. Repeating the command does not duplicate routes, but reconfiguration may briefly interrupt audio.

After a refusal, `GET /api/v1/state` keeps the saved driver, sample rate, buffer and connections; `lastError` names the refused device. If the driver does not reply within 5 s, `engine.status` changes to `error`; the request stays pending and takes effect if the driver finally replies.

`GET /api/v1/state` exposes `configurationRevision`, incremented after each saved configuration. A client editing a state copy can send `expectedConfigurationRevision` in the `configuration.apply` payload. If another application applied a configuration in the meantime, the API returns `CONFIGURATION_CONFLICT` before changing audio. Clients omitting the field keep the historical full-replacement behavior and must refresh state to preserve other applications' routes.

`sampleRate` and `bufferFrames` are values for the chosen physical driver. `null` requests its current rate and preferred size, respectively. The engine sets the physical rate, re-reads rate-dependent capabilities, and refuses an unadvertised size. TimoxVasio receives these exact values; it has no independent rate or size setting.

`GET /api/v1/state` and `GET /api/v1/drivers` include `stereoPairs`: adjacent L/R output channels of one client, both open and routed. `audio.correlation.start` selects one by `stereoPairId`; `audio.correlation.stop` ends measurement. Selection is global to the engine; only one pair is measured at a time.

`{ "id": "start-1", "command": "engine.start" }` and `{ "id": "stop-1", "command": "engine.stop" }` need no payload. `engine.start` reapplies the last confirmed configuration and is idempotent; the engine stays stopped if no route is configured. `engine.stop` stops audio, closes the physical driver, and retains configuration for a later `engine.start`. It is rejected with `ENGINE_CLIENTS_CONNECTED` while a TimoxVasio ASIO client is connected. Neither command terminates the host process or HTTP/WebSocket server. An external program can therefore control the engine once Control or a supervisor has started the API host; the API cannot launch a nonexistent host process.

`{ "id": "reset-1", "command": "engine.reset" }` reopens the physical driver with the last saved configuration even while audio is running. It briefly interrupts audio, preserves saved connections, and does not apply pending UI edits. It makes one attempt: a refusal or failure is returned without an automatic retry.

The explicit command `{ "id": "diagnose-1", "command": "driver.diagnose" }` diagnoses the configured physical ASIO driver. The optional payload field `driverId` instead names the exact ASIO driver identifier returned by `GET /api/v1/drivers`. It checks the driver registration, DLL, processes that loaded it, and, if the engine does not already have it open, activation and initialization. The response `result.steps` lists `{ "step": "…", "ok": true, "detail": "…" }` entries. Command success does not mean every diagnostic step passed; inspect each `ok` value. If no ASIO driver is selected or the selected identifier names a WASAPI output, the diagnostic reports the failure without selecting a different driver.

`{ "id": "measure-1", "command": "performance.measurements.set", "payload": { "enabled": true } }` enables stage timing; `false` stops it and clears the previous window. The command is idempotent. Measurements are off each time the engine starts. `GET /api/v1/state` always exposes `performanceMeasurements` with `enabled`, `sampleEveryCallbacks: 16` and `window`. The window is `null` before five complete seconds or while collection is off. A complete window carries `durationMs: 5000`, `clients` and `physical`. Each client, identified by `processId` and `driverId`, exposes `hostCallback`, `ringWrite`, `ringWait` and `ringWaitDiscardedBlocks`; the physical side exposes `clientRead`, `routing` and `outputCopy`. Each duration is `null` without observation, or holds `samples`, `meanNs` and `worstNs` in nanoseconds. Ring wait measures publication until a whole matching block is read; partial reads are discarded. The physical buffer handoff does not measure hardware or acoustic latency. This collection adjusts neither buffer nor phase.

Each `virtualDrivers[].clients` entry in `/api/v1/state` and `/api/v1/drivers` also exposes `processCpuPercent` and `processCpuWindowMs`. CPU percentage is Windows process CPU time divided by elapsed time and the number of active logical processors. It is `null` until a second reading is available or when the process cannot be queried; the window is then also `null`. Measurement runs on API requests, outside the audio callback, and cannot break CPU usage down by hosted VST.

Success is acknowledged under the same `id`:

```json
{ "id": "request-42", "success": true, "result": { "accepted": true } }
```

Failure returns a structured error:

```json
{
  "id": "request-42",
  "success": false,
  "error": {
    "code": "UNSUPPORTED_SAMPLE_RATE",
    "message": "The physical driver does not support 88200 Hz",
    "operation": "open",
    "driverId": "physical-driver-stable-id",
    "asioError": -998
  }
}
```

Codes are stable; messages can be localized:

| Code | Meaning |
| --- | --- |
| `INVALID_CONFIGURATION` | Missing fields or malformed configuration |
| `ENDPOINT_UNAVAILABLE` | Endpoint absent from the current inventory, or a virtual port not open by its process (the reason is in the message) |
| `DUPLICATE_CONNECTION` | Two connections have the same source and destination |
| `INVALID_ROUTE_DIRECTION` | Route is not one of the three allowed types |
| `UNSUPPORTED_SAMPLE_RATE` | Selected physical driver does not accept the rate |
| `UNSUPPORTED_BUFFER_SIZE` | Driver refuses the requested frame count |
| `PHYSICAL_DRIVER_OPEN_FAILED` | Physical driver cannot be opened or started |
| `AUDIO_ENGINE_UNAVAILABLE` | Engine or a VASIO client transport is unavailable |
| `INTERNAL_ERROR` | Unclassified error while applying configuration |

## Reconfiguration interruption

While audio is running, cable changes keep the stream active when the driver, clock, sample rate and buffer size stay the same. The engine prepares the graph and publishes it to the audio callback. Removing the last cable leaves the stream `running`. Preparation errors leave the current graph in place.

The ASIO master reserves all advertised input and output channels at startup for live routing. Unrouted outputs remain silent. This can increase processing cost on large interfaces.

Changing devices or formats can interrupt the stream during `reconfiguring`. An `idle` driver is configured without an active stream. After `engine.stop`, the `stopped` state can contain saved routes for `engine.start`. The HTTP/WebSocket server remains available while the engine process lives; closing the Electron window leaves the engine available to clients that depend on its API.

`GET /api/v1/state` also returns `bufferHealth`. It is `null` until the physical ASIO callback completes an observation window in the current running session, and becomes `null` again on stop or reconfiguration. A measured window reports `sampleRate`, `bufferFrames`, `windowDurationMs`, `callbackCount`, `delayedStartCount`, `processingOverrunCount`, `blockPeriodNs`, `worstProcessingNs`, `worstMarginNs`, and `state` (`insufficient`, `healthy`, or `warning`). Durations and margins use nanoseconds; a negative margin means the longest observed processing call exceeded one block period. The warning requires three consecutive windows with at least 1% delayed starts or processing overruns (and at least three incidents), and clears after three incident-free windows. Fewer than 100 callbacks or less than one second of observation is `insufficient`. Delayed callback arrival is a scheduling observation, not proof of an audible dropout. Virtual client transport underruns and overruns remain separate `audio.meter` counters.

## Events

Events have `{ "event": "<name>", "payload": { ... } }` and no `id`.

Events are pushed when the state changes, never resent unchanged. A reply carries its command's `id` and may follow events. The `?events=a,b` parameter subscribes to those events only; `?events=` with no name receives none (replies are still sent); without the parameter, every event is sent. Measurements (`audio.meter`, `clients.activity`, `audio.performance`, `audio.correlation`) are streamed only while subscribed.

| Event | Payload |
| --- | --- |
| `engine.status` | Complete `state`, `physicalDriverId`, `sampleRate`, `bufferFrames`, `lastError` |
| `devices.changed` | `physicalDrivers` and `virtualDrivers` inventories matching `/api/v1/drivers`, sent when their structure changes (client, channels, ASIO driver installed or removed) |
| `clients.activity` | Measurement for each half second of processed audio: `clients[]` with `pid`, `processCpuPercent`, `processCpuWindowMs`, `activity` |
| `audio.performance` | Measurement: `bufferHealth` and `performanceMeasurements`, as in the state, sent when a window changes |
| `pwar.client.status` | PWAR client status |
| `client.routing.changed` | `clientRoutingsRevision`, complete `clientRoutings` and current `clientRoutingErrors`, once per registry change |
| `connection.recovery.changed` | `connectionRecoveryRevision` after a saved `/api/v1/connection-recovery` update; read it again with GET |
| `virtualSoundCard.changed` | Complete virtual sound card state, as in `GET /api/v1/virtual-sound-card`, on each change |
| `diagnostics.entry` | One line added to the engine log, like an entry of `GET /api/v1/diagnostics` |
| `routes.changed` | Complete, confirmed `routes` list |
| `routes.contested` | A pair of points was just created and destroyed at least 3 times in 10 s by at least two origins (a `contestedConnections` entry) with `state: "started"`, then once with `state: "ended"` when the window passes; nothing is blocked |
| `audio.meter` | `endpointId`, `peakDbfs`, `shortTermLufs` (null during its initial 3-second window), `lufsWindowSeconds`, cumulative `underruns` and `overruns` |
| `engine.error` | Structured `code`, `message`, and optional operation, driver, ASIO code |
| `audio.stereoPairs.changed` | `{ "stereoPairs": [...] }`, complete list of open and routed L/R pairs |
| `audio.correlation` | `stereoPairId`, L/R IDs, coefficient in `[-1, 1]` or `null`, and `state` (`measuring`, `no_signal`, `stopped`) |

Meter events for routed endpoints are emitted for each half second of processed audio. The callback signals the measurement: without audio or a subscriber, nothing wakes up. This API publication cadence is independent of display refresh and the LUFS window. `peakDbfs` describes the latest audio block's peak. `shortTermLufs` is BS.1770 K-weighted short-term loudness over a rolling 3-second window; once the window is full, its value is refreshed as signal data arrives. It is `null` during initial fill. `lufsWindowSeconds` reports the window duration. Virtual endpoints report cumulative counters for the corresponding client-ring direction; physical endpoint counters are zero. Events do not carry audio. The real-time callback only copies blocks, and only while a client subscribes to `audio.meter`. The server computes and publishes the measurements on its own thread. A routing change keeps the LUFS window of endpoints that stay connected.

Correlation compares synchronous samples of two client outputs in 100 ms windows, computing a mean-centered, normalized zero-lag coefficient at 10 Hz. Below `-90` dBFS RMS on either channel, `correlation` is `null` and `state` is `no_signal`. Zero means weak correlation, not silence. The coefficient is broadband coherence, not a phase angle in degrees. PCM samples remain in the native callback and never enter the API.

## Routing rules

A route connects individual channels and has `id`, `sourceEndpointId`, `destinationEndpointId`, `gainDb` from -120 to +24, and `mute`. Only these links are allowed:

1. TimoxVasio output to TimoxVasio input.
2. TimoxVasio output to physical ASIO output.
3. Physical ASIO input to TimoxVasio input.

Endpoint IDs must exist and directions must match. Incompatible rates or formats are rejected; no implicit sample-rate conversion is provided. The API reports only client-allocated channels; physical endpoints reflect capabilities discovered after applying the rate.

## Local security and client boundary

The engine does not bind external network interfaces. It accepts local WebSocket connections with no `Origin` header from native clients and from the declared VASIO application origin; other origins are rejected. Control reads inventories, routes, errors, and diagnostics only through the API. Shared-audio-memory structures remain private to engine and DLL.

[Remote access](FONCTIONS.en.md#remote-access) does not change this rule: the web page is served by the Electron application (TCP port 52530), which checks the code and the edit permission before passing a command to the engine.

## Diagnostics and lifecycle

`GET /api/v1/diagnostics?limit=N` returns log level (`info` or `debug`) and recent entries. `limit` defaults to 200 and accepts 1–500. Entries have `timestamp`, `level`, `component`, and `message`.

`PUT /api/v1/diagnostics` accepts exactly `{ "level": "info" }` or `{ "level": "debug" }` and persists it. Logs are written to `%LOCALAPPDATA%\TimoxVasio\logs\engine.log` with four archives. Audio callbacks never write logs. `engine.start` and `engine.stop` control audio without closing the API host; `engine.stop` is refused while a TimoxVasio client is attached.

## Engine clock source

`engine.clockSource.kind` is `asio`, `software`, `wasapiShared` or `wasapiExclusive`. `engine.clockCapabilities` describes supported sample rates and buffer sizes, or is `null` when no clock is configured. `physicalDrivers` lists ASIO drivers and active Windows outputs with a readable format. Selecting an output is explicit and creates no routes. Send the opaque output ID as `physicalDriverId`, the WASAPI mode in `clockSource.kind` and `null` for `sampleRate` and `bufferFrames`. The engine starts even without an attached client.

The WebSocket command `wasapi.output.test` takes `payload.driverId`, the opaque ID of an available WASAPI output in `physicalDrivers`. It plays two notes at −30 dBFS in shared mode over 700 ms, then returns `result.driverId`. Only the listener can confirm audibility. The test creates no bridge or route and leaves volume unchanged.

`configuration.apply.payload.clockSource` is optional: omission preserves the current source inside the transaction checked by `expectedConfigurationRevision`. Legacy persisted configurations without this field retain ASIO mode. Existing fields remain required. Software mode requires `physicalDriverId: null`, integer `sampleRate` between 8000 and 384000 and `bufferFrames` between 16 and 8192. It clocks the graph without a physical device. Routes to unselected hardware stay saved but inactive.

`engine.start`, `engine.stop` and `engine.reset` also apply to the software clock. A clock worker failure stops audio and publishes an error; recovery is explicit. `engine.status` events expose the same source and capabilities as HTTP state.

## Contract 2.0

The `/api/v1` paths and `vasio.api.v1` WebSocket subprotocol remain unchanged. State announces `apiVersion: "2.0"` and the OpenAPI document `info.version: "2.0.0"`. Compared with 1.1:

- removed: `PUT /api/v1/application-instances` and instance numbers, `GET`/`PUT /api/v1/application-profiles`, `virtualDrivers[].clients[].routingInstance`, `virtual:TimoxVasio:app:<exe>…` IDs;
- renamed: `virtualDrivers[].clients[].routingProcessStart` becomes `processStart`;
- changed: saved form `<pid>@<processStart>` of virtual ports, open-port check and `DUPLICATE_CONNECTION` / `ENDPOINT_UNAVAILABLE` errors in `configuration.apply`, optional `processStart` in `client.routing.publish`;
- added: `/api/v1/profiles…`, `defaultClientChannels`, `announcedInputChannels`/`announcedOutputChannels`, `connectionPoints`, `routeHealth`, `nodeHealth`, `graphLoops`, `contestedConnections`, `pendingProfileApplications`, the `routes.contested` event, `cables[]` in `client.routing.publish`, the `PROFILE_*` and `PROPOSAL_STALE` errors.

The `processName` selector of `processLoopback` bridges is still present in this version; it will be replaced by an explicit binding to a process (`processId` + `processCreationTime`).

`configuration.apply.payload.defaultClientChannels` (`{ "inputs": 1..256, "outputs": 1..256 }`, 8/8 by default) sets the channel count announced to every ASIO client without its own setting. It is saved in the engine configuration and exposed by `GET /api/v1/state` as `defaultClientChannels`. Omitted, it is kept; an out-of-range value is refused (`INVALID_CONFIGURATION`). An already open client receives a reset request for its host when its channel count changes.

## WASAPI bridges

WASAPI bridges arrived with contract 1.1. `GET /api/v1/wasapi-devices` refreshes endpoint inventory; state reads use cached inventory. Each endpoint may also publish its optional Windows `containerId`, which groups capture and render endpoints belonging to the same hardware device.

Engines that support per-process app audio copies expose `capabilities.wasapiProcessLoopback: true` in `/api/v1/state`. This optional field lets clients distinguish that feature from other WASAPI functions; if absent, the connected engine does not advertise it.

`GET /api/v1/windows-audio-applications` explicitly refreshes active, single-process Windows playback sessions. It returns the PID, process creation time, image path, display name, output endpoint names and `windowsAudioApplicationInventoryError`. If that field is non-null, enumeration failed; an empty array then does not mean there are no sessions. This inventory describes playback through the Windows shared audio mixer; it does not prove which application API was called. Timox ASIO clients are reported separately in the existing virtual-driver inventory. A process can appear in both inventories.

The optional `?scope=groups` includes inactive sessions and creators of multi-process sessions. The field `active` means at least one session is active. The field `sharedSession` identifies a creator PID that cannot establish exclusive ownership of the audio. Use this mode for selecting executable groups. Use the default query for output redirection. The desktop application lists running executable names without sessions locally. This API does not expose that list.

To hear only the copy, call `PUT /api/v1/windows-audio-applications/original-output` with the inventory’s `processId` and `creationTime` string. Set `silentEndpointId` to an active virtual render endpoint ID from `GET /api/v1/wasapi-devices` whose output is not monitored. Send the same fields with `silentEndpointId` set to `null` to restore the previous preferences. Redirection persists until explicit restoration, including across engine restarts. Use a current instance of the same executable when restoring. Windows may apply the preference to multiple instances. The response includes the active outputs observed for this PID in `observedRenderEndpointIds`. If the old output is still listed, the application may need to reopen playback or switch its own output.

In the graph, a Timox ASIO client is direct membership: the application opened `TimoxVasio.dll` and sends its buffers to the driver. A `processLoopback` bridge is an app audio copy created by Timox: it adds the process's shared audio as a separate source. This copy does not connect the application to the driver, redirect its playback, or prove which audio driver the application selected. The two sources remain distinct even when they refer to the same process.

Each direct ASIO client also exposes `activity`: driver state, callbacks received since the last start, complete block exchanges, exchanged frames and age of the last callback. `available` says whether the driver's shared status could be read; `stable` says whether the counters came from one coherent snapshot. These counters prove callback or block-exchange delivery, not audible signal. In `bufferHealth`, `callbackCount: 0` with state `insufficient` means the selected physical ASIO master sent no callbacks during that window; ASIO clients cannot receive timed blocks then, even if the overall engine state is `running`.

`configuration.apply.payload.wasapiBridges` contains desired configuration: `id`, `kind` (`capture`, `render`, `endpointLoopback`, `processLoopback`), exactly one selector `endpointId` or `defaultRole` (`console`, `multimedia`, `communications`) for endpoint kinds, and optional `enabled` and `bufferDuration100ns`. `processLoopback` accepts `processName` (executable name, the newer persistent selector) or the earlier triplet `processId`, `processCreationTime` and `processImagePath`. Earlier PID configurations remain readable. A name bridge stays saved without a live process and groups the matching process-tree roots under one graph ID; Timox sums their streams into the shared source and re-evaluates the group as processes start and stop. `wasapiBridges[].matchedProcessIds` lists the captured PIDs. The bridge adds an independent graph source from a copy of shared-mode audio produced by the target processes **and their child processes**; original playback continues independently. Routing the copy back to the same output as the original can play it twice. ASIO and WASAPI-exclusive streams are not captured. Omitting the array preserves existing bridges; `[]` removes them. Associated routes must be explicitly removed when deleting a bridge.

State separates `configuredWasapiBridges` from `wasapiBridges`: the latter reports effective format, generation, retry and `health` counters (loss, silence, drift and errors). Graph ports use `wasapi:<id>:input:<channel>` or `wasapi:<id>:output:<channel>`, with channels starting at 1. Configure a bridge before discovering its ports.

`health.controlBacklogUpdates` counts control observations forced after 100 ms of unfinished draining. Cumulative within the current generation, it indicates an observation of a partial processing span, not lost audio. Its absence on an older API 1.1 engine means unavailable, not zero. `correctionPpm` includes the response to FIFO occupancy and does not directly measure hardware clock drift.

This stage supports shared mode, endpoint loopback and per-process loopback of shared playback. It does not provide a native Windows virtual driver or capture exclusive-mode and ASIO streams. See the [ASIO/WASAPI guide](ASIO_WASAPI_GUIDE.en.md) and JSON schema for exact fields and limits.

## Client routing publication

A client that can describe its routing publishes a complete snapshot over the WebSocket with `client.routing.publish` (`clientId`, `processId`, `processName`, `revision`, `sources`, `outputs`, `routes`). The engine accepts it only while that process is attached to TimoxVasio. `processStart` is optional: when present, the `processId` + `processStart` pair must match the attached client; when absent, the engine takes the client attached under that PID. `processName` is display text only and is never checked. `GET /api/v1/state` exposes the snapshots in `clientRoutings`; `client.routing.changed` broadcasts them. Closing the connection removes its snapshot. The envelope must not contain an `id`; publication has no reply. If the client explicitly wants to inspect the state, make one separate `GET /api/v1/state` request. Do not reread automatically or use events as acknowledgements. An envelope containing an `id` is invalid and is rejected without applying the publication.

A client may also declare cables in `cables[]` (`sourceEndpointId`, `destinationEndpointId`, `gainDb`, `mute`). Each becomes an ordinary connection, without owner, in one new configuration revision. A cable already present is ignored; publishing again without a cable does not destroy it (destruction goes through `configuration.apply` or the ended-process rule). If an end is not available now, the whole publication is refused with `ENDPOINT_UNAVAILABLE`: no cable is added and the published routing is not applied.

## Plug-in insert attachment

A client may publish a `displayName` and an `attachment` in `client.routing.publish`. For an insert, it sends only what it alone knows: `kind: "pluginInsert"`, the track (`label`) and `transport: "sharedMemory"`. The publisher must be an attached client.

The engine derives, once at publication, the process that loaded the plug-in (`pluginProcess`, the client's parent) and the host application (`hostApplication`, that process's parent). Each parent must have been created before its child; otherwise its PID was reused. A client not started directly by the plug-in process may name it: `pluginProcess: {processId, processStart}`, with its creation time in FILETIME ticks like `virtualDrivers[].clients[].processStart`. That process must be an ancestor of the client. The engine rejects a client without a running parent, a named process that is absent, reused or not an ancestor, and an absent host (`ATTACHMENT_PROCESS_NOT_RUNNING`). It adds `processName` to both processes.

The engine keeps the client, the plug-in process and the host open, and Windows reports their exit. As soon as one exits, the report is removed, `clientRoutingsRevision` increases and `client.routing.changed` is broadcast. Nothing is rechecked on read. If Windows denies waiting for one of them, for example a host started as administrator, the attachment is accepted with `verified: false`. `pluginFormat` (`vst3`, `au`, `clap`) and `latency` are optional display metadata.

Sources may specify `hostSide: "replacesTrackInput"` and outputs `hostSide: "replacesTrackOutput"`. On either side, `active: false` means the insert uses the DAW track. The patchbay draws an attached client as a circle on its host's band; the band is not a route. Audio routes and the stream format are independent of this report.

### Checking a one-way routing publication

Send one complete `client.routing.publish` without an ID and keep the socket open. If explicitly requested, inspect one `GET /api/v1/state` snapshot for the same `clientId`, `processId`, `processStart` and `revision` in `clientRoutings` or `clientRoutingErrors`. The latter retains the latest identifiable rejection per socket until a successful publication or disconnect. A stale snapshot is not a reason to reread or resend. Events describe actual state changes, not command acknowledgements.

A prepared scsynth reserves 256 inputs and eight outputs. With negotiated `manageInputs`, an empty source list clears the published inputs. An unreserved process needs capacity up to the highest channel across its publishers, with a minimum of one. Compare `publishedInputs`, `missingInputs` and `missingOutputs` against the actual open channels on the same process instance. Check callback progress before activation. A reset request alone does not open host buffers.

### ASIO configuration and activity

In `GET /api/v1/state`, match the accepted revision above to `virtualDrivers[].clients[]` by `pid` and `processStart`. The process-wide `routingConfiguration` is `unpublished` without a report, `published` if any declared channel exceeds announced capacity, and `configured` once capacity covers all publishers’ inputs and outputs, even with audio stopped.

`buffersReady` requires a report and open buffers for all declared channels. See `missingInputs` and `missingOutputs` for gaps. Confirm audio activity separately with a running engine, running client and increasing `activity.callbackCount` on that instance via `clients.activity`. Stopped callbacks do not invalidate configuration. A session without an attached process stays local until startup.
