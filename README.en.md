# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio is free and open-source software for audio virtualization and routing on Windows.**

It brings ASIO and WASAPI into a single routing graph, giving you control over individual channels with little added latency.

Its virtual ASIO driver lets several applications share one audio interface and exchange audio in real time.

Its modular architecture also lets you control routing through an API and send audio over the network, including to PipeWire on Linux.

[**Download TimoxVasio 1.17.2 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.17.2/TimoxVasio-1.17.2-Setup.exe) · [Install](#install) · [Illustrated guide](docs/guide-illustre.md) · [Limitations](#known-limitations)

**Linux amd64** · [Set up APT](https://timox.github.io/apt/#stable) · [Receive audio in PipeWire](docs/FONCTIONS.en.md#with-pipewire-on-linux) · [Control the engine from Linux](sdk/client/README.md#linux)

## Key features

- **Multi-client ASIO** lets several applications share one interface.
- **ASIO and WASAPI bridges** connect the two audio systems.
- **Per-channel routing and mixing** let you create separate mixes.
- **Per-application audio capture** isolates sound from a single application.
- **[MIDI routing](docs/MIDI_PATCHBAY.en.md)** connects applications and hardware.
- **[Link Audio](docs/FONCTIONS.en.md#link-audio)** sends and receives audio at each output’s local rate. [Interactive clock and latency diagram in French](docs/horloges.html).
- **Network audio** connects Windows to Linux through [PWAR and PipeWire](docs/FONCTIONS.en.md#with-pipewire-on-linux).
- **[Control API](docs/API_QUICKSTART.en.md) and [C++ SDK](sdk/client/README.md)** let you automate routing.
- **[Browser-based remote control](docs/FONCTIONS.en.md#remote-access)**, off by default.

## Usage

Examples of audio routing between applications

![TimoxVasio](docs/images/timoxvasio-exemple-complet-en.svg)

![TimoxVasio routing graph with the scsynth.exe audio server used by SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Illustrated guide (French)](docs/guide-illustre.md) · [All features](docs/FONCTIONS.en.md)

## Audio channel routing

On Windows, applications use either ASIO or WASAPI, and the two worlds do not talk to each other. On Linux, PipeWire brings everything into one graph. TimoxVasio applies that idea to Windows: a layer receives audio from applications, routes it, then hands it to the devices.

![Audio flow diagram: the Windows ASIO and WASAPI columns go through the TimoxVasio layer, which reaches PipeWire on Linux over the network](docs/images/timoxvasio-circulation-en.svg)

| Component | Role |
|---|---|
| **Audio engine** | Routes and mixes audio and manages devices. |
| **Virtual ASIO driver** | Lets several applications share one audio interface. |
| **Virtual sound card** (optional) | Adds TimoxVasio speakers and a microphone to Windows. |
| **PWAR** (optional, alpha) | Transports audio over the network between two Windows PCs or between Windows and PipeWire on Linux. |
| **Control panel, TimoxConsole, API and SDK** | Let you control the engine and automate routing. |

Other options handle [MIDI](docs/MIDI_PATCHBAY.en.md) and [SSL 12](docs/MODULES.md) hardware settings.

Read more: [architecture](docs/ARCHITECTURE.en.md) · [internals and code status](docs/IMPLEMENTATION.en.md) · [ASIO and WASAPI](docs/ASIO_WASAPI_GUIDE.en.md) · [modules](docs/MODULES.md)

## Motivations

For obscure reasons, I wanted to send audio from Mixxx and Renoise into SuperCollider on Windows, each on its own channels. **JACK** was unstable on my setup, **ReaRoute** requires Reaper to stay open, and **VB-Audio** tools did not give me a routing API. So I wrote a driver that every application sees as a regular ASIO device, and an engine whose routes I control through an API. The routing model is inspired by [PipeWire](https://pipewire.org/) on Linux.

## Related projects

![TimoxVasio ecosystem: SC-DSP feeds SC-VST and SCMixer, SCMixer-Builder compiles a standalone app, TimoxVasio connects software, the sound card, Windows and Linux](docs/images/timoxvasio-ecosysteme-en.svg)

| Goal | Project | Requirements |
|---|---|---|
| Mix several applications and process their tracks | [SCMixer](https://github.com/timox/SCMixer) · [0.2.49 Windows](https://github.com/timox/SCMixer/releases/tag/v0.2.49-windows) · [0.2.44 Linux](https://github.com/timox/SCMixer/releases/tag/v0.2.44-windows-linux) | Node.js ≥ 22. SuperCollider bundled on Windows. TimoxVasio ≥ 1.3.5 to route between applications. |
| Process a track inside a VST3 host | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.7](https://github.com/timox/SC-VST/releases/tag/v1.2.7) | Works without TimoxVasio. |
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.7](https://github.com/timox/SC-VST/releases/tag/v1.2.7) | TimoxVasio ≥ 1.3.5. |
| Look up the effects shared by SCMixer and SC-VST | [SC-DSP](https://github.com/timox/SC-DSP) · [dictionary](https://timox.github.io/sc-dsp/) | Already bundled with both. |
| Compile an SCMixer model into a standalone Windows application (experimental) | [SCMixer-Builder](https://github.com/timox/SCMixer-Builder) | GitHub account with Actions. |

Both SC-VST effects require **SuperCollider 3.14.1 x64**, installed separately.

## Install

Windows 10 or 11 x64, with 64-bit ASIO applications. An assistant helps you choose the output on first launch. [Install guide](docs/INSTALL.en.md) · [Version 1.17.2 and checksums](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) · [Changelog](CHANGELOG.md)

## Known limitations

- You need a physical output for listening. The optional virtual sound card connects Windows applications to the graph.
- After restarting an application, apply the profile again.
- One sample rate and one buffer size for the whole graph, set by the main output. ASIO clients must match the graph format.
- Hardware testing on the **SSL 12** only, with Ableton Live, Renoise and Mixxx. [SSL 12 latency measurements at 48 kHz](https://timox.github.io/timoxvasio/latency/), [method and Windows kit (French)](docs/ssl12-rtl/).
- Binaries are unsigned: SmartScreen may warn.

## API and SDK

For automating routes or writing software that exchanges audio with TimoxVasio. [API](docs/API_QUICKSTART.en.md) · [C++ SDK](sdk/client/README.md) · [TimoxConsole](examples/sdk-console/README.md)

## Build from source

[Building on Windows](docs/COMPILATION.en.md) · [ASIO driver](docs/BUILD_DRIVERS.en.md) · [Installer build](docs/BUILD_UNIFIED_PREVIEW.md)

## Contributing

**Tests on other audio interfaces** help most. [Open an issue](https://github.com/timox/TimoxVasio/issues/new), even if everything works, with the interface model and its ASIO driver version, the sample rate and buffer size, and the connected applications. Bug reports and routing ideas are welcome too.

## License

Original code under GPL-3.0-only. The ASIO SDK and third-party dependencies keep their own licenses. [Details](docs/LICENSING.en.md).
