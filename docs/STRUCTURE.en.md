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

The diagram below locates every memory space in the system, with its
function, its access (who writes, who reads) and its dimensions. The
numeric examples correspond to a stereo application with 256-frame blocks.

![TimoxVasio memory spaces: ASIO buffers and transport block in the application process; control mapping, event and two-ring audio mapping in Windows shared memory; working buffers, planes, compiled graph, meters, physical host and controller state in the engine process; configuration, profile and log files on disk.](images/memory-spaces-en.svg)

| Space | Where | Function | Access | Dimension |
|---|---|---|---|---|
| Virtual driver ASIO buffers | Application process | Double buffer per channel opened by `createBuffers` | Driver thread only, which also calls the application's `bufferSwitch` | channels × 2 × frames × 4 B |
| Transport block | Application process | Interleaved copy between ASIO buffers and rings | Driver thread only | frames × max(in, out channels) × 4 B |
| Control mapping `Local\VASIO-Map-v9-…` | Shared memory | State, format, active channel masks, counters, stage measurements; one per application | DLL and engine write disjoint fields with atomic operations; engine, DLL and tools read | ≈ 2.6 KiB |
| Event `Local\VASIO-Event-v9-…` | Kernel object | Wakes the driver thread after each block | Signalled by the card callback, waited on by the driver thread | Auto-reset |
| Audio mapping `Local\VASIO-Audio-v9-…-<epoch>` | Shared memory | Two rings of 16,384 frames × 256 float32 channels and a measured-block index; one per application and per `createBuffers` | Each ring has one writer and one reader: driver thread and card callback, in one direction then the other | ≈ 34 MB committed; used: active channels × 16,384 frames |
| Per-client working buffers | Engine process | Interleaved copies of the block read and the block to write | Card callback only; allocated off the callback | channels × frames × 4 B per direction |
| Source and destination planes | Engine process | One row of frames per active physical or virtual endpoint | Card callback only | endpoints × frames × 4 B × 2 |
| Physical host | Engine process | float32 conversion planes and the card's ASIO buffers for routed channels | Card callback only | routed channels × frames × 4 B, plus 2 × frames × native size on the card side |
| Compiled graph and `RealtimeCallbackSlot` | Engine process | Compiled, immutable routes; replacement through an atomic pointer | Worker writes, callback reads lock-free | A few tens of bytes per route |
| Meters | Engine process | Peaks per endpoint, stage counter banks, correlation | Callback writes, API threads read at about 2 Hz | endpoints × 4 B + fixed counters |
| Controller state and command queue | Engine process | Snapshot, event history, commands to the worker | Under a mutex: worker writes, HTTP and WebSocket threads read; queue with n producers and one consumer | Bounded by the kept history |
| `configuration.json`, `application-profiles.json`, `logs\engine.log` | `%LOCALAPPDATA%\TimoxVasio` | Configuration, per-executable profiles, log | Worker writes by atomic replacement; engine reads at start; each DLL reads the profiles at initialisation; callbacks never write | A few KiB; log with rotation |

Two rules run through this table. Everything the card callback touches is
allocated before it and never reallocated while it runs; replacements go
through a pointer swap and a wait for quiescence. Each shared ring has a
single writer and a single reader, which removes the need for a lock: each
side only changes its own counter.

## Artifacts and contracts

- Driver DLL: `TimoxVasio.dll`; CMake target: `TimoxVasio`.
- Engine: `TimoxVirtualAsioEngine.exe`; CMake target: `TimoxVirtualAsioEngine`.
- API contract: [API.en.md](API.en.md), [openapi-v1.json](../api/openapi-v1.json), and [schemas/api-v1.json](../api/schemas/api-v1.json).
- Design and acceptance criteria: [256-channel specification](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.en.md).
