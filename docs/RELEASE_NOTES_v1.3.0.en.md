# TimoxVasio 1.3.0

This Windows x64 release updates the audio engine, interface and routing graph. The engine exposes API 1.1. The bundled ASIO driver retains version 1.2.7.

## Changes

- Source and destination search, persistent node palettes, and per-connection labels, styles, animations and meters.
- A test signal generator added from the graph menu, with controls on the node and active-route visualization.
- Two-channel float32 WAV recording, finalized and released when recording stops.
- Updated Windows audio interface and WASAPI bridge help.

## Installation and modules

Close ASIO applications and uninstall **Timox VASIO Control 1.2.7** before running `TimoxVasio-1.3.0-Setup.exe`. Both products share the ASIO registration. Start TimoxVasio before reopening your audio applications. [Installation guide](INSTALL.en.md)

- **SSL 12 Direct Control** is optional. It requires the 64-bit D2XX library and exclusive access to the control interface used by SSL 360°. Full hardware qualification is pending. [Douze protocol](https://github.com/xenicle/douze/blob/main/PROTOCOL.md)
- **PWAR 0.1.0-alpha.1** is optional. It requires a Linux PipeWire relay, a configured peer address and the relay’s UDP port, which defaults to 8321. Round-trip audio continuity remains unqualified. [PipeWire ASIO Relay](https://github.com/ripxorip/PWAR)
- The MIDI patchbay is excluded. [Module policy and upstream sources](MODULES.md)

The Windows Setup is unsigned. The separate driver archive contains the DLL bundled with this Setup. Check downloads against `SHA256SUMS.txt`.
