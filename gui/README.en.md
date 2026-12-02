# TimoxVasio

[Français](README.md) | **English**

The Electron and React interface is part of the TimoxVasio repository. The stable version is **1.2.7**. The [preview release guide](RELEASE.md) lists the current test version and its bundled components. The [user guide](GUI_GUIDE.en.md) covers routing, WASAPI bridges, and the SSL 12 module.

From `gui/`, install the pinned dependencies with `npm ci`. Use `npm run react-build`, `npm run contract-test`, and `npm run electron-test` to check the interface and its contracts. `npm start` launches the interface and may start the engine.

To package the test installer, follow the [unified build guide](../docs/BUILD_UNIFIED_PREVIEW.md). The script builds the components, pins their versions and hashes in the [artifact lock](artifacts.lock.json), and verifies the packaged copies.

The interface keeps its preferences and single-instance lock in `%APPDATA%/timox-vsounddealer`.
