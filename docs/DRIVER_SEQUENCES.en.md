# TimoxVasio driver sequences

[Français](DRIVER_SEQUENCES.md) | **English**

This page describes observable exchanges among the ASIO host, DLL, API, engine, and physical driver. GitHub can render the Mermaid diagrams directly. They distinguish the channel count advertised to a host from the channels actually allocated and transported.

## 1. ASIO discovery and allocation

The host loads the driver registered under the stable name `TimoxVasio`, queries its capabilities, then selects the channels to open. The announced channel count comes from the engine: it writes it into the control mapping before attaching the client, and the DLL reads it on attachment. No executable name is involved.

```mermaid
sequenceDiagram
    autonumber
    participant H as ASIO host
    participant D as TimoxVasio.dll / IASIO
    participant M as TimoxVasio engine

    H->>D: Create TimoxVasio COM instance
    H->>D: init(systemHandle)
    D->>M: Control mapping created, wait for attachment
    M->>D: Announced counts written, then engineAttached = 1
    D->>D: Read the announced counts
    D-->>H: ASIOTrue (metadata, no audio stream)
    H->>D: getChannels()
    D-->>H: inputCount, outputCount announced by the engine
    loop For each channel requested by the host
        H->>D: getChannelInfo(direction, zero-based channel)
        D-->>H: Channel name, direction, format, and state
    end
    H->>D: createBuffers(sparse list, frames, callbacks)
    D->>D: Validate count, bounds, duplicates, and size
    D->>M: Attach transport and publish active channels
    M-->>D: Confirm client mapping
    D-->>H: ASE_OK or ASIO error
```

`init` lets the host request driver metadata even when the audio engine has not started. Buffer creation, however, requires the engine's transport and clock. Metadata probes alone therefore do not establish that audio streaming works.

Bounds are directional. With an input count of 255, valid indices are 0–254; index 255 is rejected for that direction. Output counts are checked separately. Requests may be sparse, but an out-of-range or duplicate channel in the same direction is rejected.

## 2. Channel count announced by the engine

Without an applied profile, the engine announces to every client the global value `defaultClientChannels` (8/8 by default, 1 to 256), set by `configuration.apply` and saved in `configuration.json`. A profile applied by hand imposes its node's channel counts on a bound process, designated by `pid` and `processStart`; this setting lasts as long as that process lives, even when it recreates the driver. If an announced count changes while the host is streaming, the DLL stops its thread and asks the host once for a reset (`kAsioResetRequest`); the host then calls `init` and `getChannels` again. Without an attached engine, the DLL keeps 256/256.

```mermaid
sequenceDiagram
    autonumber
    participant U as API client / Timox VASIO Control
    participant A as Local HTTP / WebSocket API
    participant C as AudioController / VasioClientManager
    participant D as TimoxVasio instance (in the host)
    participant H as ASIO host

    U->>A: configuration.apply {defaultClientChannels}
    A->>C: Validate 1..256, save
    C->>D: Announced counts of clients without their own setting
    U->>A: POST /api/v1/profiles/{id}/apply {bindings}
    A->>C: Check bindings, name, channels, ends
    C-->>A: 409 PROFILE_ADAPTATION_REQUIRED + proposalId
    A-->>U: Current and imposed counts per node
    U->>A: Same request + acceptProposalId
    A->>C: Impose the node's counts on the bound process
    C->>D: Node's announced counts
    D->>H: kAsioResetRequest (if the host is streaming)
    H->>D: init, getChannels, createBuffers
    C->>C: Channels open: create the profile's connections
```

The API and its normative OpenAPI schemas are described in [API.en.md](API.en.md) and [`openapi-v1.json`](../api/openapi-v1.json). Former per-executable profiles (`application-profiles.json`) are no longer read: the engine renames them `application-profiles.json.pre-profile-graphs.bak` at startup.

## 3. Audio transport and routing

After ASIO allocation, each application's callbacks exchange samples with its shared ring. The physical driver's callback sets the processing cadence; the engine then applies the current graph.

