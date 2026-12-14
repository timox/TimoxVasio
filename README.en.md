# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio connects audio applications on Windows like patch cables, without adding physical inputs or outputs to your audio interface.**

### Without TimoxVasio · listening to two applications

You play a video in Firefox and music in a separate player. In this setup, Windows mixes both sounds before sending them to your headphones.

```mermaid
flowchart LR
    F["Firefox"] --> W["Windows mixer"]
    M["Music player"] --> W
    W --> H["Headphones"]
```

### With TimoxVasio · make speech clearer without changing the music

TimoxVasio sends a copy of each application’s audio to a separate input in **SCMixer**. You can now adjust the video’s EQ and turn down the music independently.

```mermaid
flowchart LR
    F["Firefox"] --> T["TimoxVasio"]
    M["Music player"] --> T
    T -->|Video| A["SCMixer · EQ"]
    T -->|Music| B["SCMixer · volume"]
    A --> S["Final mix"]
    B --> S
    S --> H["Headphones"]
```

To hear only the final mix, avoid sending the original audio to the same headphones. WASAPI bridges capture audio from Windows applications. ASIO applications can select the TimoxVasio virtual driver directly.

## [TimoxVasio 1.3.10](https://github.com/timox/TimoxVasio/releases/tag/v1.3.10)

Saved connections remain editable when an application releases the driver but stays open. **About** shows the versions shipped with the installer, including engine **1.3.10** and ASIO driver **1.2.8**.

