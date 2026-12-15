# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio is a virtual audio management system for Windows. It frees you from hardware and protocol limits: you connect audio applications to each other and to your devices like patch cables, whatever the number of jacks on your interface and whether those applications use ASIO or WASAPI.**

[**Download TimoxVasio 1.3.12 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/TimoxVasio-1.3.12-Setup.exe) · [Install](#install) · [Illustrated guide](docs/guide-illustre.md) · [Limitations](#known-limitations)

## Concept: virtual audio management system

TimoxVasio is not a single program. It is a set of **several parts** that work together: a driver, an engine, an interface, an API with its SDK, modules and utilities.

On Windows, moving audio around means juggling hardware and protocol limits. The interface has only a few jacks. Its ASIO driver often accepts only one application at a time. Some programs use ASIO, others WASAPI, and each picks its own device. **Instead of working around these limits, TimoxVasio creates an overlay that handles all of them.** Applications talk to the overlay, and only the overlay talks to the hardware.

**Virtual** means: existing without physical substance. Here, channels, connections and audio processing exist in software, with no physical jack or cable. An application can have 16 outputs even if the interface has only two jacks, and audio moves from one application to another without ever touching the interface. Hardware only comes in at the end of the chain, to play the result or capture a microphone.

TimoxVasio **also unifies the Windows audio layers**. An ASIO driver, headphones or a microphone seen through WASAPI, audio captured from a Windows application, and an ASIO application all become nodes of the same graph, with the same channels, the same clock and the same cables. You no longer have to care which API each program uses.

## Implementation

The overlay rests on two pieces: an **engine**, a central program that keeps running, and a **virtual driver**, loaded into each audio application. The engine is controlled through an **API**, used in the same way by the interface, the console, the SDK and your scripts.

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

Each limit is lifted by a specific mechanism:

1. **Only one program talks to the hardware.** The engine opens the interface's ASIO driver, or a Windows output through WASAPI. No application opens it directly, so the "one application per driver" rule no longer applies.
2. **Each application sees an ordinary ASIO device.** `TimoxVasio.dll` is registered in Windows as an ASIO driver. An application that picks it loads it into its own process. The DLL does not touch the hardware: it exchanges audio blocks with the engine through a shared-memory area reserved for that process.
3. **Channels are slots in memory, not jacks.** The engine announces a channel count to each application: 8 inputs and 8 outputs by default, up to 256. That count has nothing to do with the interface's jacks.
4. **ASIO and WASAPI become nodes of the same graph.** The engine translates each protocol into one internal format: blocks of 32-bit floating-point samples. Interface driver, ASIO applications, SDK clients, headphones, microphone or audio captured from a Windows application: each becomes a node with input and output ports. A cable connects an output port to an input port.
5. **One clock drives everything.** A master source sets the pace: the interface's ASIO driver, the main Windows output or, with no interface, a software clock. On each cycle, the engine reads the outputs of every node and copies them to inputs following the cables. The master's sample rate and block size apply to the whole graph. Other Windows devices have their own oscillator: a buffer and an adaptive resampler compensate for their drift, within ±0.2 %.
6. **Everything is controlled through an API.** The engine listens locally, on `127.0.0.1`, over HTTP and WebSocket. The interface has no privileged access: anything it does, a script can do.

**Path of a sound from Renoise to SuperCollider**

1. Renoise fills its output buffer, as with any ASIO driver.
2. The DLL loaded in Renoise copies that block into the engine's shared memory.
3. On the next master-clock cycle, the engine follows the cable "Renoise output 1-2 → SuperCollider input 3-4" and copies the block into SuperCollider's shared memory.
4. The DLL loaded in SuperCollider hands that block to SuperCollider as if it came from an audio interface.

The interface is not involved: it only receives what you cable to it.

## Components

| Part | File | Role | Delivery |
|---|---|---|---|
| **Virtual ASIO driver** (1.2.8) | `TimoxVasio.dll` | Shows up as an ASIO device named **TimoxVasio** in every 64-bit application. It produces no sound itself: it passes audio blocks to the engine. | Setup, or ZIP for manual install |
| **Audio engine** (1.3.12) | `TimoxVirtualAsioEngine.exe` | The core. Opens the real output (the interface's ASIO driver, or a Windows output through WASAPI), provides the clock, applies the routing graph, stores profiles and serves the API. | Setup |
| **Control interface** | Timox VASIO Control | Desktop application: output selection, cable graph, measurements, diagnostics. It starts the engine and talks to it only through the API. | Setup |
| **Local API 2.0** | — | REST and WebSocket on `127.0.0.1`. Anything the interface does, a script can do. | Built into the engine |
| **C++17 SDK 1.1.0 and TimoxConsole** | `TimoxConsole.exe`, sources | Control the engine from a program, or exchange audio with it without going through ASIO. TimoxConsole is a command-line assistant. | Setup option, or separate ZIP |
| **SSL 12 Direct Control** | `TimoxSsl12Module.exe` | Controls the hardware settings of an SSL 12 without SSL 360°. | Setup option |
| **PWAR** (alpha) | `PwarAsioClient.exe` | Sends and receives audio over the network, between two Windows PCs or with PipeWire on Linux. | Setup option |
| **Diagnostic tools** | `vasio-doctor`, `vasio-probe`, `vasio-status`, `vasio-bench` | Inventory of installed ASIO drivers, conformance tests, state readout, latency measurement. | Sources in [`tools/`](tools/), build yourself |

The engine runs without the optional modules. In development and not shipped: a native Windows audio driver ([`native-windows-audio/`](native-windows-audio/README.md)), MIDI routing ([MIDI](docs/MIDI_PATCHBAY.en.md)) and a virtual USB sound card ([`tools/usbip-audio/`](tools/usbip-audio/README.md)).

[Detailed architecture](docs/ARCHITECTURE.en.md) · [Optional modules](docs/MODULES.md) · [Repository layout](docs/STRUCTURE.en.md)

## Implementation status

Each mechanism maps to specific code. The table shows where it lives and what has actually been verified.

| Mechanism | Code | Status |
|---|---|---|
| Virtual ASIO driver | [`src/vasio_driver.cpp`](src/vasio_driver.cpp), [`src/vasio_driver_factory.cpp`](src/vasio_driver_factory.cpp) | Shipped (1.2.8). Tested with Ableton Live, Renoise and Mixxx. The `vasio-probe` live-reconfiguration test has not been re-run since 1.2.1. |
| Shared memory between DLL and engine | [`src/audio_transport.cpp`](src/audio_transport.cpp), [`src/spsc_audio_ring.h`](src/spsc_audio_ring.h) | Shipped, transport v10. One area per client process. |
| Opening the interface's ASIO driver | [`src/physical_asio_host.cpp`](src/physical_asio_host.cpp), [`src/asio_host.cpp`](src/asio_host.cpp) | Shipped. Validated on the SSL 12 only. |
| Routing graph | [`src/routing_graph.cpp`](src/routing_graph.cpp), [`src/audio_routing_runtime.cpp`](src/audio_routing_runtime.cpp), [`src/graph_loops.h`](src/graph_loops.h) | Shipped. Cables apply live, loops are detected. |
| Software clock (no interface) | [`src/software_clock_host.cpp`](src/software_clock_host.cpp) | Implemented. A real path between two ASIO applications succeeded at 48 kHz and 2048 frames. Other formats and long runs still to qualify. |
| Main Windows output (WASAPI) | [`src/wasapi_clock_host.cpp`](src/wasapi_clock_host.cpp) | Shipped with the 1.3.12 assistant. Shared mode by default, exclusive on request. Hardware validation pending. |
| WASAPI bridges and drift compensation | [`src/wasapi_bridge.cpp`](src/wasapi_bridge.cpp), [`src/drift_resampler.cpp`](src/drift_resampler.cpp) | Implemented and unit-tested. Hardware drift qualification in progress. |
| Capturing a Windows application's audio | [`src/wasapi_backend.cpp`](src/wasapi_backend.cpp) | Implemented. Full real-world qualification pending. |
| Local API | [`src/control_api_server.cpp`](src/control_api_server.cpp), [`api/openapi-v1.json`](api/openapi-v1.json) | Shipped, API 2.0. |
| Graph profiles | [`src/profile_graph_store.cpp`](src/profile_graph_store.cpp), [`src/profile_graph_apply.cpp`](src/profile_graph_apply.cpp) | Shipped. Applied manually, node by node. |
| Interface | [`gui/`](gui/README.en.md) (Electron) | Shipped. |
| C++ SDK | [`sdk/client/`](sdk/client/README.md) | Shipped (1.1.0). |
| SSL 12 Direct Control | [`src/ssl12_control.cpp`](src/ssl12_control.cpp), [`src/ssl12_module_main.cpp`](src/ssl12_module_main.cpp) | Optional module, shipped. |
| PWAR | [`pwar/`](pwar/README.md), [`src/pwar_client_supervisor.cpp`](src/pwar_client_supervisor.cpp) | Alpha (0.1.0-alpha.1). |
| MIDI | [`src/midi_patchbay.cpp`](src/midi_patchbay.cpp), [`src/windows_midi_services_backend.cpp`](src/windows_midi_services_backend.cpp) | Code present, disabled in the published build. |
| Native Windows audio driver | [`native-windows-audio/`](native-windows-audio/README.md) | Compiled prototype, unsigned, not shipped. |
| Virtual USB sound card | [`tools/usbip-audio/`](tools/usbip-audio/README.md) | Experiment. |

Tests live in [`tests/`](tests/): C++ unit tests, probes and PowerShell scripts. GitHub Actions builds the engine, the SDK and the installer. [Verification record](docs/TEST_VERIFICATION.en.md).

## Uses

- **Several ASIO applications at once**, each with its own channels (up to 256 inputs and 256 outputs), even if the interface has only two jacks.
- **Connect applications to each other**: Renoise's output into a SuperCollider input, for example.
- **Use an ordinary Windows output** (headphones, speakers) as the main output, without a manufacturer ASIO driver. A microphone or the audio of a Windows application (Firefox…) can also enter the graph: these are **WASAPI bridges**.
- **Check the signal path**: generator, meters, WAV recording, processing time and losses per client.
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
| Mix several applications and process their tracks | [SCMixer](https://github.com/timox/SCMixer) · [0.2.14](https://github.com/timox/SCMixer/releases/tag/v0.2.14) | TimoxVasio ≥ 1.3.5, Node.js ≥ 22. SuperCollider bundled. |
| Process a track inside a VST3 host | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Works without TimoxVasio. |
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5, transport v10. |

Both SC-VST effects require **SuperCollider 3.14.1 x64**, installed separately.

## Install

**Requirements**

- Windows 10 or 11 x64, 64-bit ASIO applications and administrator rights.
- [Microsoft Visual C++ Redistributable v14 x64](https://aka.ms/vc14/vc_redist.x64.exe), required by the driver.
- To go through your interface's ASIO driver: that driver, x64 version. Otherwise, a Windows output is enough.

**Steps**

1. Download the installer and `SHA256SUMS.txt` from the [1.3.12 release page](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12), and check the hash.
2. Close ASIO applications. If **Timox VASIO Control 1.2.7** is installed, uninstall it first.
3. Run the installer. It installs the interface, the engine and the driver, and registers the driver in `C:\Program Files\Steinberg\VirtualASIO\1.2.8\`. Tick the modules you want.
4. On first launch, the assistant asks you to choose the output: your interface's ASIO driver, or a Windows output with a sound test.
5. In each application, choose **TimoxVasio** as the ASIO device, then connect its channels in **Routing**.

[Install guide](docs/INSTALL.en.md) · [First start, step by step](docs/FONCTIONS.en.md) · [Changelog](CHANGELOG.md)

## Known limitations

- You need a real audio output to hear the result. The virtual driver creates no speaker or microphone in Windows.
- A route identifies a process by its PID and start time. After restarting an application, apply the profile again.
- One sample rate and one buffer size for the whole graph, set by the main output. No implicit sample-rate conversion.
- Hardware testing on the **SSL 12** only, with Ableton Live, Renoise and Mixxx. No reference latency measurement published ([`vasio-bench`](tools/vasio-bench/README.md)).
- MIDI disabled in 1.3.12. Binaries are unsigned: SmartScreen may warn.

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
