# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio is a virtual audio management system for Windows. It frees you from hardware and protocol limits: you connect audio applications to each other and to your devices like patch cables, whatever the number of jacks on your interface and whether those applications use ASIO or WASAPI.**

[**Download TimoxVasio 1.16.4 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Install](#install) · [Illustrated guide](docs/guide-illustre.md) · [Limitations](#known-limitations)

**Using SCMixer?** Set **Configure ASIO channels** on `scsynth.exe` once. The engine remembers counts by executable name. Reconnect cables after restarting the application. [Separate Traktor and Renoise clocks](docs/MIDI_PATCHBAY.en.md#groups).

**Windows virtual sound card** · This stable Setup option adds TimoxVasio speakers and a microphone. Listen to an app through headphones or record the graph mix in OBS. [Set up both routes](docs/FONCTIONS.en.md#virtual-sound-card-and-direct-monitoring) · [Timox audio projects](https://timox.github.io/)

## Concept: virtual audio management system

TimoxVasio is not a single program. It is a set of **several parts** that work together: a driver, an engine, an interface, an API with its SDK, modules and utilities.

On Windows, moving audio around means juggling hardware and protocol limits. The interface has only a few jacks. Its ASIO driver often accepts only one application at a time. Some programs use ASIO, others WASAPI, and each picks its own device. **Instead of working around these limits, TimoxVasio creates an overlay that handles all of them.** Applications talk to the overlay, and only the overlay talks to the hardware.

**Virtual** means: existing without physical substance. Here, channels, connections and audio processing exist in software, with no physical jack or cable. An application can have 16 outputs even if the interface has only two jacks, and audio moves from one application to another without ever touching the interface. Hardware only comes in at the end of the chain, to play the result or capture a microphone.

TimoxVasio **also unifies the Windows audio layers**. An ASIO driver, headphones or a microphone seen through WASAPI, audio captured from a Windows application, and an ASIO application all become nodes of the same graph, with the same channels, the same clock and the same cables. You no longer have to care which API each program uses.

## Architecture

TimoxVasio is organized around a central **engine**, `TimoxVirtualAsioEngine.exe`. The other components sit around it:

- **On the application side**, the **virtual driver** `TimoxVasio.dll` is loaded into each ASIO application. Programs written with the **SDK** connect to the engine directly.
- **On the hardware side**, only the engine opens the audio interface (through ASIO) and Windows devices (through WASAPI).
- **On the control side**, the engine exposes a **local API**. The **interface**, **TimoxConsole** and your scripts all go through it.
- **At the edge**, the **optional modules** (SSL 12, PWAR) run in separate processes. The **diagnostic utilities** are independent. The engine runs without them.

Two flows coexist. **Audio** travels between applications and the engine through shared memory, at the pace of the audio clock. **Commands** (create a cable, choose the output, read the state) go through the API, outside real time. The interface does not carry audio: it commands the engine and displays what it measures.

```mermaid
flowchart LR
    subgraph Applications
        A["Renoise, Mixxx,<br/>Ableton…"]
        S["C++ SDK client"]
    end
    subgraph TimoxVasio
        D["Virtual driver<br/>TimoxVasio.dll"]
        E["Engine<br/>TimoxVirtualAsioEngine.exe"]
        API["Local API<br/>HTTP / WebSocket"]
        G["Interface<br/>Timox VASIO Control"]
        M["Optional modules<br/>SSL 12 · PWAR"]
    end
    A <--> D
    D <-->|shared memory| E
    S <-->|shared memory| E
    E <-->|ASIO or WASAPI| C["Audio interface,<br/>headphones, mic"]
    E --- API
    G --> API
    M --- E
```

| Part | File | Role | Delivery |
|---|---|---|---|
| **Virtual ASIO driver** (1.2.9) | `TimoxVasio.dll` | Shows up as an ASIO device named **TimoxVasio** in every 64-bit application. It produces no sound itself: it passes audio blocks to the engine. | Setup, or ZIP for manual install |
| **Audio engine** (1.16.4) | `TimoxVirtualAsioEngine.exe` | The core. Opens the real output (the interface's ASIO driver, or a Windows output through WASAPI), provides the clock, applies the routing graph, stores profiles and serves the API. | Setup |
| **Control interface** | Timox VASIO Control | Desktop application: output selection, cable graph, measurements, diagnostics. It starts the engine and talks to it only through the API. | Setup |
| **Local API 2.0** | — | REST and WebSocket on `127.0.0.1`. Anything the interface does, a script can do. | Built into the engine |
| **C++17 SDK 1.3.0 and TimoxConsole** | `TimoxConsole.exe`, sources | Control the engine from a program, or exchange audio with it without going through ASIO. TimoxConsole is a command-line assistant. | Setup option, or separate ZIP |
| **SSL 12 Direct Control** | `TimoxSsl12Module.exe` | Controls the hardware settings of an SSL 12 without SSL 360°. | Setup option |
| **PWAR** (alpha) | `PwarAsioClient.exe` | Sends and receives audio over the network, between two Windows PCs or with PipeWire on Linux. | Setup option |
| **Diagnostic tools** | `vasio-doctor`, `vasio-probe`, `vasio-status`, `vasio-bench` | Inventory of installed ASIO drivers, conformance tests, state readout, latency measurement. | Sources in [`tools/`](tools/), build yourself |

The engine also runs without the optional modules. The [native kernel driver prototype](native-windows-audio/README.md) stays outside Setup. [MIDI routing](docs/MIDI_PATCHBAY.en.md) is an optional Setup component and requires Windows MIDI Services.

[Detailed architecture](docs/ARCHITECTURE.en.md) · [Optional modules](docs/MODULES.md) · [Repository layout](docs/STRUCTURE.en.md)

## Implementation

The engine and the driver are written in C++17 for Windows x64. The interface is an Electron and React application.

**Virtual driver.** `TimoxVasio.dll` is a COM server loaded into the application's process. It implements the `IASIO` interface of Steinberg's ASIO SDK. The installer registers it as an ASIO driver from `C:\Program Files\Steinberg\VirtualASIO\1.2.9\`. This versioned folder lets a new version install while an application still holds the old DLL open.

**Attaching to the engine.** On `init()`, the DLL creates a shared-memory area named after the application's PID (`Local\VASIO-…`) and waits for the engine. The engine writes the channel counts to announce, then raises the `engineAttached` flag. The count is 8/8 by default (`defaultClientChannels`), or the one from a profile applied to that process. It is never derived from the executable name. On `createBuffers()`, the DLL checks the requested channels (bounds, duplicates) and publishes the channels actually opened to the engine.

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

### Code and status

Each mechanism maps to specific code. The table shows where it lives and what has actually been verified.

| Mechanism | Code | Status |
|---|---|---|
| Virtual ASIO driver | [`src/vasio_driver.cpp`](src/vasio_driver.cpp), [`src/vasio_driver_factory.cpp`](src/vasio_driver_factory.cpp) | Shipped (1.2.9). Tested with Ableton Live, Renoise and Mixxx. The `vasio-probe` live-reconfiguration test has not been re-run since 1.2.1. |
| Shared memory between DLL and engine | [`src/audio_transport.cpp`](src/audio_transport.cpp), [`src/spsc_audio_ring.h`](src/spsc_audio_ring.h) | Shipped, transport v10. One area per client process. |
| Opening the interface's ASIO driver | [`src/physical_asio_host.cpp`](src/physical_asio_host.cpp), [`src/asio_host.cpp`](src/asio_host.cpp) | Shipped. Validated on the SSL 12 only. |
| Routing graph | [`src/routing_graph.cpp`](src/routing_graph.cpp), [`src/audio_routing_runtime.cpp`](src/audio_routing_runtime.cpp), [`src/graph_loops.h`](src/graph_loops.h) | Shipped. Cables apply live, loops are detected. |
| Software clock (no interface) | [`src/software_clock_host.cpp`](src/software_clock_host.cpp) | Implemented. A real path between two ASIO applications succeeded at 48 kHz and 2048 frames. Other formats and long runs still to qualify. |
| Main Windows output (WASAPI) | [`src/wasapi_clock_host.cpp`](src/wasapi_clock_host.cpp) | Shipped with the setup assistant. Shared mode by default, exclusive on request. Hardware validation pending. |
| WASAPI bridges and drift compensation | [`src/wasapi_bridge.cpp`](src/wasapi_bridge.cpp), [`src/drift_resampler.cpp`](src/drift_resampler.cpp) | Implemented and unit-tested. Hardware drift qualification in progress. |
| Capturing a Windows application's audio | [`src/wasapi_backend.cpp`](src/wasapi_backend.cpp) | Implemented. Full real-world qualification pending. |
| Local API | [`src/control_api_server.cpp`](src/control_api_server.cpp), [`api/openapi-v1.json`](api/openapi-v1.json) | Shipped, API 2.0. |
| Graph profiles | [`src/profile_graph_store.cpp`](src/profile_graph_store.cpp), [`src/profile_graph_apply.cpp`](src/profile_graph_apply.cpp) | Shipped. Applied manually, node by node. |
| Interface | [`gui/`](gui/README.en.md) (Electron) | Shipped. |
| C++ SDK | [`sdk/client/`](sdk/client/README.md) | Shipped (1.3.0). |
| SSL 12 Direct Control | [`src/ssl12_control.cpp`](src/ssl12_control.cpp), [`src/ssl12_module_main.cpp`](src/ssl12_module_main.cpp) | Optional module, shipped. |
| PWAR | [`pwar/`](pwar/README.md), [`src/pwar_client_supervisor.cpp`](src/pwar_client_supervisor.cpp) | Alpha (0.1.0-alpha.1). |
| MIDI | [`src/midi_patchbay.cpp`](src/midi_patchbay.cpp), [`src/windows_midi_services_backend.cpp`](src/windows_midi_services_backend.cpp) | Optional module `TimoxMidiModule.exe` |
| Native Windows audio driver | [`native-windows-audio/`](native-windows-audio/README.md) | Compiled prototype, unsigned, not shipped. |
| Virtual Windows sound card | [USB/IP transport](src/usbip_native_transport.cpp) | Optional in Setup. Stereo playback and microphone through the Windows node. |

Tests live in [`tests/`](tests/): C++ unit tests, probes and PowerShell scripts. GitHub Actions builds the engine, the SDK and the installer. [Verification record](docs/TEST_VERIFICATION.en.md).

## Uses

- **Several ASIO applications at once**, each with its own channels (up to 256 inputs and 256 outputs), even if the interface has only two jacks.
- **Connect applications to each other**: Renoise's output into a SuperCollider input, for example.
- **Use an ordinary Windows output** (headphones, speakers) as the main output, without a manufacturer ASIO driver. A microphone or the audio of a Windows application (Firefox…) can also enter the graph: these are **WASAPI bridges**.
- **Check the signal path**: generator, meters, WAV recording, processing time and losses per client.
- **Check one cable in ten seconds** with **Analysis → Signal quality**: peaks, full-scale samples and misses, or delay, gain, distortion and noise with a test signal. [How to use it](docs/FONCTIONS.en.md#check-a-cable-with-signal-quality).
- **Follow a MIDI conversation** across several ports, filter it and record it to CSV, with the optional MIDI module. [MIDI guide](docs/MIDI_PATCHBAY.en.md).
- **Save a wiring** as a profile and apply it again.

Example: I want to process Mixxx and Renoise in SuperCollider, each on its own channels. All three applications choose **TimoxVasio** as their ASIO device. The engine opens the SSL 12. In the interface, I connect Mixxx to SuperCollider inputs 1-2, Renoise to inputs 3-4, and SuperCollider's outputs to the interface.

```mermaid
flowchart LR
    X["Mixxx"] -->|1-2| SC["SuperCollider"]
    R["Renoise"] -->|3-4| SC
    SC --> C["SSL 12"]
```

![TimoxVasio routing graph with the scsynth.exe audio server used by SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Feature guide](docs/FONCTIONS.en.md) · [Illustrated guide](docs/guide-illustre.md)

## Project origin

I wanted to send audio from Mixxx and Renoise into SuperCollider on Windows, each on its own channels. **JACK** was unstable on my setup, **ReaRoute** requires Reaper to stay open, and **VB-Audio** tools did not give me a routing API. So I wrote a driver that every application sees as a regular ASIO device, and an engine whose routes I control through an API. The routing model is inspired by [PipeWire](https://pipewire.org/) on Linux.

## Related projects

| Goal | Project | Requirements |
|---|---|---|
| Mix several applications and process their tracks | [SCMixer](https://github.com/timox/SCMixer) · [0.2.28](https://github.com/timox/SCMixer/releases/tag/v0.2.28-windows) | TimoxVasio ≥ 1.3.5, Node.js ≥ 22. SuperCollider bundled. |
| Process a track inside a VST3 host | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Works without TimoxVasio. |
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5, transport v10. |

Both SC-VST effects require **SuperCollider 3.14.1 x64**, installed separately.

## Install

**Requirements**

- Windows 10 or 11 x64, 64-bit ASIO applications and administrator rights.
- [Microsoft Visual C++ Redistributable v14 x64](https://aka.ms/vc14/vc_redist.x64.exe), required by the driver.
- To go through your interface's ASIO driver: that driver, x64 version. Otherwise, a Windows output is enough.

**Steps**

1. Download the installer and `SHA256SUMS.txt` from the [1.16.4 release page](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4), and check the hash.
2. Close ASIO applications. If **Timox VASIO Control 1.2.7** is installed, uninstall it first.
3. Run the installer. It installs the interface, the engine and the driver, and registers the driver in `C:\Program Files\Steinberg\VirtualASIO\1.2.9\`. Tick the modules you want.
4. On first launch, the assistant asks you to choose the output: your interface's ASIO driver, or a Windows output with a sound test.
5. In each ASIO application, choose **TimoxVasio** as the ASIO device, then connect its channels in **Routing**.

[Install guide](docs/INSTALL.en.md) · [First start, step by step](docs/FONCTIONS.en.md) · [Changelog](CHANGELOG.md)

## Known limitations

- You need a physical output for listening. The optional virtual sound card connects Windows applications to the graph.
- A route identifies a process by its PID and start time. After restarting an application, apply the profile again.
- One sample rate and one buffer size for the whole graph, set by the main output. ASIO clients must match the graph format.
- Hardware testing on the **SSL 12** only, with Ableton Live, Renoise and Mixxx. [SSL 12 latency measurements at 48 kHz](https://timox.github.io/timoxvasio/latency/), [method and Windows kit (French)](docs/ssl12-rtl/).
- Binaries are unsigned: SmartScreen may warn.

## API and SDK

API **2.0** keeps the `/api/v1/` paths. The SDK has its own version number.

```powershell
.\bin\TimoxConsole.exe show devices
.\bin\TimoxConsole.exe setup
```

[API quickstart](docs/API_QUICKSTART.en.md) · [Reference](docs/API.en.md) · [OpenAPI contract](api/openapi-v1.json) · [Client SDK](sdk/client/README.md) · [TimoxConsole](examples/sdk-console/README.md)

## Build from source

[Building on Windows](docs/COMPILATION.en.md) · [ASIO driver](docs/BUILD_DRIVERS.en.md) · [Installer build](docs/BUILD_UNIFIED_PREVIEW.md)

## Contributing

**Tests on other audio interfaces** help most. [Open an issue](https://github.com/timox/TimoxVasio/issues/new), even if everything works, with the interface model and its ASIO driver version, the sample rate and buffer size, and the connected applications. Bug reports and routing ideas are welcome too.

## License

Original code under GPL-3.0-only. The ASIO SDK and third-party dependencies keep their own licenses. [Details](docs/LICENSING.en.md).
