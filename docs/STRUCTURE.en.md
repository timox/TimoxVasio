# TimoxVasio engine structure

[Français](STRUCTURE.md) | **English**

## Current architecture

`TimoxVasio.dll` is the only virtual ASIO driver. Its capacity is 256 inputs and 256 outputs; it announces to each client the channel count the engine sets for it (global value `defaultClientChannels`, remembered counts by executable name or the node of an applied profile), and each client selects its channels with `createBuffers`. The engine identifies clients by PID and process creation time (`processStart`), never by executable name, and maintains a versioned shared mapping for each client.

```mermaid
flowchart LR
    Host[ASIO applications] --> Driver[TimoxVasio.dll]
    Driver <--> Mapping[Shared audio mapping by PID]
    Mapping <--> Engine[TimoxVirtualAsioEngine.exe]
    Engine <--> Physical[Physical ASIO host]
    Engine <--> API[HTTP and WebSocket API]
    GUI[Timox VASIO Control] <--> API
```

The selected physical ASIO driver provides the clock, sample rate, and buffer size. `PhysicalAsioHost` creates buffers only for physical channels referenced by routes; hardware indices are preserved in the graph.

## Components

The product has three separate components: the virtual ASIO driver `TimoxVasio.dll`, the engine `TimoxVirtualAsioEngine.exe`, and the Electron interface `Timox VASIO Control`. The interface configures the engine through the documented API; audio applications load the ASIO driver.

- `src/vasio_driver.cpp` and `src/audio_transport.cpp`: ASIO contract, client allocation, and shared 256/256 transport.
- `src/vasio_client_manager.cpp`: discovery and snapshots of active clients.
- `src/physical_asio_host.cpp`: enumeration, capabilities after applying the sample rate, routed hardware buffers, and physical callback.
- `src/audio_routing_runtime.cpp` and `src/routing_graph.cpp`: active endpoints and processing for the three link types.
- `src/audio_controller.cpp`: reconfiguration while stopped, hardware validation, and state publication.
- `src/control_api_server.cpp`: inventory, configuration, and HTTP/WebSocket events.
- `gui/electron/` and `gui/src/`: client interface for the documented API.

## Memory spaces

The diagram below locates every memory space in the system. Each box shows
its type (private memory, shared section, kernel object, card driver
buffers, file), the actors that write and read it, and its dimension; the
numbers refer to the details that follow. The numeric examples correspond to
a stereo application with 256-frame blocks.

![TimoxVasio memory spaces, numbered 1 to 16: ASIO buffers, transport block and announced channels in the application process; control mapping, event and audio mapping in Windows shared memory; controller state, working buffers, planes, conversion planes, card ASIO buffers, compiled graph and meters in the engine process; configuration, profile graphs and log on disk. Each box carries its type, its actors and its dimension.](images/memory-spaces-en.svg)

Five actors touch these spaces:

- **C, card callback.** The physical ASIO driver's thread calls
  `bufferSwitch`; `PhysicalAsioHost` converts the card buffers, then
  `AudioRoutingRuntime::Process` reads the rings, applies the graph and
  writes the rings. It is the engine's only real-time code.
- **P, driver thread in the application.** Created by `TimoxVasio.dll` in
  the host process, it waits for the event, copies the input ring into the
  ASIO buffers, calls the application's `bufferSwitch`, then copies the
  outputs back into the ring. The application only works inside that call.
- **W, controller worker.** The `AudioController` thread that applies
  configurations, opens the card, compiles and publishes the graph, and
  writes the files.
- **A, API threads.** The HTTP and WebSocket threads of `ControlApiServer`,
  which read snapshots and meters and put commands on the worker's queue.
- **D, card driver.** The hardware and its driver, which read and fill their
  own ASIO buffers while C works on the other half.

Application process (ASIO host and `TimoxVasio.dll`):

1. **Driver ASIO buffers.** For each channel requested by `createBuffers`,
   two buffers of `bufferFrames` float32 samples, one per channel (planar),
   that P and the application alternate. Only P touches them, since the
   application's `bufferSwitch` runs on that thread. Dimension: channels × 2
   × frames × 4 B, that is 4 KiB for a stereo application.
2. **Transport block.** Interleaved buffer used as a copy between the planar
   ASIO buffers and the interleaved shared rings; this is where the
   transposition happens (see "Interleaved or planar" below). P only.
   Dimension: frames × max(input channels, output channels) × 4 B, that is
   2 KiB for two channels.
