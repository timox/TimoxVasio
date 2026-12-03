# TimoxVasio 1.3.1

## Interface and routing

- Icon navigation, a unified routing toolbar, light and dark themes, and a new application icon.
- One block per ASIO interface, with full-width sections for hardware outputs followed by hardware inputs.
- **Expand all** opens every block and shows unused ports. Each block’s own disclosure button provides a compact view.
- The header includes engine start and stop controls. Stop is disabled while ASIO clients are connected.
- The SSL 12 tab retains its direct-control session while navigating the interface.

## Installation

Windows x64 Setup includes the interface, engine 1.3.0-alpha.2 with API 1.1 and the ASIO 1.2.7 driver. Close ASIO applications before installing. Uninstall **Timox VASIO Control 1.2.7** first if it is present. [Installation guide](INSTALL.en.md)

SSL 12 Direct Control and PWAR 0.1.0-alpha.1 are optional. Setup preselects installed modules during an upgrade. SSL 12 uses 64-bit D2XX. PWAR requires a Linux PipeWire relay. The MIDI module is disabled in this package. [Module requirements and sources](MODULES.md)

Setup is unsigned. The separate driver archive contains the same DLL. Use `SHA256SUMS.txt` to verify the files.

## Verification

An upgrade from 1.3.1-alpha.5 preserved the driver, the SSL 12 and PWAR modules, and all 19 configured routes on the test machine. All nine previously active routes returned after restarting `scsynth`. The 200 React, 40 Electron and 8 API contract tests passed.

[Routing and setup screenshots](../README.en.md#routing)
