# TimoxVasio

[Français](README.md) · **English**

TimoxVasio is a virtual ASIO driver and audio routing engine for Windows x64.

## Capabilities and features

- **ASIO** — Channel-by-channel routing between applications and physical interfaces, with gain and mute per connection. The driver exposes up to 256 channels in each direction per application. A profile can advertise fewer channels. [Mixxx compatibility](docs/mixxx-256-channel-compatibility.en.md)
- **WASAPI** — Capture from a Windows input, copy shared audio from an application or output, and send audio to a Windows output.
- **Clock** — ASIO applications use the engine's sample rate and block size. The engine can use a physical driver or the software clock.
- **Metering and recording** — Level meters, a test signal generator and two-channel stereo float32 WAV recording.
- **Control** — Configure routes through the interface or the local HTTP and WebSocket API.

## Installation

Windows 10 or 11 x64 and administrator rights.

1. Download the [Windows Setup](https://github.com/timox/TimoxVasio/releases/latest).
2. Close ASIO applications. If **Timox VASIO Control 1.2.7** is installed, uninstall it from Windows Settings.
3. Run Setup to install the interface, engine and ASIO driver. The SSL 12 and PWAR modules are optional.

[Installation guide](docs/INSTALL.en.md) · [1.3.1 release notes](docs/RELEASE_NOTES_v1.3.1.en.md) · [Changelog](CHANGELOG.md)

## Routing

1. Start TimoxVasio. In **Audio setup**, select a physical ASIO driver or the software clock, then set the sample rate and block size.
2. Open the audio applications and select **TimoxVasio** as their ASIO driver.
3. In **Routing → Graph**, connect the ports and click **Apply configuration**.

An ASIO interface’s inputs and outputs share one block. **Expand all** shows unused ports.

![TimoxVasio 1.3.1 routing graph in the dark theme](docs/images/routing-1.3.1-dark.png)

The screenshots show an example configuration. [Graph in the light theme](docs/images/routing-1.3.1-light.png) · [Windows audio setup](docs/images/audio-setup-1.3.1-wasapi.png) · [SSL 12 Direct Control](docs/images/ssl12-direct-control-1.3.1.png)

[Connection menu](docs/images/connection-menu-1.3.1.png) · [Per-application performance](docs/images/performance-1.3.1.png) · [WAV recording](docs/images/recording-1.3.1.png)

## Internal architecture

- ASIO applications load `TimoxVasio.dll`, which exchanges audio blocks with the engine through shared memory.
- `TimoxVirtualAsioEngine.exe` clocks audio processing, applies routes and manages the physical ASIO driver and WASAPI bridges.
- The Electron interface controls the engine through the local API on `127.0.0.1`.

[Architecture details](docs/ARCHITECTURE.en.md)

## Alternatives

- Windows — [VB-Audio Matrix](https://vb-audio.com/Matrix/) and [Synchronous Audio Router](https://github.com/eiz/SynchronousAudioRouter).
- Linux — [PipeWire](https://pipewire.org/) and [JACK](https://jackaudio.org/).

## Documentation

- [Interface guide](gui/GUI_GUIDE.en.md)
- [WASAPI bridges](docs/ASIO_WASAPI_GUIDE.en.md)
- [SSL 12 and PWAR modules, requirements and sources](docs/MODULES.md)
- [HTTP and WebSocket API](docs/API.en.md) · [Examples](docs/API_QUICKSTART.en.md)
- [Building on Windows](docs/BUILD_UNIFIED_PREVIEW.md)

## License

The original code is licensed under [GPL-3.0-only](LICENSE). Third-party dependencies retain their respective licenses. [License details](docs/LICENSING.en.md)