[Download the Windows x64 installer](https://github.com/timox/TimoxVasio/releases/download/v1.3.10/TimoxVasio-1.3.10-Setup.exe)

### Compatible optional applications

| Project | Purpose | Compatibility |
|---|---|---|
| [SCMixer 0.2.7](https://github.com/timox/SCMixer/releases/tag/v0.2.7) | Mix multiple sources, adjust levels and process audio with SuperCollider. | Requires TimoxVasio 1.3.5 or later with API 2.0 and Node.js 22 or later. SuperCollider is bundled. |
| [SC-VST 1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Insert a SuperCollider effect on a track in Renoise or Live. | **Timox SC FX Direct** works without TimoxVasio. For routing between applications, **TimoxVasio SC FX** requires TimoxVasio 1.3.5 or later with API 2.0 and transport v10. |

We recommend **TimoxVasio 1.3.10** for both projects. Both SC-VST effects require a separate installation of SuperCollider 3.14.1 x64.

## Why it exists

I wanted to route Mixxx and Renoise into SuperCollider on Windows, each on its own channels. None of the existing options did what I needed:

- **JACK** was unstable on my setup.
- **ReaRoute** only works while Reaper is running.
- **VB-Audio** tools didn't give me the routing API I needed for this setup.

So I wrote a driver that each application sees as a normal ASIO device, plus an engine that does the routing and can be controlled through an API.

## Use a Windows sound card without a dedicated ASIO driver

1. On first startup without a configuration, the assistant offers the sole ASIO driver directly. If several drivers are available, choose the one connected to your headphones or speakers. Click **Apply configuration** to confirm. For Windows playback choose **Find my Windows output**. Reopen the guide from **Audio setup → Setup assistant**.
2. Choose **Find my Windows output** or **ASIO → TimoxVasio · WASAPI primary bridge**. In **WASAPI**, choose speakers or headphones. *Windows multimedia default* is a hint. If an output is missing, reconnect it and click **Refresh Windows endpoints**.
3. Lower your volume and click **Test sound**. Two soft notes play on this output alone in shared mode. Select **I heard both notes here** if you heard them on the intended device. Otherwise select **Silent or wrong device**, check the Windows volume mixer or try another output. The test leaves routing unchanged and cannot verify exclusive access.
4. Click **Apply configuration**. If connections need transferring, review the warning and use **Back up and apply driver configuration**. The primary bridge provides playback and timing. It needs no additional playback bridge.
5. Select **TimoxVasio** in your ASIO app and connect its channels to the desired outputs in **Routing**. To add a microphone, right-click the graph background and choose **Add Windows audio bridge…**.

The engine waits for your choice on first launch. It remembers that output ID across Windows default changes and never substitutes another output on failure. **Audio setup → Diagnostic** contains audio reset and physical ASIO driver checks.

## How it works

```text
 App A ─┐                                     ┌─► physical ASIO outputs
 App B ─┼─► TimoxVasio.dll ─► Engine (routes) ─┤
 App C ─┘   (virtual ASIO)                     └─◄ physical ASIO inputs
                                ▲
                                │ local REST API
                       TimoxVasio interface
```

[Installation guide](docs/INSTALL.en.md) · [1.3.10 release notes](https://github.com/timox/TimoxVasio/releases/tag/v1.3.10) · [Changelog](CHANGELOG.md)

| Component | File | Role |
|---|---|---|
| Driver | `TimoxVasio.dll` | The virtual ASIO driver that applications load |
| Engine | `TimoxVirtualAsioEngine.exe` | Moves audio between applications and the physical ASIO driver, and applies the routes |
| Interface | Electron app | Sets the master device and routes, and shows levels, diagnostics and logs |

The engine opens the physical ASIO driver you choose and uses its sample rate and buffer size for every application.

## Features

- Up to **256 inputs / 256 outputs** per application
- Channels and connections belong to individual processes. Profiles save a graph and channel counts; applying one requires explicitly choosing running processes and physical devices. Routes are no longer restored by executable name.
- Event-driven engine: driver 1.2.8 reports every ASIO state change, and the engine, WASAPI bridges and interface react to events instead of polling.
- Plug-ins inserted in a host application, such as the [SC-VST](https://github.com/timox/SC-VST) effects, appear as **RELAY** cards attached to the host block.
- **WASAPI** bridges connect Windows audio inputs, outputs and a process's audio to the graph. A signal generator and float32 stereo WAV recording help with checks.
- Level meters for active and routed channels, correlation for L/R stereo pairs, and a **Performance** view for the callback budget and each stage of the audio path
- REST and WebSocket API with an OpenAPI contract, Swagger page and API console built into the interface
- Optional: SSL 12 Direct Control, and PWAR, a relay to Linux PipeWire (alpha)
- Tested with **Ableton Live, Renoise and Mixxx**

Since 1.3.4, routing changes apply immediately, with no **Apply configuration** button, and the PWAR client is configurable. Version 1.3.5 adds manual graph profiles, API contract 2.0, a graph profiler and a PWAR/RTP protocol choice for the network client. See the [changelog](CHANGELOG.md) and the [features guide](docs/FONCTIONS.en.md).

## Not there yet

- The **MIDI** view is available when the engine exposes MIDI routing.
- **Unsigned installer**: Windows SmartScreen may show a warning. Check the download against `SHA256SUMS.txt`.
- **Global matrix view**: hard to read for now. Per-channel matrices can only be opened from a single connection.
- **Hardware coverage**: tested on **one audio interface only (SSL 12)**. Other hardware should work in principle, but this hasn't been checked.
- No latency measurements have been published yet; the [`vasio-bench`](tools/vasio-bench/README.md) tool can take them.

## Install

### Requirements

- **Windows 10 or 11 x64** and **64-bit ASIO applications**. Administrator rights are required to install and register the virtual driver.
- **Microsoft Visual C++ v14 Redistributable (x64)**. Install or update the runtime before running Setup. Driver 1.2.8 loads `MSVCP140.dll`, `VCRUNTIME140.dll` and `VCRUNTIME140_1.dll` when an ASIO application opens it. [Download the x64 runtime from Microsoft](https://aka.ms/vc14/vc_redist.x64.exe).
- **Physical ASIO I/O** requires an audio interface with its manufacturer's x64 ASIO driver installed. For routing between applications only, TimoxVasio also offers a software clock.
- **Optional modules** have their own requirements. SSL 12 Direct Control requires an SSL 12 and the 64-bit FTDI D2XX driver on Windows. PWAR requires a Linux machine running PipeWire and the PWAR relay.

Download the Windows x64 Setup and `SHA256SUMS.txt` from the [latest release](https://github.com/timox/TimoxVasio/releases/latest). The Setup installs the interface, the engine and the ASIO driver. The driver is also published as a separate archive.

1. Close every ASIO application.
2. If Timox VASIO Control 1.2.7 is installed, uninstall it first.
3. Check the Setup against `SHA256SUMS.txt`, then run it. When you upgrade, the modules you already have are preselected.
4. Start TimoxVasio and choose your physical ASIO device as the master.
5. In each application, choose **TimoxVasio** as the ASIO device, then set up the routes in the interface.

## API

[SC-VST — SuperCollider effects and inter-application routing for Windows x64 VST3 hosts](https://github.com/timox/SC-VST)

The engine has a local REST API that lists clients, allocated channels, saved routes and active routes. You can use it to change routing from scripts or other tools.

- [Quick start with PowerShell and Node.js examples](docs/API_QUICKSTART.md)
- [API reference](docs/API.en.md) and [OpenAPI contract](api/openapi-v1.json)
- [Client SDK 1.1 and guided console](examples/sdk-console/README.md) — separate Windows x64 ZIP containing TimoxConsole, HTTP/WebSocket control and shared audio transport.

## Build from source

See the [Windows build guide](docs/COMPILATION.en.md) and [ASIO driver build instructions](docs/BUILD_DRIVERS.en.md).

The [unified build](docs/BUILD_UNIFIED_PREVIEW.md) produces the installer, locally or with the manual GitHub Actions workflow **Installeur Windows (manuel)**. To measure the driver's latency and performance, build the [`vasio-bench`](tools/vasio-bench/README.md) tool (documentation in French).

## Help wanted

What helps most right now is **testing on other hardware**. If you try TimoxVasio with another audio interface, please open an issue whether it works or not. Include:

- the interface and its ASIO driver version
- the sample rate and buffer size
- the applications you connected

Bug reports, routing use cases I haven't thought of, and pull requests are welcome too.

## License

The original code is GPL-3.0-only. The ASIO SDK and third-party dependencies keep their own licenses. See [licensing details](docs/LICENSING.en.md).
