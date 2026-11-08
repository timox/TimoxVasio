# Build the SSL12 test preview

The test preview is built from this repository only. A clean Git worktree is required. PWAR and driver outputs use a revision-specific directory under `build/unified-preview/`; the canonical engine is built at `build_codex_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package
```

It builds PWAR, the canonical SSL12-enabled engine, and the ASIO driver, stages their receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer at `gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`. This test-only engine does not include Windows MIDI Services; it must not be treated as a release candidate.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

`1.2.7` remains the last stable release. The installer is explicitly an unreleased, test-only `1.3.0` preview.