```mermaid
sequenceDiagram
    autonumber
    participant P as Physical ASIO callback
    participant E as Engine / RoutingGraph
    participant RA as Shared ring A
    participant DA as TimoxVasio instance A
    participant A as Application A / ASIO callback
    participant RB as Shared ring B
    participant DB as TimoxVasio instance B
    participant B as Application B / ASIO callback

    P->>E: Physical callback (frames, inputs)
    E->>RA: Read available A output block
    E->>RB: Read available B output block
    E->>E: Apply routes, gains, and mute
    E->>P: Write routed physical outputs
    E->>RA: Publish routed virtual inputs
    E->>DA: Signal ready input block
    DA->>A: Call bufferSwitch / bufferSwitchTimeInfo
    A->>DA: Read inputs and produce outputs in ASIO buffers
    DA->>RA: Publish A outputs for a later engine callback
    E->>RB: Publish routed virtual inputs
    E->>DB: Signal ready input block
    DB->>B: Call bufferSwitch / bufferSwitchTimeInfo
    B->>DB: Read inputs and produce outputs in ASIO buffers
    DB->>RB: Publish B outputs for a later engine callback
```

On each physical callback, the engine reads available client output blocks, applies the graph, fills physical outputs, writes virtual inputs into the mappings, and wakes client callbacks. A client callback reads its ASIO inputs, lets the application produce outputs, then publishes them for a later engine callback. Callbacks do not communicate directly between applications; they pass through the engine and graph. The engine processes active channels declared at allocation.

### Timeline of one clock cycle

The diagram below places the same steps on the time axis, for a block of
256 frames at 48 kHz, that is 5.33 ms between two card ticks. It follows a
single block, noted `k`, from the application to the card.

