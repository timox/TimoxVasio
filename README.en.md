# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio connects audio applications on Windows like patch cables, without adding physical inputs or outputs to your audio interface.**

[**Download TimoxVasio 1.3.12 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/TimoxVasio-1.3.12-Setup.exe) · [Install](#install) · [SDK 1.1.0](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/TimoxVasio-SDK-1.1.0-win-x64.zip) · [Limitations](#known-limitations)

## Features

- **Multi-client ASIO.** Choose the **TimoxVasio** virtual driver in each 64-bit application. In ASIO mode, the engine opens the physical interface and shares its sample rate and buffer size. Each application has its own channels, up to 256 virtual inputs and 256 virtual outputs.
- **WASAPI bridges.** Use Windows headphones or speakers as the main output and clock without a third-party ASIO driver. Add a microphone, another output or a copy of a Windows application's audio to the graph.
- **Routing and profiles.** Connect channels in **Routing**. Changes take effect immediately. Open a cable’s context menu to edit its channel matrix. Save the graph as a profile and assign its nodes to processes and devices when loading it.
- **Measurements and diagnostics.** Check the signal path with a generator, meters, stereo correlation and float32 stereo WAV recording. **Performance** shows processing time, waits and losses. **Audio setup → Diagnostic** provides engine reset and ASIO diagnostics.
- **[Local API 2.0](docs/API.en.md).** Query clients and routes over REST, control the engine and follow events over WebSocket. The interface includes Swagger and an API console.
- **[C++17 SDK 1.1.0](sdk/client/README.md).** Configure the engine with `TimoxVasio::Control` or exchange audio blocks through shared memory with `TimoxVasio::Client` (transport v10). [TimoxConsole](examples/sdk-console/README.md) demonstrates interactive configuration.
- **[Optional modules](docs/MODULES.md).** Control an SSL 12 with **SSL 12 Direct Control**. Exchange audio between two Windows PCs or with PipeWire on Linux using **PWAR** (alpha). Each PWAR module acts as both client and server.

[Feature guide](docs/FONCTIONS.en.md) · [Architecture](docs/ARCHITECTURE.en.md) · [Release files and checksums](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12)

## Which project do I need?

| Goal | Project | Requirements |
|---|---|---|
| Mix several applications, process tracks and monitor a cue mix | [SCMixer](https://github.com/timox/SCMixer) · [0.2.14](https://github.com/timox/SCMixer/releases/tag/v0.2.14) | TimoxVasio ≥ 1.3.5 with API 2.0 and Node.js ≥ 22. SuperCollider is bundled. |
| Process a track inside a VST3 host without external routing | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Works without TimoxVasio. |
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5, API 2.0 and transport v10. The plug-in relay appears under its host in the graph. |

These projects are optional. Both SC-VST effects require a separate installation of **SuperCollider 3.14.1 x64**, even with SCMixer installed. Use **TimoxVasio 1.3.12** for the Windows output assistant.

## Routing example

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

## Why it exists

I wanted to route Mixxx and Renoise into SuperCollider on Windows, each on its own channels. None of the existing options did what I needed:

- **JACK** was unstable on my setup.
- **ReaRoute** only works while Reaper is running.
- **VB-Audio** tools didn't give me the routing API I needed for this setup.

So I wrote a driver that each application sees as a normal ASIO device, plus an engine that does the routing and can be controlled through an API.

## First launch with ASIO or WASAPI

Open **Audio setup → Setup assistant** to return to the first-run guide.

**With a physical ASIO driver**, confirm the suggested driver if it is the only one. If several are listed, select the interface connected to your speakers. Choose a supported sample rate and buffer size, click **Apply configuration**.

**With a Windows output**, follow these steps.

1. Lower the volume and connect the headphones or speakers you want to identify.
2. Choose **Find my Windows output** or **ASIO → TimoxVasio · WASAPI primary bridge**. In **WASAPI**, choose speakers or headphones. *Windows multimedia default* is a hint. If an output is missing, reconnect it and click **Refresh Windows endpoints**.
3. Click **Test sound**. Two soft notes play on this output alone in shared mode. Select **I heard both notes here** if you heard them on the intended device. Otherwise select **Silent or wrong device**, check the Windows volume mixer or try another output. The test leaves routing unchanged and cannot verify exclusive access.
4. Click **Apply configuration**. If connections need transferring, review the warning and use **Back up and apply driver configuration**. The primary bridge provides playback and timing. It needs no additional playback bridge.

**In either case**, select **TimoxVasio** in your ASIO app and connect its channels to the desired outputs in **Routing**. To add a microphone, right-click the graph background and choose **Add Windows audio bridge…**.

The engine waits for your choice on first launch. It remembers that output ID across Windows default changes and never substitutes another output on failure. **Audio setup → Diagnostic** contains audio reset and physical ASIO driver checks.

## Known limitations

- Listening requires a working output. A software clock alone can time audio exchange between applications. The ASIO driver creates no virtual Windows speaker or microphone.
- The sound test checks shared mode. Exclusive access depends on the device, requested format and other applications using it. Process capture requires the engine’s `wasapiProcessLoopback` capability.
- Routes identify processes by PID and start time. After restarting an application, reassign it in a profile. Its executable name alone is insufficient.
- Physical ASIO testing has been limited to the **SSL 12**. Tested applications include Ableton Live, Renoise and Mixxx. No reference latency figures have been published. [Benchmark tool](tools/vasio-bench/README.md).
- The [1.3.12 manifest](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/release-manifest.json) shows **Windows MIDI Services is disabled**. The binaries are unsigned and SmartScreen may display a warning.

## Install

### Requirements

- **Windows 10 or 11 x64** and **64-bit ASIO applications**. Administrator rights are required to install and register the virtual driver.
- **Microsoft Visual C++ v14 Redistributable (x64)**. Install or update the runtime before running Setup. Driver 1.2.8 loads `MSVCP140.dll`, `VCRUNTIME140.dll` and `VCRUNTIME140_1.dll` when an ASIO application opens it. [Download the x64 runtime from Microsoft](https://aka.ms/vc14/vc_redist.x64.exe).
- **Physical ASIO I/O** requires an audio interface with its manufacturer's x64 ASIO driver installed. For routing between applications only, TimoxVasio also offers a software clock.
- **Optional modules** have their own requirements. SSL 12 Direct Control requires an SSL 12 and the 64-bit FTDI D2XX driver on Windows. To [connect two Windows PCs](docs/FONCTIONS.en.md#pwar-between-two-windows-pcs), install **PWAR** on both and enter the other PC’s IP address on each. No separate server is needed.

Download the Windows x64 Setup and `SHA256SUMS.txt` from the [1.3.12 release](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12). The Setup installs the interface, the engine and the ASIO driver. The driver is also published as a separate archive.

1. Close every ASIO application.
2. If Timox VASIO Control 1.2.7 is installed, uninstall it first.
3. Check the Setup against `SHA256SUMS.txt`, then run it. When you upgrade, the modules you already have are preselected.
4. In the assistant, confirm your ASIO interface or test a Windows output before creating the primary WASAPI bridge.
5. In each application, choose **TimoxVasio** as the ASIO device, then set up the routes in the interface.

[Installation guide](docs/INSTALL.en.md) · [Changelog](CHANGELOG.md)

## API, SDK and console

The **1.3.12** interface and engine use ASIO driver **1.2.8**. API **2.0** keeps the `/api/v1/` paths. The SDK has its own version number.

Select **TimoxConsole** in Setup for a guided Start menu shortcut or **C++ client SDK** for sources, examples and documentation. You can select both. With the console installed and the engine running, use these commands from the installation directory or the root of the extracted ZIP.

```powershell
.\bin\TimoxConsole.exe show devices
.\bin\TimoxConsole.exe setup
```

- [Quick start with PowerShell and Node.js examples](docs/API_QUICKSTART.en.md)
- [API reference](docs/API.en.md) and [OpenAPI contract](api/openapi-v1.json)
- [Client SDK 1.1.0 and guided console](examples/sdk-console/README.md) — separate Windows x64 ZIP containing TimoxConsole, HTTP/WebSocket control and shared audio transport.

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
