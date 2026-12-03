# Build TimoxVasio for Windows

Build from committed source in this repository. PWAR uses a revision-specific directory under `build/unified-preview/`. The canonical engine and driver are built at `build_codex_110/Release` and `build_driver_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package
```

The script builds PWAR, the audio engine, the separate SSL 12 control module and the ASIO driver. The build excludes MIDI. It stages component receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer. On a fresh install, SSL 12 and PWAR are unchecked. On upgrade, installed modules are preselected and clearing a checkbox removes the corresponding module.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

The installer is written to `gui/dist/TimoxVasio-<version>-Setup.exe`. The separate driver archive contains the same DLL as Setup. Verify both before publication and upload their SHA-256 checksums with the release.
