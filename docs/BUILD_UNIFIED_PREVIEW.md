# Build the SSL12 test preview

The test preview is built from this repository only. A clean Git worktree is required. PWAR uses a revision-specific directory under `build/unified-preview/`. The canonical engine and driver are built at `build_codex_110/Release` and `build_driver_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package
```

It builds PWAR, the generic audio engine, the separate SSL 12 control module and the ASIO driver, stages their receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer. The installer presents the SSL 12 module as an unchecked optional component. This test-only engine does not include Windows MIDI Services; it must not be treated as a release candidate.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

`1.2.7` remains the last stable release. The installer is explicitly an unreleased, test-only `1.3.0` preview.
