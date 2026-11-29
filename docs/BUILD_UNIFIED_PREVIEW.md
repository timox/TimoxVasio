# Build the SSL12 test preview

The test preview is built from this repository only. A clean Git worktree is required. PWAR uses a revision-specific directory under `build/unified-preview/`. The canonical engine and driver are built at `build_codex_110/Release` and `build_driver_110/Release`.

From the repository root, run:

```powershell
pwsh -NoProfile -File .\scripts\build-unified-preview.ps1 -Package -MidiWinmd <Windows.Devices.Midi2.winmd> -CppWinrt <cppwinrt.exe> -CppWinrtHeaders <SDK-cppwinrt-include>
```

Use the pinned MIDI SDK metadata and C++/WinRT executable from `gui/artifacts.lock.json`. The script verifies both hashes before compiling. The header path can be omitted when CMake finds the C++/WinRT headers in the Windows SDK.

The script builds PWAR, the audio/MIDI engine, the separate SSL 12 control module and the ASIO driver. It stages their receipts and hashes, runs `npm ci` with the committed lockfile, and creates the per-machine NSIS installer. The SSL 12 component starts unchecked. The engine disables MIDI at runtime when Windows MIDI Services is unavailable.

The installer is built and verified but not installed or launched. Run the script without `-Package` to build and stage the native components only; commit the refreshed artifact lock before packaging in a separate command.

`1.2.7` remains the last stable release. The installer is explicitly an unreleased, test-only `1.3.0` preview.
