# TimoxVasio engine structure

[Français](STRUCTURE.md) | **English**

## Current architecture

`TimoxVasio.dll` is the only virtual ASIO driver. It advertises 256 inputs and 256 outputs; each client selects its channels with `createBuffers`. The engine identifies clients by PID and maintains a versioned shared mapping for each client.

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

![TimoxVasio memory spaces, numbered 1 to 16: ASIO buffers, transport block and profile in the application process; control mapping, event and audio mapping in Windows shared memory; controller state, working buffers, planes, conversion planes, card ASIO buffers, compiled graph and meters in the engine process; configuration, profiles and log on disk. Each box carries its type, its actors and its dimension.](images/memory-spaces-en.svg)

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
3. **Application profile.** Channel count announced to the host, read once by
   P at DLL initialisation from `application-profiles.json` (15).

Windows shared memory (named sections `Local\VASIO-<kind>-v9-<pid>-<driver>-<creation>`):

4. **Control mapping "Map".** One section per application, for its whole
   session: client state, requested and confirmed format, active channel
   masks, underrun and overrun counters, stage measurements. P and W write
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
   history. Configuration (14) and profiles (15) go through here.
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

14. **`configuration.json`.** Physical driver, rate, block size and routes. W
    writes it through atomic file replacement and reads it at engine start.
    A few KiB.
15. **`application-profiles.json`.** Channels announced per executable. W
    writes it on `PUT /api/v1/application-profiles`; W reads it at start and
    P at each DLL's initialisation (3). A few hundred bytes.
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

## Artifacts and contracts

- Driver DLL: `TimoxVasio.dll`; CMake target: `TimoxVasio`.
- Engine: `TimoxVirtualAsioEngine.exe`; CMake target: `TimoxVirtualAsioEngine`.
- API contract: [API.en.md](API.en.md), [openapi-v1.json](../api/openapi-v1.json), and [schemas/api-v1.json](../api/schemas/api-v1.json).
- Design and acceptance criteria: [256-channel specification](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.en.md).