3. **Announced channels.** Input and output counts announced to the host,
   read by P from the control mapping (4) at DLL initialisation, then
   compared while streaming: a change stops the driver thread and asks the
   host for a reset. Two integers.

Windows shared memory (named sections `Local\VASIO-<kind>-v10-<pid>-<driver>-<creation>`):

4. **Control mapping "Map".** One section per application, for its whole
   session: client state, requested and confirmed format, announced channel
   counts (written by W before attachment), active channel masks, underrun and overrun counters, stage measurements. P and W write
   disjoint fields with atomic operations; C reads the epoch and the
   attachment on every block, A and read-only tools (`vasio-status`) read
   the state. About 2.6 KiB, one page.
5. **Event "Event".** Auto-reset kernel object. C signals it after placing a
   block in the input ring; P waits on it.
6. **Audio mapping "Audio-…-<epoch>".** One section per application and per
   `createBuffers`; the previous epoch is unmapped once the next is
   published. It holds the active channel tables (2 × 256 × u16), two
   interleaved rings of 16,384 frames × 256 float32 channels (16 MiB each)
   and a measured-block index (16,384 × 40 B = 640 KiB). Each ring has
   exactly one writer and one reader: P writes the application-to-engine
   ring that C reads; C writes the engine-to-application ring that P reads.
   About 34 MB committed per application; only active channels × 16,384
   frames are actually used.

Engine process (`TimoxVirtualAsioEngine.exe`):

7. **Controller state and command queue.** State snapshot, event history and
   the command queue to the worker. Under a mutex: W writes, A reads; the
   queue has n producers (A) and one consumer (W). Bounded by the kept
   history. Configuration (14) and profile graphs (15) go through here.
8. **Working buffers.** Per client, `clientOutput` and `clientInput`:
   interleaved copies of the block read from the ring and of the block to
   write into it. C only; allocated off the callback, never reallocated.
   Dimension: channels × frames × 4 B per direction, that is 2 KiB × 2 for
   two channels.
9. **Source and destination planes.** One row of `bufferFrames` per
   endpoint, physical and active virtual alike, planar: the form on which the
   graph applies gains and sums. C only. Dimension: endpoints × frames × 4 B
   × 2, that is 8 KiB × 2 for two card channels and two application channels
   in each direction.
10. **Conversion planes.** In `PhysicalAsioHost`, one float32 row per routed
    card channel, into and from which C converts the card's native type. C
    only. Dimension: routed channels × frames × 4 B per direction.
11. **Card ASIO buffers.** Allocated by the card driver in its native type,
    two per routed channel. D uses one half while C fills or reads the
    other; the tick swaps them. Dimension: 2 × frames × native size per
    routed channel.
12. **Compiled graph and `RealtimeCallbackSlot`.** Routes compiled into
    {source, destination, linear gain, mute}, immutable after
    `RoutingGraph::Create`. C reads them lock-free; W replaces the whole
    runtime through an atomic pointer, then waits for quiescence before
    destroying the old one. A few tens of bytes per route.
13. **Meters.** Peak per endpoint in an `atomic<float>`, double banks of
    stage counters, correlation sums. C writes; A reads at about 2 Hz.
    Dimension: endpoints × 4 B plus fixed counters.

Disk (`%LOCALAPPDATA%\TimoxVasio`):

14. **`configuration.json`.** Physical driver, rate, block size,
    `defaultClientChannels` and routes (virtual ports as
    `<pid>@<processStart>`). W
    writes it through atomic file replacement and reads it at engine start.
    A few KiB.
15. **`profile-graphs.json`.** Profile-graph catalogue. W writes it on
    `PUT` / `DELETE /api/v1/profiles/{id}`, keeping the previous version in
    `profile-graphs.json.previous`, and reads it for the catalogue and when
    applying a profile. The DLL never reads it. A few KiB. Files from an
    earlier version (`application-profiles.json`, routes without process
    identity) are set aside as `.pre-profile-graphs.bak`.
16. **`logs\engine.log`.** Engine log and four rotated archives. W and A
    write, never C or P; A reads it for `GET /api/v1/diagnostics`.

### Interleaved or planar

Two layouts coexist, and each serves a different need.

