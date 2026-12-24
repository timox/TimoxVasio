# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio sends audio from one application to another on Windows.**

![Audio from Firefox, Renoise and Mixxx goes through TimoxVasio to three separate Ableton Live tracks, then the Live mix goes to the sound card and speakers](docs/images/timoxvasio-usage-en.svg)

[**Download TimoxVasio 1.16.4 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Install](#install) · [Illustrated guide](docs/guide-illustre.md) · [Limitations](#known-limitations)

**Linux amd64** · [Set up APT unstable](https://timox.github.io/apt/#unstable) · [Receive audio in PipeWire](docs/FONCTIONS.en.md#with-pipewire-on-linux) · [Control the engine from Linux](sdk/client/README.md#linux)

## Usage

An audio interface often accepts only one ASIO application at a time, and Windows has no simple way to send audio from one application to another. TimoxVasio removes both limits.

- **Play with two applications**: Mixxx and Renoise each open the virtual driver, and the engine mixes their outputs to the same speakers.
- **Sample what plays in the browser**: the Firefox capture feeds an Ableton Live track.
- **Stream your set**: the mix goes into the virtual microphone that OBS receives.
- **Compose without an audio interface**: Renoise plays through the laptop headphones, using the Windows output.
- **Play across two computers**: PWAR brings audio from a Linux PC into the mix on the Windows PC, over the network.

![TimoxVasio routing graph with the scsynth.exe audio server used by SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Illustrated guide (French)](docs/guide-illustre.md) · [All features](docs/FONCTIONS.en.md)

## Full example

![On the Windows PC, TimoxVasio connects Firefox, Renoise, Mixxx, Ableton Live, SCMixer, a synth and the sound card. On the Linux PC, the PWAR relay hands the mix to PipeWire, which passes it to the Linux version of SCMixer](docs/images/timoxvasio-exemple-complet-en.svg)

- Firefox audio is a copy. Firefox keeps playing in Windows: if Live sends its track to the same speakers, you hear it twice.
- In Live, each track must go out on its own channels. Otherwise SCMixer receives audio that is already mixed.
- [MIDI](docs/MIDI_PATCHBAY.en.md) and PWAR (alpha) are installer options.

**What runs on Linux**

| Component | Windows | Linux |
|---|---|---|
| Engine, ASIO driver, interface, MIDI | Yes | No. PipeWire connects the applications. |
| PWAR | Optional module | Relay for PipeWire, `timoxvasio-pwar` package, unstable channel |
| TimoxConsole and C++ SDK | Control; the SDK also exchanges audio | Control only, through an SSH tunnel to the Windows PC, `timoxvasio-sdk` package, unstable channel |
| SCMixer | Installer | Experimental PipeWire version, `scmixer` package, stable channel |

[Install these packages with APT](https://timox.github.io/apt/)

## Audio channel routing

On Windows, applications use either ASIO or WASAPI, and the two worlds do not talk to each other. On Linux, PipeWire brings everything into one graph. TimoxVasio applies that idea to Windows: a layer receives audio from applications, routes it, then hands it to the devices.

![Audio flow diagram: the Windows ASIO and WASAPI columns go through the TimoxVasio layer, which reaches PipeWire on Linux over the network](docs/images/timoxvasio-circulation-en.svg)

| Architecture | |
|---|---|
| **Engine** | Connects inputs to outputs. It alone opens the audio interface and the Windows devices you choose. |
| **Virtual driver** | Appears as an ASIO device named **TimoxVasio** in your applications. |
| **Virtual sound card** (optional) | Adds TimoxVasio speakers and a microphone to Windows. |
| **PWAR** (optional, alpha) | Exchanges audio over the network with another Windows PC or with PipeWire on Linux. |
| **Control panel, TimoxConsole, API** | Command the engine. Audio does not go through them. |

Other options handle [MIDI](docs/MIDI_PATCHBAY.en.md) and [SSL 12](docs/MODULES.md) hardware settings.

Read more: [architecture](docs/ARCHITECTURE.en.md) · [internals and code status](docs/IMPLEMENTATION.en.md) · [ASIO and WASAPI](docs/ASIO_WASAPI_GUIDE.en.md) · [modules](docs/MODULES.md)

## Motivations

For obscure reasons, I wanted to send audio from Mixxx and Renoise into SuperCollider on Windows, each on its own channels. **JACK** was unstable on my setup, **ReaRoute** requires Reaper to stay open, and **VB-Audio** tools did not give me a routing API. So I wrote a driver that every application sees as a regular ASIO device, and an engine whose routes I control through an API. The routing model is inspired by [PipeWire](https://pipewire.org/) on Linux.

## Related projects

| Goal | Project | Requirements |
|---|---|---|
| Mix several applications and process their tracks | [SCMixer](https://github.com/timox/SCMixer) · [0.2.44](https://github.com/timox/SCMixer/releases/tag/v0.2.44-windows-linux) | Windows: TimoxVasio ≥ 1.3.5 to connect applications, Node.js ≥ 22, SuperCollider bundled. [Linux](https://github.com/timox/SCMixer/blob/main/installer/linux/README.md): PipeWire, without TimoxVasio, Debian 13 or Ubuntu 26.04. |
| Process a track inside a VST3 host | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Works without TimoxVasio. |
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5. |

Both SC-VST effects require **SuperCollider 3.14.1 x64**, installed separately.

## Install

Windows 10 or 11 x64, with 64-bit ASIO applications. An assistant helps you choose the output on first launch. [Install guide](docs/INSTALL.en.md) · [Version 1.16.4 and checksums](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4) · [Changelog](CHANGELOG.md)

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
