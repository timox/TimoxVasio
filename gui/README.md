# TimoxVasio

Latest stable: **1.2.7**. The integrated work is an unreleased **1.3.0** preview
(GUI **1.3.0-alpha.2**, engine **1.3.0-alpha.2**, API **1.1**, MIDI backend
enabled). See [RELEASE.md](RELEASE.md) and `artifacts.lock.json` for component
provenance and outstanding binary/runtime validation.
The bundled PWAR candidate is independently versioned **0.1.0-alpha.1**;
its control protocol remains **v1**.

Control preview extracted from TimoxVasio. The NSIS installer bundles the canonical `1.2.7` ASIO driver and registers it from `C:\Program Files\Steinberg\VirtualASIO\1.2.7`. The portable build leaves the driver registration untouched.

With the versions in `package-lock.json` installed, run `npm run react-build`, `npm run contract-test`, and `npm run electron-test`. `npm start` launches the UI and may launch its pinned engine; do not use it just to verify a build.

For packaging, use `scripts/build-unified-preview.ps1` from the repository root. It builds the engine, PWAR client and ASIO driver together, refreshes the artifact and schema pins, creates the version-matched driver ZIP, and packages the installer.

The application deliberately retains `%APPDATA%/timox-vsounddealer` for preferences, browser storage and the existing single-instance lock. Existing `%APPDATA%/vasio-control` and preview-specific profiles are not merged or deleted. API authentication and engine discovery remain unchanged.