- **Planar** (1, 9, 10, 11): one array per channel, frames in sequence. It is
  ASIO's own form, which hands one buffer per channel, and the most efficient
  form for the graph: applying a gain or summing two channels walks one
  contiguous row, and an absent channel costs nothing.
- **Interleaved** (2, 6, 8): the channels of one frame are contiguous
  (`f0c0 f0c1 f1c0 f1c1 …`), with a stride equal to the number of active
  channels. It is the form of the shared rings, for three reasons. A block of
  `bufferFrames` for all channels is a single contiguous region, so one copy
  per block (two at the ring's wrap) instead of one per channel. A single pair
  of write and read counters covers all channels, so an application's
  channels cannot drift relative to one another, and a block is either wholly
  present or absent. The ring capacity does not depend on the channel count:
  16,384 frames whatever the stride, and an application that opens only two
  channels occupies only two channels per frame.

The transport blocks (2) and the working buffers (8) are the two places
where the transposition between these forms happens, once on each side of
the ring, outside any lock.

Two rules run through this map. Everything C touches (6, 8, 9, 10, 11, 12,
13) is allocated before it and never reallocated while it runs; replacements
go through a pointer swap and a wait for quiescence. Each shared ring (6) has
a single writer and a single reader, which removes the need for a lock: each
side only changes its own counter.

## Threads and synchronisation

The diagram below lists the threads of each process and the primitives
through which they synchronise. Arrows go from the side that signals,
writes or publishes to the side that waits or reads.

![TimoxVasio threads and synchronisation: in each application, the host thread, the driver thread and the Windows pool; in the engine, the card callback, the controller worker, client discovery, API threads, per-command tasks and the main thread; between them, Win32 events, lock-free rings and atomics, mutexes, a command queue with futures and polling.](images/threads-sync-en.svg)

Threads in each application (`TimoxVasio.dll`):

- **T1, host thread.** The thread on which the application calls the
  driver's COM methods: `init`, `createBuffers`, `start`, `stop`. It never
  blocks indefinitely on an engine primitive: `init` waits on event S1, which
  the engine signals when it attaches the client (S3), for at most 2.5 s, and
  `start` waits for the audio generation acknowledgement the same way. `stop` sets `running_`,
  signals event S1 to wake T2 and joins it (S11).
- **T2, driver thread.** Created by `start`. On each turn it waits on S1 with
  a 250 ms timeout, checks that the engine is still attached and that the
  format has not changed, then, while a full block is available in the input
  ring (S2), copies into the ASIO buffers, calls the application's
  `bufferSwitch` and publishes the outputs into the output ring. If the
  format changes, it stops on its own.
- **T3, Windows thread pool.** `QueueUserWorkItem` serves two one-off tasks
  that T2 cannot do itself: deliver `kAsioResetRequest` to the host off the
  audio thread, and join T2 after its spontaneous stop to release the COM
  reference it held.

Engine threads (`TimoxVirtualAsioEngine.exe`):

- **E1, main thread.** Starts E3, E2 then E5, prints `api.ready` on standard
  output and waits on the stop event (S9). It then stops the three
  components in reverse order.
- **E2, controller worker.** The only thread allowed to open the card,
  compile the graph, write the files and publish the state. Its loop waits
  with no timeout on `MsgWaitForMultipleObjectsEx`, never on a timer: tasks
  in the S4 queue, a client change signalled by E3, a WASAPI bridge, process
  or session event, a Windows device change, a change of the ASIO drivers in
  the registry, or a message for the ASIO window (some drivers need one). It
  then reconciles routes with the present clients by hot swap. Buffer-health
  and stage-measurement windows are taken at read time: the first read opens
  a window, a read at least 5 s later closes it.
- **E3, client discovery.** Reads the clients at startup, then only when a
  client reports a change (event `Local\VASIO-EngineChange-v9`, signalled by
  the driver on every ASIO state change) or Windows reports that its process
  exited. It then opens the control mapping of new clients, marks them
  attached (S3) and detaches those whose process vanished, whose PID was
  recycled or that released the driver. The list is
  protected by the clients mutex (S8).
- **E4, card callback.** Thread created and paced by the physical ASIO
  driver. It never waits: it reads the available rings (S2), applies the
  graph, writes the rings, signals S1 for each client, drops its
  measurements into atomics (S7) and reads the epoch and attachment in S3.
  It reaches the current runtime through the callback slot (S6).
- **E5, API threads.** A `cpp-httplib` listener thread accepts connections
  and hands them to a pool of at least eight threads. An HTTP request reads
  a snapshot (S5), the meters (S7) or the log. A WebSocket connection
  occupies one pool thread for its whole lifetime: read with a 100 ms
  timeout, state changes sent on every turn, meters every 500 ms, inventory
  when changed, correlation every 100 ms.
- **E6, per-command task.** Each WebSocket command runs in a `std::async` so
  that the connection loop keeps relaying state changes while the command
  waits for the worker through S4 (it polls the future every 10 ms).
- **C, Timox VASIO Control.** A separate process: the Electron main process
  launches the engine, opens a WebSocket connection (S12) to E5 and reopens
  it if it drops; the renderer only talks to main through IPC.

Synchronisation primitives:

- **S1, block event.** Auto-reset kernel object `Local\VASIO-Event-…`. E4
  signals it after writing the input ring; T2 waits on it. E3 also signals
  it when detaching a client, so that T2 wakes up and notices the engine is
  gone.
- **S2, SPSC rings.** Two rings per application in the audio mapping, each
  with a write counter and a read counter changed through `Interlocked`
  operations. One writer and one reader per ring, hence no lock.
- **S3, control mapping.** Shared fields changed through atomic operations:
  T1 publishes the state and requested format, E3 the attachment, E2 the
  confirmed format and the generation acknowledgement, E4 reads the current
  epoch on every block, T1 polls the attachment and the acknowledgement.
- **S4, command queue and future.** `AudioController::Invoke` wraps the task
  in a `packaged_task`, pushes it onto a mutex-protected `deque`, signals an
  auto-reset event, then blocks on the future. E2 drains the queue on each
  wake-up. The caller (E5 or E6) therefore waits for its command to actually
  finish; the controller's `Start` and `Stop` wait the same way on the
  startup event (S10).
- **S5, state mutex.** Protects the state snapshot and the event history: E2
  writes, E5 reads (`Snapshot`, `EventsSince`). Two neighbouring mutexes
  protect the buffer health and the measurement window the same way.
- **S6, callback slot.** `RealtimeCallbackSlot`: an atomic pointer to the
  current runtime and a counter of callbacks in flight. E2 publishes the new
  pointer, then waits for the counter to drop to zero (`Sleep(1)` in a loop)
  before destroying the old runtime; E4 only does an atomic load.
- **S7, measurement atomics.** Peaks per endpoint, card timing counters,
  double banks of stage counters, correlation sums, sample-rate change flag.
  E4 writes; E2 and E5 read or consume. The double banks use a generation
  and an in-flight counter so that E2 can reset a bank without losing a
  write from E4.
- **S8, clients mutex.** Protects E3's client list. Readers (E2, E5) get a
  `shared_ptr` copy to each mapping, which pins its lifetime while a runtime
  or a snapshot is built.
- **S9, stop event.** Manual-reset event signalled by the console handler
  (Ctrl+C, close) or by a stop request received by E5; E1 waits on it.
- **S10, startup event.** Manual-reset event signalled by E2 once its window
  is created and its configuration restored; `AudioController::Start` waits
  on it before returning to E1.
- **S11, `running_` and thread mutex.** In the DLL, an atomic `running_` and a
  mutex protect the creation and joining of T2 from T1 or T3; a
  `thread_local` variable keeps T2 from trying to join itself.
- **S12, WebSocket.** Local connection between Control and E5, with a
  declared subprotocol; commands carry an identifier and are acknowledged
  one by one.

Three rules sum up this diagram. E4 and T2 never take a mutex or wait for
another thread: they only touch atomics, rings and one event. Everything
that changes the configuration goes through E2, serially, through the S4
queue. API threads only block on short mutexes or on the future of a
command they submitted themselves.

## Artifacts and contracts

- Driver DLL: `TimoxVasio.dll`; CMake target: `TimoxVasio`.
- Engine: `TimoxVirtualAsioEngine.exe`; CMake target: `TimoxVirtualAsioEngine`.
- API contract: [API.en.md](API.en.md), [openapi-v1.json](../api/openapi-v1.json), and [schemas/api-v1.json](../api/schemas/api-v1.json).
