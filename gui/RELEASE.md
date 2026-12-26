# TimoxVasio 1.17.2 packaging

The Windows x64 release includes the Electron interface, the audio engine 1.17.2 with API 2.0, and the TimoxVasio ASIO driver 1.2.10, installed in `C:\Program Files\Steinberg\VirtualASIO\1.2.10\`. Setup requires administrator rights. It blocks installation while the legacy Timox VASIO Control 1.2.7 registration exists and removes the 1.2.7 driver registration of a previous 1.3 install.

The **TimoxConsole** and **C++ client SDK** checkboxes independently install the guided console and SDK sources. See the [installation guide](../docs/INSTALL.en.md) for paths and upgrade behavior.

The optional **Virtual sound card** uses the bundled USBip 0.9.8.1 installer if USBip is missing. The engine serves the card locally and exposes the Windows node in the graph.

SSL 12 Direct Control and PWAR 0.1.0-alpha.3 are separately selectable modules. Setup preselects installed modules on upgrade and checks for 64-bit D2XX. PWAR sends and receives audio directly between two Windows PCs. Enter the other PC’s IP address on each. A Linux PipeWire relay can also act as a peer. The optional MIDI companion is unchecked on fresh installs and requires Windows MIDI Services. See the [module policy and upstream sources](../docs/MODULES.md).

Build the installer from committed source with the [unified build](../docs/BUILD_UNIFIED_PREVIEW.md), locally or with the manual GitHub Actions workflow **Installeur Windows (manuel)**. Build the driver from source by default. The stereo probe must pass on the selected DLL before staging. `artifacts.lock.json` and the installed release manifest record component revisions, binary receipts and SHA-256 pins. Verify the Setup payload and driver archive against the canonical build before uploading them. The Windows binaries are unsigned.

[Release 1.17.2](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) includes `TimoxVasio-1.17.2-Setup.exe`, `TimoxVasio-Driver-1.2.10.zip`, `TimoxVasio-SDK-1.4.0-win-x64.zip`, the `timoxvasio-sdk` and `timoxvasio-pwar` Linux packages, `release-manifest.json` and `SHA256SUMS.txt`. The local archive script writes the same driver archive as `TimoxVasio Driver 1.2.10.zip`.