![Timeline of one clock cycle: at tick k, the engine callback reads the applications' output rings, applies the graph, writes the card outputs, writes the input rings and signals the applications; the TimoxVasio driver copies the ring into the ASIO buffers, calls bufferSwitch, copies the outputs back into the ring; the produced block is read by the engine at the next tick.](images/asio-clock-cycle-en.svg)

How to read it:

1. **Tick.** The physical card has finished playing one half of its buffers
   and calls `bufferSwitch` naming the other half. That is the system's only
   cadence: neither the engine nor the applications have a clock of their
   own.
2. **Engine callback, steps ① to ④.** On the card thread, the engine reads
   from each application's output ring the block produced during the
   previous cycle, applies the graph (gain, mute, sum), copies the physical
   destinations into the buffer half the card just released, writes the
   virtual destinations into each application's input ring and signals its
   driver. The whole takes a few tens of microseconds.
3. **TimoxVasio driver, steps ① to ③.** In the application's process, the
   driver thread was waiting for that signal. It copies the block from the
   input ring into the ASIO input buffers, calls the application's
   `bufferSwitch` with the index of the current half, then copies the ASIO
   output buffers into the output ring and flips the index.
4. **Wait.** Block `k` stays in the output ring until tick `k+1`, where the
   engine reads it and writes it into the card; the card plays it during
   cycle `k+1`. There is therefore one block of latency per direction, and it
   is constant.
5. **Overrun.** If the application has not returned its block before tick
   `k+1`, the engine reads zeros, increments the underrun counter and carries
   on: the other applications and the card are not interrupted.

An ASIO channel is not a queue: it is a pair of fixed-size buffers per
channel, created by `createBuffers`, of which the hardware uses one half while
the software fills the other. The queue is TimoxVasio's shared ring: a
circular buffer in shared memory holding 16,384 frames, interleaved over the
channels actually opened, with a write counter and a read counter whose
position is taken modulo the capacity. There is no allocation and no lock:
each side only writes its own counter, and the underrun and overrun counters
published by the API measure the mismatches.

Announced counts do not resize the rings: each client keeps transport capacity for up to 256 channels per direction. They only limit what the application can discover and allocate. Thus two applications with different announced counts can communicate through common channels made active and connected by API routes.

## 4. Sequence relevant to a Mixxx PR

Announcing 255 channels to Mixxx (global value or a profile applied to its process) works around the problem; it does not prove that Mixxx can represent 256. TimoxVasio no longer applies a particular value based on the name `mixxx.exe`. The examined stable version receives a count from ASIO/PortAudio, converts it to its `ChannelCount` type, then filters invalid values during inventory. At 256, the 8-bit type observed in that revision produces the invalid sentinel value 0.

```mermaid
sequenceDiagram
    autonumber
    participant T as TimoxVasio
    participant PA as PortAudio ASIO
    participant SD as SoundDevicePortAudio
    participant CC as mixxx::audio::ChannelCount
    participant SM as SoundManager

    T-->>PA: ASIO getChannels = 256/256
    PA-->>SD: maxInputChannels/maxOutputChannels = 256
    SD->>CC: Construct ChannelCount from int(256)
    Note over CC: In examined stable revision: uint8_t max=255
    CC-->>SD: Invalid value (0)
    SD->>SM: Publish converted capabilities
    SM->>SM: Discard device without valid capability
```

This diagram describes the path observed in the Mixxx commit identified in the [compatibility note](mixxx-256-channel-compatibility.en.md). For a Mixxx PR, include the exact commit, source lines for the type and conversion, the PortAudio trace receiving 256, and a focused test covering 255, 256, and the higher capability being rejected or represented. A general fix must preserve 256 through the type and discovery/selection/allocation paths; announcing 255 channels on the TimoxVasio side is a workaround for the stable version, not proof of Mixxx compliance with 256 channels.

## 5. Index conventions

```mermaid
flowchart LR
    subgraph ASIO[Count returned by getChannels]
        C255["255 channels<br/>indices 0 … 254"]
        C256["256 channels<br/>indices 0 … 255"]
    end
    subgraph API[API endpoint numbering]
        A1["First channel: 1"]
        A256["Channel 256: 256"]
    end
    C255 -->|index 0 becomes API channel 1| A1
    C256 -->|index 255 becomes API channel 256| A256
```

ASIO `channelNum` is zero-based; endpoint identifiers published by the API use one-based channel numbers. The mapping preserves channel identity and does not imply that index 255 exists for a client to which the engine announces 255 channels.

## 6. Startup and shutdown

The two diagrams below place the startup and shutdown sequences on one
lifeline per thread. The threads are those of the "Threads and
synchronisation" diagram in [STRUCTURE.en.md](STRUCTURE.en.md): E1 to E5
in the engine, T1 and T2 in the application, Control apart. Primitives S1
to S12 are described there.

![Startup sequence: Control launches the engine; the main thread starts discovery, the worker (ASIO window, configuration, card) and the API, prints api.ready; Control connects over WebSocket; an application initialises the DLL, is attached by discovery, creates its buffers, the worker reconciles and acknowledges, the application starts and the card callback paces the driver.](images/startup-sequence-en.svg)

### Startup

1. **Control launches the engine.** At startup, the Electron main process
   first tries to attach to an engine already running on the known port;
   otherwise it launches `TimoxVirtualAsioEngine.exe` as a detached process
   with a hidden window and reads its standard output.
2. **Log and discovery.** The engine's main thread initialises the
   `engine.log` log, then `VasioClientManager::Start` creates the discovery
   thread, which enumerates processes every 250 ms.
3. **Controller.** `AudioController::Start` creates the worker thread and
   waits for its startup event (S10). The worker creates the ASIO message
   window, instantiates the physical host, renames a former
   `application-profiles.json` to `.pre-profile-graphs.bak` without reading
   it, then loads `configuration.json`: it sets aside routes without process
   identity (copy `.pre-profile-graphs.bak` first), destroys those of an
   ended process, announces `defaultClientChannels` and, if a configuration
   exists, reopens the card with the same sequence as a
   `configuration.apply` (`stopped` without routes, `running` with routes).
   An unreadable configuration or a missing card leave the engine `stopped`
   with `lastError`.
4. **API.** `ControlApiServer::Start` reads the OpenAPI documents,
   enumerates the ASIO drivers without opening them, binds `127.0.0.1` to
   the requested port (52525, or a free port) and starts the listener
   thread.
5. **Ready.** The main thread prints `{"event":"api.ready","port":N}` on
   standard output, installs the console handler and waits on the stop
   event (S9). Any error before that point stops the components already
   started and exits with a non-zero code.
6. **Control connection.** Control reads `api.ready`, opens the WebSocket
   with the `vasio.api.v1` subprotocol and immediately receives
   `engine.status`, `devices.changed` and `audio.stereoPairs.changed`, then
   state changes on every read turn and meters every 500 ms.
7. **DLL initialisation.** The host instantiates the COM driver and calls
   `init`. The DLL creates the control mapping and the event, publishes the
   `Initialized` state and the requested format, then polls the engine
   attachment every 10 ms for at most 2.5 s. Without an engine, `init` still
   returns `ASIOTrue` to stay enumerable; `createBuffers` will refuse.
8. **Attachment.** On the next scan, discovery opens the new process's
   mapping, writes the preferred rate, block size and announced channel
   counts into it, then `engineAttached = 1`. `init` returns with the engine's rate.
9. **Buffers.** The host reads the channels announced by the engine and
   calls `createBuffers`: the DLL allocates its buffers,
   publishes a new audio epoch (section `Audio-…-<epoch>`) and the
   `BuffersReady` state.
10. **Reconciliation.** The worker, on its 250 ms turn, sees the new
    generation: it builds the runtime, hot-swaps it (S6) or, if the card is
    not started yet, opens and starts it, then acknowledges the generation
    with the confirmed rate and block (`AckAudioGeneration`). The API
    publishes `engine.status` and `devices.changed`.
11. **Application start.** `start` waits for that acknowledgement for at most
    2.5 s, creates the driver thread and publishes `Running`. From then on
    the card callback writes the input ring and signals S1 on every block;
    the driver thread calls the application's `bufferSwitch` and publishes
    the outputs.

![Shutdown sequences: an application closes, audio stop on request refused while a client is attached, Control closes and leaves the engine running, and the engine process stops from the console, closing the API, the controller, the card and detaching the clients.](images/shutdown-sequence-en.svg)

### Shutdown

The four stops are independent; none triggers the others.

12. **An application closes.** `stop` sets `running_`, signals S1 and joins
    the driver thread, then publishes `Stopped`. `disposeBuffers` retires
    the audio epoch. Destroying the COM object publishes `Detached`. If the
    format changes while the application runs, the driver thread stops on
    its own and the Windows pool delivers `kAsioResetRequest` to the host.
13. **Detachment.** On the next scan, discovery no longer finds the DLL in
    the process (or the process is gone): it writes `engineAttached = 0`,
    signals S1 and removes the client. The worker reconciles and recompiles
    the graph without its routes. If Windows confirms that the process
    ended, its connections are destroyed and logged; if it still runs (only
    the driver closed), they stay in `configuredRoutes`, waiting.
14. **Audio stop on request.** `engine.stop` is refused with
    `ENGINE_CLIENTS_CONNECTED` while a client is attached. Otherwise the
    worker goes `reconfiguring`, removes the runtime from the slot, stops
    the card, waits for the callback to go quiescent, closes the card and
    publishes `stopped`. The configuration is kept; `engine.start`
    reapplies it.
15. **Control closes.** `before-quit` closes the WebSocket and detaches the
    engine process's pipes (`unref`) without stopping it. The engine keeps
    serving the API and the applications; the next Control attaches to it
    (step 1).
16. **Engine process stop.** There is no API command to stop the process:
    only Ctrl+C, Ctrl+Break, closing the console and Windows shutdown
    signal S9. The main thread then stops the API (connections closed,
    listener joined; Control receives `disconnect`), the controller (worker
    woken through S4, runtime removed, card stopped and closed, window
    destroyed, thread joined), then discovery (thread joined,
    `engineAttached = 0` and S1 for every client, so that their driver
    thread notices the detachment and stops). It logs "Engine process
    stopped" and exits.
