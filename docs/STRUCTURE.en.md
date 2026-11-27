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

The diagram below locates every memory space in the system. Each box gives
its function, its access pattern (who writes, who reads) and its dimension;
the numbers refer to the details that follow. The numeric examples
correspond to a stereo application with 256-frame blocks.

![TimoxVasio memory spaces, numbered 1 to 15: ASIO buffers, transport block and profile in the application process; control mapping, event and audio mapping in Windows shared memory; controller state, working buffers, planes, physical host, compiled graph and meters in the engine process; configuration, profiles and log on disk.](images/memory-spaces-en.svg)

Application process (ASIO host and `TimoxVasio.dll`):

1. **Driver ASIO buffers.** For each channel requested by `createBuffers`,
   two buffers of `bufferFrames` float32 samples that hardware and software
   alternate. Only the driver thread touches them, and it also calls the
   application's `bufferSwitch` itself. Dimension: channels × 2 × frames ×
   4 B, that is 4 KiB for a stereo application.
2. **Transport block.** Interleaved buffer used as a copy between the ASIO
   buffers and the shared rings. A single thread, the driver's. Dimension:
   frames × max(input channels, output channels) × 4 B, that is 2 KiB for two
   channels.
3. **Application profile.** Channel count announced to the host, read once by
   the DLL at initialisation from `application-profiles.json` (see 14).

Windows shared memory (named objects `Local\VASIO-<kind>-v9-<pid>-<driver>-<creation>`):

4. **Control mapping "Map".** One per application, for its whole session:
   client state, requested and confirmed format, active channel masks,
   underrun and overrun counters, stage measurements. The DLL and the engine
   each write disjoint fields with atomic operations; the engine, the DLL and
   read-only tools (`vasio-status`) read it. About 2.6 KiB, one page.
5. **Event "Event".** Auto-reset kernel object. The card callback signals it
   after placing a block in the input ring; the driver thread waits on it.
6. **Audio mapping "Audio-…-<epoch>".** One per application and per
   `createBuffers`; the previous epoch is unmapped once the next is published.
   It holds the active channel tables (2 × 256 × u16), two rings of 16,384
   frames × 256 float32 channels (16 MiB each) and a measured-block index
   (16,384 × 40 B = 640 KiB). Each ring has exactly one writer and one reader:
   the driver thread writes the application-to-engine ring that the card
   callback reads, and the reverse for the engine-to-application ring. About
   34 MB committed per application; only active channels × 16,384 frames are
   actually used.

Engine process (`TimoxVirtualAsioEngine.exe`):

7. **Controller state and command queue.** State snapshot, event history and
   the command queue to the worker. Under a mutex: the worker writes, HTTP and
   WebSocket threads read; the queue has n producers (API) and one consumer
   (worker). Bounded by the kept history. Configuration (13) and profiles (14)
   go through here.
8. **Working buffers.** Per client, `clientOutput` and `clientInput`:
   interleaved copies of the block read from the ring and of the block to
   write into it. Card callback only; allocated off the callback, never
   reallocated. Dimension: channels × frames × 4 B per direction, that is
   2 KiB × 2 for two channels.
9. **Source and destination planes.** One row of `bufferFrames` per endpoint,
   physical and active virtual alike, planar. Card callback only. Dimension:
   endpoints × frames × 4 B × 2, that is 8 KiB × 2 for two card channels and
   two application channels in each direction.
10. **Physical host.** float32 conversion planes for the routed channels, and
    the card's ASIO buffers, allocated by its driver in its native type. Card
    callback only. Dimension: routed channels × frames × 4 B per direction,
    plus 2 × frames × native size per channel on the card side.
11. **Compiled graph and `RealtimeCallbackSlot`.** Routes compiled into
    {source, destination, linear gain, mute}, immutable after
    `RoutingGraph::Create`. The callback reads them lock-free; the worker
    replaces the whole runtime through an atomic pointer, then waits for
    quiescence before destroying the old one. A few tens of bytes per route.
12. **Meters.** Peak per endpoint in an `atomic<float>`, double banks of
    stage counters, correlation sums. The callback writes; API threads read at
    about 2 Hz. Dimension: endpoints × 4 B plus fixed counters.

Disk (`%LOCALAPPDATA%\TimoxVasio`):

13. **`configuration.json`.** Physical driver, rate, block size and routes.
    Written by the worker through atomic file replacement, read at engine
    start. A few KiB.
14. **`application-profiles.json`.** Channels announced per executable.
    Written by the worker on `PUT /api/v1/application-profiles`, read by the
    engine at start and by each DLL at initialisation (3). A few hundred bytes.
15. **`logs\engine.log`.** Engine log and four rotated archives. Written by
    control and API threads, never by an audio callback; read by
    `GET /api/v1/diagnostics`.

Two rules run through this map. Everything the card callback touches (1, 2,
6, 8, 9, 10, 11) is allocated before it and never reallocated while it runs;
replacements go through a pointer swap and a wait for quiescence. Each shared
ring (6) has a single writer and a single reader, which removes the need for
a lock: each side only changes its own counter.

## Artifacts and contracts

- Driver DLL: `TimoxVasio.dll`; CMake target: `TimoxVasio`.
- Engine: `TimoxVirtualAsioEngine.exe`; CMake target: `TimoxVirtualAsioEngine`.
- API contract: [API.en.md](API.en.md), [openapi-v1.json](../api/openapi-v1.json), and [schemas/api-v1.json](../api/schemas/api-v1.json).
- Design and acceptance criteria: [256-channel specification](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.en.md).
