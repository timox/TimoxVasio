# TimoxVasio internals

[Français](IMPLEMENTATION.md) | **English**

This page covers the components, audio transport, clock and graph, then the status of each part of the code. For an overview, see the [README diagram](../README.en.md#audio-channel-routing).

## Components

| Part | File | Role | Delivery |
|---|---|---|---|
| **Virtual ASIO driver** (1.2.10) | `TimoxVasio.dll` | Shows up as an ASIO device named **TimoxVasio** in every 64-bit application. It produces no sound itself: it passes audio blocks to the engine. | Setup, or ZIP for manual install |
| **Audio engine** (1.17.2) | `TimoxVirtualAsioEngine.exe` | The core. Opens the real output (the interface's ASIO driver, or a Windows output through WASAPI), provides the clock, applies the routing graph, stores profiles and serves the API. | Setup |
| **Control interface** | Timox VASIO Control | Desktop application: output selection, cable graph, measurements, diagnostics. It starts the engine and talks to it only through the API. | Setup |
| **Local API 2.0** | — | REST and WebSocket on `127.0.0.1`. Anything the interface does, a script can do. | Built into the engine |
| **C++17 SDK 1.4.0 and TimoxConsole** | `TimoxConsole.exe`, sources | Control the engine from a program, or exchange audio with it without going through ASIO. TimoxConsole is a command-line assistant. | Setup option, or separate ZIP |
| **SSL 12 Direct Control** | `TimoxSsl12Module.exe` | Controls the hardware settings of an SSL 12 without SSL 360°. | Setup option |
| **PWAR** (alpha) | `PwarAsioClient.exe` | Sends and receives audio over the network, between two Windows PCs or with PipeWire on Linux. | Setup option |
| **Diagnostic tools** | `vasio-doctor`, `vasio-probe`, `vasio-status`, `vasio-bench` | Inventory of installed ASIO drivers, conformance tests, state readout, latency measurement. | Sources in [`tools/`](../tools/), build yourself |

The engine also runs without the optional modules. The [native kernel driver prototype](../native-windows-audio/README.md) stays outside Setup. [MIDI routing](MIDI_PATCHBAY.en.md) is an optional Setup component and requires Windows MIDI Services.

## Implementation

The engine and the driver are written in C++17 for Windows x64. The interface is an Electron and React application.

**Virtual driver.** `TimoxVasio.dll` is a COM server loaded into the application's process. It implements the `IASIO` interface of Steinberg's ASIO SDK. The installer registers it as an ASIO driver from `C:\Program Files\Steinberg\VirtualASIO\1.2.10\`. This versioned folder lets a driver with a different number install while an application still holds the old DLL open.

**Attaching to the engine.** On `init()`, the DLL creates a shared-memory area named after the application's PID (`Local\VASIO-…`) and waits for the engine. The engine writes the channel counts to announce, then raises the `engineAttached` flag. The engine first uses the counts applied to that process, then those remembered for the executable name, then the global `defaultClientChannels` setting (8/8 by default). On `createBuffers()`, the DLL checks the requested channels (bounds, duplicates) and publishes the channels actually opened to the engine.

**Audio transport (v10).** Each area holds two lock-free single-producer, single-consumer rings: `clientToEngine` and `engineToClient`. Each holds 16,384 frames × 256 channels of 32-bit floats, aligned on 64 bytes. Underrun and overrun counters per direction are read by the API. The DLL's callback thread runs at MMCSS "Pro Audio" priority. The ASIO `systemTime` comes from `QueryPerformanceCounter`. If the engine changes sample rate or block size, the DLL sends `kAsioResetRequest` to the application, which then reopens the driver.

**Master clock.** Three classes can drive the graph, one at a time: `PhysicalAsioHost` (the interface driver's `bufferSwitch` callback), `WasapiClockHost` (main Windows output, shared or exclusive mode) and `SoftwareClockHost` (timer-paced MMCSS thread, no interface). The master's callback runs the graph. ASIO clients are never resampled: an application asking for another sample rate is refused.

**Routing graph.** `AudioRoutingRuntime` is built outside real time from validated routes. In the callback, the engine loads the current graph with an atomic read, then copies blocks along the cables, with no lock or allocation. To change cables, the controller builds a new graph on its own thread, publishes it atomically and destroys the old one only after in-flight callbacks finish (`TryHotSwapRoutes`). If the interface, sample rate or opened physical channels change, the engine reopens the interface. Loops are detected. A route identifies a process by its PID and creation time (`processStart`). When the process exits, its routes are destroyed.

**WASAPI bridges.** Each bridge runs in a separate worker: device, PCM conversion, FIFO, resampler, graph. The graph callback never waits for the device. If the FIFO is empty or full, it produces silence or drops frames, and counts them. The resampler is a polyphase FIR filter (256 taps, 2048 phases). Its ratio follows the FIFO fill level, within ±0.2 %, to compensate for drift between oscillators. It also converts 44.1 ↔ 48 kHz. Capturing an application's audio uses `ActivateAudioInterfaceAsync` with `VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK`, which includes child processes.

**API and persistence.** `control_api_server.cpp` listens only on `127.0.0.1`, on a port chosen at startup (`0` for any free port). REST routes are under `/api/v1/`. The `/api/v1/ws` WebSocket carries commands and events. The contract is described in OpenAPI. The engine stores its configuration in `%LOCALAPPDATA%\TimoxVasio\configuration.json` and profiles in `profile-graphs.json`.

**Path of a block from Renoise to SuperCollider**

1. The callback thread of the DLL loaded in Renoise calls `bufferSwitch`. Renoise fills its output buffers, which the DLL copies into `clientToEngine`.
2. On the next master cycle, the engine reads that block, follows the route "Renoise outputs 1-2 → SuperCollider inputs 3-4" and writes it into SuperCollider's `engineToClient`.
3. On SuperCollider's next callback, its DLL copies that block into its ASIO input buffers.

The interface is not involved: it only receives what is cabled to it.

## Code and status

Each mechanism maps to specific code. The table shows where it lives and what has actually been verified.

| Mechanism | Code | Status |
|---|---|---|
| Virtual ASIO driver | [`src/vasio_driver.cpp`](../src/vasio_driver.cpp), [`src/vasio_driver_factory.cpp`](../src/vasio_driver_factory.cpp) | Shipped (1.2.10). Tested with Ableton Live, Renoise and Mixxx in 1.2.9. The `vasio-probe` live-reconfiguration test has not been re-run since 1.2.1. |
| Shared memory between DLL and engine | [`src/audio_transport.cpp`](../src/audio_transport.cpp), [`src/spsc_audio_ring.h`](../src/spsc_audio_ring.h) | Shipped, transport v10. One area per client process. |
| Opening the interface's ASIO driver | [`src/physical_asio_host.cpp`](../src/physical_asio_host.cpp), [`src/asio_host.cpp`](../src/asio_host.cpp) | Shipped. Validated on the SSL 12 only. |
| Routing graph | [`src/routing_graph.cpp`](../src/routing_graph.cpp), [`src/audio_routing_runtime.cpp`](../src/audio_routing_runtime.cpp), [`src/graph_loops.h`](../src/graph_loops.h) | Shipped. Cables apply live, loops are detected. |
| Software clock (no interface) | [`src/software_clock_host.cpp`](../src/software_clock_host.cpp) | Implemented. A real path between two ASIO applications succeeded at 48 kHz and 2048 frames. Other formats and long runs still to qualify. |
| Main Windows output (WASAPI) | [`src/wasapi_clock_host.cpp`](../src/wasapi_clock_host.cpp) | Shipped with the setup assistant. Shared mode by default, exclusive on request. Hardware validation pending. |
| WASAPI bridges and drift compensation | [`src/wasapi_bridge.cpp`](../src/wasapi_bridge.cpp), [`src/drift_resampler.cpp`](../src/drift_resampler.cpp) | Implemented and unit-tested. Hardware drift qualification in progress. |
| Capturing a Windows application's audio | [`src/wasapi_backend.cpp`](../src/wasapi_backend.cpp) | Implemented. Full real-world qualification pending. |
| Local API | [`src/control_api_server.cpp`](../src/control_api_server.cpp), [`api/openapi-v1.json`](../api/openapi-v1.json) | Shipped, API 2.0. |
| Graph profiles | [`src/profile_graph_store.cpp`](../src/profile_graph_store.cpp), [`src/profile_graph_apply.cpp`](../src/profile_graph_apply.cpp) | Shipped. Applied manually, node by node. |
| Interface | [`gui/`](../gui/README.en.md) (Electron) | Shipped. |
| C++ SDK | [`sdk/client/`](../sdk/client/README.md) | Shipped (1.3.0). |
| SSL 12 Direct Control | [`src/ssl12_control.cpp`](../src/ssl12_control.cpp), [`src/ssl12_module_main.cpp`](../src/ssl12_module_main.cpp) | Optional module, shipped. |
| PWAR | [`pwar/`](../pwar/README.md), [`src/pwar_client_supervisor.cpp`](../src/pwar_client_supervisor.cpp) | Alpha (0.1.0-alpha.3). |
| MIDI | [`src/midi_patchbay.cpp`](../src/midi_patchbay.cpp), [`src/windows_midi_services_backend.cpp`](../src/windows_midi_services_backend.cpp) | Optional module `TimoxMidiModule.exe` |
| Native Windows audio driver | [`native-windows-audio/`](../native-windows-audio/README.md) | Compiled prototype, unsigned, not shipped. |
| Virtual Windows sound card | [USB/IP transport](../src/usbip_native_transport.cpp) | Optional in Setup. Stereo playback and microphone through the Windows node. |

Tests live in [`tests/`](../tests/): C++ unit tests, probes and PowerShell scripts. GitHub Actions builds the engine, the SDK and the installer. [Verification record](TEST_VERIFICATION.en.md).

