# TimoxVasio

[Français](README.md) | **English**

Virtual ASIO driver and audio routing engine for Windows x64.

**WASAPI work in progress: [illustrated ASIO/WASAPI guide — architecture, virtual drivers and bridge constraints](docs/ASIO_WASAPI_GUIDE.en.md).**

TimoxVasio moves audio between several ASIO applications, and to a physical audio interface, without cables or a mixing desk. Routes are set up from a graphical interface or through a local API.

Release **[1.3.0](https://github.com/timox/TimoxVasio/releases/tag/v1.3.0)**. See the [release notes](docs/RELEASE_NOTES_v1.3.0.en.md).

![TimoxVasio at a glance: one driver, 256 inputs and outputs per application, no channel locks, one master clock, persistent routes, local API, meters and analysis, free software](docs/images/timoxvasio-features-en.svg)

## Interface overview

### Routing

Processes own their inputs and outputs. Only connected ports are shown; counters indicate used capacity. Right-click menus open actions and detail dialogs.

![TimoxVasio 1.2.6 patchbay: application connections, In/Out capacity and context menu](docs/images/routing-1.2.6.png)

### Performance

The diagram explains sample rate, alternating ASIO buffers and block duration. Measurements show processing time, remaining time and observed timing incidents.

![TimoxVasio 1.2.6 Performance: ASIO buffer diagram and callback measurements](docs/images/performance-1.2.6.png)

### API and Swagger

The application includes the HTTP reference, schemas and WebSocket commands. See the [API documentation](docs/API.en.md).

![TimoxVasio 1.2.6: embedded API reference and Swagger](docs/images/api-swagger-1.2.6.png)

## Why

A classic ASIO driver serves one application at a time, and applications cannot send audio to each other. TimoxVasio sits between the applications and the interface: they all open it at the same time, and the engine connects them to each other and to the interface.

![Before: only one application can use the audio interface, the others are locked out. After: every application goes through TimoxVasio at the same time.](docs/images/timoxvasio-before-after-en.svg)

## What it does

- **One driver for every application.** No set of virtual cards to share out: each application selects TimoxVasio and opens the channels it needs.
- **Up to 256 inputs and 256 outputs** per application.
- **No channel locks.** Several applications can open the driver at the same time, even on the same channels. Their signals are then summed.
- **Channel-by-channel routing** between applications, or between an application and the inputs/outputs of a physical ASIO interface, with gain and mute per route.
- **Routes that survive restarts.** A route saved for `renoise.exe` waits for Renoise to reconnect.
- **A local API**, HTTP and WebSocket, documented in OpenAPI, to script everything.

Tested with Renoise, Ableton Live and Mixxx.

## How it works

![Audio flow: applications go through the TimoxVasio driver, the engine routes channels to other applications or to the physical interface, which provides the clock. Control and scripts drive the engine through the local API.](docs/images/timoxvasio-flow-en.svg)

| Component | Role |
|---|---|
| `TimoxVasio.dll` | The virtual ASIO driver loaded by audio applications. |
| `TimoxVirtualAsioEngine.exe` | The engine that carries the audio and applies the routes. |
| Local API | HTTP and WebSocket on `127.0.0.1`, documented in OpenAPI. The only way to configure the engine. |
| Timox VASIO Control | The Electron interface: physical interface selection, routing matrix and patchbay, meters, stereo correlation, API console, logs. |

The selected physical interface is the master clock: every application uses its sample rate and buffer size. No sample-rate conversion is performed.

## What about alternatives?

Other tools route ASIO audio on Windows, many of them for longer. TimoxVasio mainly stands apart in three ways: it is free software and maintained, it can be fully driven through a documented API, and its routes are tied to applications rather than channel numbers.

| | License | Several ASIO apps | Windows audio (WDM) | External control |
|---|---|---|---|---|
| **TimoxVasio** | GPL-3.0, maintained | Yes, 256 channels per app | No | HTTP/WebSocket API, OpenAPI |
| [VB-Audio Matrix](https://vb-audio.com/Matrix/) | Proprietary, donationware | Yes, 4 virtual drivers (8 to 128 channels) | Yes | MIDI, VBAN |
| [ASIO Link Pro](https://give.academy/downloads/2018/03/) | Free, no longer developed | Yes, multi-client mode | Yes | Graphical interface |
| [Synchronous Audio Router](https://github.com/eiz/SynchronousAudioRouter) | Free software, last release in 2018 | No, a single ASIO host | Yes, that is its purpose | Graphical interface |
| [ReaRoute](https://www.reaper.fm) | Bundled with Reaper | To and from Reaper only | No | Through Reaper |

On the other hand, TimoxVasio does not handle audio from regular Windows applications (browser, video calls, games), carries nothing over the network, and uses a single clock: the physical interface's. VB-Audio Matrix is more complete on those points. These limits are deliberate: one clock and one driver keep routing conversion-free and setup simple.

On Linux, [PipeWire](https://pipewire.org) and [JACK](https://jackaudio.org) have covered this need for a long time.

## SSL 12: a simple control interface

The **SSL 12** is the hardware audio interface. **SSL 360°** is Solid State
Logic's control application; these names do not refer to the same product.
SSL 360° is a proprietary, opaque application whose questionable design keeps
the SSL 12 from being used effectively; its graphical interface is terrible
for adjusting inputs, the main mix and headphone outputs.

TimoxVasio is an independent project and is not affiliated with, endorsed by,
or supported by Solid State Logic. “SSL” and “SSL 12” identify compatible
hardware only.

On Linux, the independent [douze](https://github.com/xenicle/douze) daemon
handles SSL 12 USB control and exposes a local API. [Omarchy360](https://github.com/FenrirRhogar/omarchy360)
is an Omarchy extension that provides a simple mixer interface on top of
douze's API. **Omarchy360 is not SSL 360°**, is not made by Solid State Logic,
and does not extend its application. These projects show that a clear
interface for this device is practical; there is no reason to reserve one for
Linux users alone.

TimoxVasio aims to provide direct, efficient SSL 12 controls on Windows:
graphical faders, separate sections for inputs, the main output and headphone
outputs A and B, with audio routing visible in the graph. Omarchy360 and douze
are independent references, not TimoxVasio dependencies.

## Installation

Requirements: Windows 10 or 11 x64, 64-bit ASIO applications, administrator rights and, to output sound, a physical ASIO driver.

1. Download `TimoxVasio-1.3.0-Setup.exe` from the [latest release](https://github.com/timox/TimoxVasio/releases/latest).
2. Close ASIO applications. If **Timox VASIO Control 1.2.7** is installed, uninstall it from Windows Settings.
3. Run Setup with administrator rights. Select the SSL 12 and PWAR modules as needed.
4. Start TimoxVasio and select the physical interface before reopening your ASIO applications.

The driver archive remains available for manual installation.

Details and uninstallation: [INSTALL.en.md](docs/INSTALL.en.md).

## Quick start

1. In **Configuration**, choose the physical ASIO driver, the sample rate and the buffer size.
2. In each audio application, select **TimoxVasio** as the ASIO device.
3. In **Channels**, connect application outputs to other applications' inputs or to physical outputs.

Read the state from PowerShell (the port is the one chosen by the engine at startup):

```powershell
Invoke-RestMethod 'http://127.0.0.1:<port>/api/v1/state'
```

The [API quick start](docs/API_QUICKSTART.en.md) has PowerShell and Node.js examples. The full contract is in [API.en.md](docs/API.en.md) and [openapi-v1.json](api/openapi-v1.json).

The [offline web API example](examples/api-web/README.md) shows HTTP and WebSocket
control in a small local interface. The [SuperCollider example](examples/supercollider/README.md)
shows an ASIO client using the driver to process audio. Both example guides are
currently in French.

## Known limitations

- Windows x64 only; 32-bit, ARM and Windows 7/8 are not validated.
- An application that requires a sample rate or buffer size different from the physical interface's is rejected.
- Signals summed on the same channel can clip the physical output: set route gains accordingly.
- Some hosts cannot represent 256 channels (Mixxx 2.6 is one). A per-application profile lets a given executable see fewer channels. See [the Mixxx compatibility note](docs/mixxx-256-channel-compatibility.en.md).
- ASIO4ALL can be used as the physical driver, but has not been validated.

## Documentation

- [Preview interface guide](gui/GUI_GUIDE.en.md)
- [Optional modules and upstream sources](docs/MODULES.md)
- [ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md): technical overview
- [BUILD_DRIVERS.en.md](docs/BUILD_DRIVERS.en.md): build and test the components
- [ASIO_CONFORMITE.en.md](docs/ASIO_CONFORMITE.en.md): ASIO SDK conformance
- [docs/ROADMAP.en.md](docs/ROADMAP.en.md): planned work

## License

Original code under [GPL-3.0-only](LICENSE). Steinberg's ASIO SDK 2.3.4 is used under its GPLv3 option. Other third-party dependencies keep their own licenses: see [LICENSING.en.md](docs/LICENSING.en.md).

The project can be supported through [GitHub Sponsors](https://github.com/sponsors/timox).
