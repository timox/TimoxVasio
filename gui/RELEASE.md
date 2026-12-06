# TimoxVasio 1.3.2 packaging

The Windows x64 release includes the Electron interface, the audio engine with API 1.1, and the TimoxVasio ASIO driver labelled 1.2.7. The setup requires administrator rights and blocks installation while the legacy Timox VASIO Control 1.2.7 registration exists.

SSL 12 direct control and PWAR 0.1.0-alpha.1 are separately selectable modules. Setup preselects installed modules on upgrade and checks for 64-bit D2XX. PWAR requires a Linux PipeWire relay and a peer address. Windows MIDI Services and the MIDI patchbay are excluded from this release. See the [module policy and upstream sources](../docs/MODULES.md).

Run the [unified build](../docs/BUILD_UNIFIED_PREVIEW.md) from committed source with `-UsePinnedDriver` to reuse the ASIO DLL shipped in 1.3.1. `artifacts.lock.json` and the installed release manifest record component revisions, binary receipts and SHA-256 pins. Verify the Setup payload and driver archive against the canonical build before uploading them. The 1.3.2 Windows binaries are unsigned.

GitHub release assets are `TimoxVasio-1.3.2-Setup.exe`, `TimoxVasio-Driver-1.2.7.zip` and `SHA256SUMS.txt`. The local archive script writes the same driver archive as `TimoxVasio Driver 1.2.7.zip`.
