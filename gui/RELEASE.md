# TimoxVasio 1.3.5 packaging

The Windows x64 release includes the Electron interface, the audio engine 1.3.5 with API 2.0, and the TimoxVasio ASIO driver 1.2.8, installed in `C:\Program Files\Steinberg\VirtualASIO\1.2.8\`. Setup requires administrator rights. It blocks installation while the legacy Timox VASIO Control 1.2.7 registration exists and removes the 1.2.7 driver registration of a previous 1.3 install.

SSL 12 Direct Control and PWAR 0.1.0-alpha.1 are separately selectable modules. Setup preselects installed modules on upgrade and checks for 64-bit D2XX. PWAR requires a Linux PipeWire relay and a peer address. Windows MIDI Services and the MIDI patchbay are excluded. See the [module policy and upstream sources](../docs/MODULES.md).

Build the installer from committed source with the [unified build](../docs/BUILD_UNIFIED_PREVIEW.md), locally or with the manual GitHub Actions workflow **Installeur Windows (manuel)**. `-UsePinnedDriver` reuses the committed 1.2.8 DLL. `artifacts.lock.json` and the installed release manifest record component revisions, binary receipts and SHA-256 pins. Verify the Setup payload and driver archive against the canonical build before uploading them. The Windows binaries are unsigned.

GitHub release assets are `TimoxVasio-<version>-Setup.exe`, `TimoxVasio-Driver-1.2.8.zip` and `SHA256SUMS.txt`. The local archive script writes the same driver archive as `TimoxVasio Driver 1.2.8.zip`.
