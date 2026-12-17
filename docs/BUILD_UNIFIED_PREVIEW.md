# Build TimoxVasio for Windows

Build from committed source in this repository. PWAR uses a revision-specific directory under `build/unified-preview/`. The canonical engine and driver are built at `build_codex_110/Release` and `build_driver_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package
```

The script builds PWAR, the audio engine, the separate SSL 12 control module and the ASIO driver. The default build excludes MIDI. It stages component receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer. On a fresh install, SSL 12, PWAR, TimoxConsole and the C++ SDK are unchecked. The console installs to `bin/TimoxConsole.exe` with a Start menu shortcut that runs `setup`. The independent SDK option installs sources, headers, examples and documentation under `SDK/`. Copy the SDK to a writable directory before building examples. On upgrade, installed modules are preselected and clearing a checkbox removes the corresponding module.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

The installer is written to `gui/dist/TimoxVasio-<version>-Setup.exe`. The separate driver archive contains the same DLL as Setup. The separate SDK archive includes the C++ client and the guided console example. With the engine running, extract the SDK and run `.\bin\TimoxConsole.exe setup` from its root. Verify all three before publication and upload their SHA-256 checksums with the release.

## Build on GitHub Actions

The **Installeur Windows (manuel)** workflow (`.github/workflows/release-installer.yml`) runs the same script with `-Package` on a `windows-2025-vs2026` runner. Start it from the Actions tab with **Run workflow** and pick the branch or revision to build.

- `version` (optional) sets a new product version, `X.Y.Z` or `X.Y.Z-alpha.N`, before building. The run calls `scripts/set-version.cjs`, which updates `gui/package.json`, `gui/package-lock.json`, `gui/artifacts.lock.json` (product, GUI and engine versions, channel), `cmake/EngineVersion.cmake` and the engine version shown in About, then commits `Version X.Y.Z` on the selected branch, fetches and rebases onto its current remote tip before pushing, and builds the resulting commit. A rebase conflict stops the run without overwriting remote changes. It stops if the tag `vX.Y.Z` already exists. Leave it empty to build the version already committed. Locally: `node scripts/set-version.cjs 1.3.5`. The driver and PWAR keep their own versions.
- `use_pinned_driver` (default off) passes `-UsePinnedDriver` and reuses the committed driver. Turn it off to rebuild the driver.
- The run uploads an artifact with `TimoxVasio-<version>-Setup.exe`, `TimoxVasio-Driver-<driver version>.zip`, `TimoxVasio-SDK-<SDK version>-win-x64.zip`, `release-manifest.json` and `SHA256SUMS.txt`.
- `draft_release` also creates a draft GitHub release tagged `v<version>` from `gui/package.json`, with the same files. It stops if the tag already exists on another commit or the release already exists.

Download the files from the successful run’s **Summary > Artifacts**, in `TimoxVasio-<version>-<sha>`. They only appear under **Releases** if `draft_release` was selected; publish that draft to make the release public.

The artifact lock refreshed by the run is not committed back. The release manifest in the artifact records the exact revisions and hashes.

## MIDI qualification

For an alpha draft, select both `draft_release` and `midi_qualification` in the installer workflow. Locally, use `-MidiQualification` on a clean checkout with an alpha version when packaging. This restores the pinned Windows MIDI SDK, checks the engine receipt before selecting the API schemas and verifies the packaged runtime. The integrated engine is for testing only. Follow [module policy](MODULES.md) for standard releases.

## Refresh the MIDI-enabled Electron engine

The **Windows engine for Electron** workflow builds the engine with Windows MIDI Services and the pinned PWAR client metadata. Download the `TimoxVasio-engine` artifact for the intended commit. Verify the SHA-256 and revision against the build log and receipt before copying the executable and receipt into `gui/artifacts/backend/`.

From the repository root, run `pwsh -File ./scripts/prepare-midi-sdk.ps1` to restore the pinned MIDI runtime files. Set `release.engine.revision` in `gui/artifacts.lock.json` to the verified commit. From `gui/`, run `npm run pin-engine` and `npm run release-preflight` before committing the binary, receipt and lock together.
