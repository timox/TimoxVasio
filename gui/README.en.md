# TimoxVasio

[Français](README.md) | **English**

This directory contains the TimoxVasio Electron and React interface. The [user guide](GUI_GUIDE.en.md) describes the interface controls. The [release document](RELEASE.md) lists the components shipped with 1.3.5.

From `gui/`, install the pinned dependencies with `npm ci`. Use `npm run react-build`, `npm run contract-test`, and `npm run electron-test` to check the interface and its contracts. `npm start` launches the interface and may start the engine.

To build the Windows installer, follow the [build guide](../docs/BUILD_UNIFIED_PREVIEW.md). The [artifact lock](artifacts.lock.json) records component versions and hashes.

The interface keeps its preferences and single-instance lock in `%APPDATA%/timox-vsounddealer`.
