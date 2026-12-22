# TimoxVasio

[Français](README.md) · **English**

**TimoxVasio connects your audio applications to each other and to your devices on Windows, as if with patch cables, whether they use ASIO or WASAPI.**

[**Download TimoxVasio 1.16.4 for Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Install](#install) · [Illustrated guide](docs/guide-illustre.md) · [Limitations](#known-limitations)

## How audio flows

On Windows, applications use either ASIO or WASAPI, and the two worlds do not talk to each other. On Linux, PipeWire brings everything into one graph. TimoxVasio applies that idea to Windows: a layer receives audio from applications, routes it, then hands it to the devices.

![Audio flow diagram: the Windows ASIO and WASAPI columns go through the TimoxVasio layer, which reaches PipeWire on Linux over the network](docs/images/timoxvasio-circulation-en.svg)

| Component | What it does |
|---|---|
| **Engine** | Connects inputs to outputs. It alone opens the audio interface and the Windows devices you choose. |
| **Virtual driver** | Appears as an ASIO device named **TimoxVasio** in your applications. |
| **Virtual sound card** (optional) | Adds TimoxVasio speakers and a microphone to Windows. |
| **PWAR** (optional, alpha) | Exchanges audio over the network with another Windows PC or with PipeWire on Linux. |
| **Control panel, TimoxConsole, API** | Command the engine. Audio does not go through them. |

Other options handle [MIDI](docs/MIDI_PATCHBAY.en.md) and [SSL 12](docs/MODULES.md) hardware settings.

Read more: [architecture](docs/ARCHITECTURE.en.md) · [internals and code status](docs/IMPLEMENTATION.en.md) · [ASIO and WASAPI](docs/ASIO_WASAPI_GUIDE.en.md) · [modules](docs/MODULES.md)

## Uses

- **Several ASIO applications at once**, each with its own channels (up to 256 inputs and 256 outputs), even if the interface has only two jacks.
- **Connect applications to each other**: Renoise's output into a SuperCollider input, for example.
- **Use an ordinary Windows output** (headphones, speakers) as the main output, without a manufacturer ASIO driver. A microphone or the audio of a Windows application (Firefox…) can also enter the graph: these are **WASAPI bridges**.
- **Record the mix in OBS** or hear a Windows application in your headphones, with the [virtual sound card](docs/FONCTIONS.en.md#virtual-sound-card-and-direct-monitoring).
- **Check one cable in ten seconds** with **Analysis → Signal quality**. [How to use it](docs/FONCTIONS.en.md#check-a-cable-with-signal-quality).
- **Follow a MIDI conversation** across several ports and record it. [MIDI guide](docs/MIDI_PATCHBAY.en.md).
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
| Connect a VST3 insert to other applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5. |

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
- After restarting an application, apply the profile again.
- One sample rate and one buffer size for the whole graph, set by the main output. ASIO clients must match the graph format.
- Hardware testing on the **SSL 12** only, with Ableton Live, Renoise and Mixxx. [SSL 12 latency measurements at 48 kHz](https://timox.github.io/timoxvasio/latency/), [method and Windows kit (French)](docs/ssl12-rtl/).
- Binaries are unsigned: SmartScreen may warn.

## API and SDK

Anything the control panel does, a script or program can do through the local API or the C++ SDK.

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
