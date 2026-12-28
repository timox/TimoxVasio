# Build TimoxVasio for Windows

Build from committed source in this repository. PWAR uses a revision-specific directory under `build/unified-preview/`. The canonical engine and driver are built at `build_codex_110/Release` and `build_driver_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package
```

The script builds PWAR, the audio engine, the separate SSL 12 control module and the ASIO driver. It also builds the optional MIDI companion. It stages component receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer. On a fresh install, SSL 12, PWAR, MIDI, TimoxConsole and the C++ SDK are unchecked. The console installs to `bin/TimoxConsole.exe` with a Start menu shortcut that runs `setup`. The independent SDK option installs sources, headers, examples and documentation under `SDK/`. Copy the SDK to a writable directory before building examples. On upgrade, installed modules are preselected and clearing a checkbox removes the corresponding module.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

The installer is written to `gui/dist/TimoxVasio-<version>-Setup.exe`. The separate driver archive contains the same DLL as Setup. The separate SDK archive includes the C++ client and the guided console example. With the engine running, extract the SDK and run `.\bin\TimoxConsole.exe setup` from its root. Verify all three before publication and upload their SHA-256 checksums with the release.

## Build on GitHub Actions

The **Installeur Windows et paquets Linux (manuel)** workflow (`.github/workflows/release-installer.yml`) runs the same script with `-Package` on a `windows-2025-vs2026` runner. Start it from the Actions tab with **Run workflow** and pick the branch or revision to build.

- Leave `preview` checked on the first run. **Plan** reads the latest stable GitHub release and its asset names, then shows published, branch and proposed versions plus any blockers. It makes no commits, builds or drafts. GitHub displays static form descriptions, so the numbers appear in the run summary. Uncheck `preview` to build. The plan runs again before any changes.
- `version` sets the application version (`X.Y.Z` or `X.Y.Z-alpha.N`) via `scripts/set-version.cjs`. Leave it blank to keep the branch version.
- `sdk_version` sets the common Windows and Linux SDK version (`X.Y.Z`) in `sdk/client/CMakeLists.txt`. Leave it blank to increment the patch number once when either platform’s SDK sources changed and its branch version matches the published version (for example, `1.4.0` → `1.4.1`). A retry keeps an already bumped branch version. Preview shows the proposed version without writing it. Leave both SDK choices on `automatique`. A conflicting `reprendre` choice blocks the build.
- `link_version` sets the Link client version (`X.Y.Z`) in `link-audio/VERSION`. Blank selects the next patch only when published Link code changed, using the same planning rule as the SDK. Package metadata, its filename, source archive and receipt carry this version.
- When setting a version, select a branch. After validation, Plan commits and pushes the version changes together. If the branch has advanced, rerun on its new tip. Both SDK builds check out the resulting commit.
- `driver`, `sdk_windows`, `sdk_linux`, `pwar_linux` and `link_clients` choose what to do with each component; Link shares its choice and version between Windows and Linux:
  - `automatique` (default) rebuilds it if its version differs from the last published release, and otherwise takes the published file, checked against that release’s `SHA256SUMS.txt`.
  - `régénérer` always rebuilds it.
  - `reprendre` takes the published file even if the branch has a newer version.
- The driver is the exception: it is taken from the DLL committed in the repository, not from a release. Either way, DriverAudioProbe tests the selected DLL in planar stereo mode before packaging.
- A reused Link package retains its matching source archive, README and provenance from the same release; a missing companion stops the plan.
- After resolving the SDK and Link versions, the run stops if a component’s code changed since its last delivery and its version did not. Files checked are listed in `scripts/release-plan.cjs`.
- The Windows application (engine, PWAR client, SSL 12 and MIDI modules, interface) is always built: its version names the release.
- `draft_release` also creates a draft GitHub release tagged `v<version>`, with the same files and the list of components. It stops if the tag already exists on another commit or the release already exists.

The run uploads an artifact with:

| File | Content |
|---|---|
| `TimoxVasio-<version>-Setup.exe` | Windows application |
| `TimoxVasio-Driver-<version>.zip` | ASIO driver |
| `TimoxVasio-SDK-<version>-win-x64.zip` | SDK for Windows |
| `timoxvasio-sdk_<version>_amd64.deb` | SDK for Debian and Ubuntu |
| `timoxvasio-pwar_<version>_amd64.deb` | TimoxVasio’s PWAR relay for Debian and Ubuntu |
| `Timox-Link-<version>-win-x64.zip` | Standalone Link Audio client for the TimoxVasio engine |
| `timox-link_<version>_amd64.deb` | Link Audio client for Debian and Ubuntu |
| `Timox-Link-sources-<version>-<sha>.tar.gz` | Corresponding Link sources |
| `Timox-Link-README.md`, `Timox-Link-SOURCE.txt` | Link usage, version and provenance |
| `release-manifest.json`, `SHA256SUMS.txt` | Revisions and hashes |

Download the files from the successful run’s **Summary > Artifacts**, in `TimoxVasio-<version>-<sha>`. They only appear under **Releases** if `draft_release` was selected; publish that draft to make the release public.

Once the release is published (not a draft or a pre-release), the [timox.github.io workflow](https://github.com/timox/timox.github.io/actions/workflows/apt-repository.yml) adds its `.deb` files to the [APT repository](https://timox.github.io/apt/). It runs every six hours, or at once with **Run workflow**. A published version must never be replaced by different files: the repository refuses it.

The artifact lock refreshed by the run is not committed back. The release manifest in the artifact records the exact revisions and hashes.

## MIDI companion

The unified build restores the pinned Windows MIDI SDK and enables `TIMOX_ENABLE_WINDOWS_MIDI_SERVICES` and `TIMOX_MIDI_COMPANION`. Setup offers MIDI on the optional modules page. Only the selected installation receives `backend/midi/TimoxMidiModule.exe`, `Windows.Devices.Midi2.dll` and `Windows.Devices.Midi2.pri`. The engine verifies their SHA-256 hashes before launch. The OS service is a prerequisite.

For development, keep the entire `midi/` directory from the **Windows engine for Electron** artifact beside its matching engine. For packaging, use the unified build above to regenerate the complete manifest and pins. See [module policy](MODULES.md).
