# Installing TimoxVasio

[Français](INSTALL.md) | **English**

[Setup 1.16.4](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4) installs the 1.16.4 interface and engine with virtual ASIO driver 1.2.9.

Use Windows 10 or 11 x64, 64-bit ASIO applications and the [Visual C++ v14 x64 runtime](https://aka.ms/vc14/vc_redist.x64.exe). Registering the driver requires administrator rights. For playback, connect an ASIO interface or use a working Windows output via WASAPI.

**Upgrading from 1.5.17.** The driver keeps version number 1.2.9 and the same folder, but the file has changed. Close every ASIO application before running Setup. If one keeps the old DLL open, Setup cannot replace it and stops.

## Install from a release

1. Download `TimoxVasio-1.16.4-Setup.exe` and verify its hash against `SHA256SUMS.txt` on the same release page.
2. Close ASIO applications. Setup stops while **Timox VASIO Control 1.2.7** is installed. Remove that version in **Settings → Apps → Installed apps**.
3. Run Setup and accept the Windows administrator prompt. It registers `C:\Program Files\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll` as the ASIO driver.
4. Start TimoxVasio before reopening your ASIO applications.

Options are independent and unchecked on a fresh install. Setup preselects installed components on upgrade. Clearing an option removes that component.

- **Virtual sound card** adds TimoxVasio speakers and a microphone for Windows applications. Setup installs USBip 0.9.8.1 if missing. USB devices may disconnect briefly. Save your work and restart Windows when prompted. A primary WASAPI bridge works without this option. [Connect the Windows node](FONCTIONS.en.md#virtual-sound-card-and-direct-monitoring).
- **Install MIDI routing and clock sync** requires Windows MIDI Services. [Set up the virtual device and groups](MIDI_PATCHBAY.en.md#groups).
- **TimoxConsole** installs `bin/TimoxConsole.exe` and a Start menu shortcut that runs `setup`. Start the engine first.
- **C++ client SDK** installs headers, example sources and documentation in `SDK`. Copy the directory to a writable location before building. The [1.3.0 ZIP](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-SDK-1.3.0-win-x64.zip) contains both SDK and console without the engine or driver.
- [SSL 12 Direct Control and PWAR](MODULES.md) add hardware control and the network client.

For manual driver installation, extract the `TimoxVasio-Driver-1.2.9.zip` asset from this release and run `Installer TimoxVasio.bat` as administrator.

Registration removes only old TimoxVasio and VASIO1–VASIO4 entries; other installed ASIO drivers are left untouched.

## Verify and start

From the extracted folder (or `install\` in the repository):

```cmd
.\register_drivers.cmd list
dir "C:\Program Files\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll"
```

The expected driver is `TimoxVasio`. It advertises 256 inputs and 256 outputs; each application only exposes the channels it actually allocates with `createBuffers`.

Use the [audio assistant](FONCTIONS.en.md) to confirm an ASIO interface or test a Windows output before creating the primary bridge. Then select **TimoxVasio** in your ASIO application.

The engine API listens on `127.0.0.1` and announces its port in the `api.ready` event. Closing the interface leaves the engine running. A route saved for an absent application stays in `configuredRoutes` and becomes active in `routes` when its channels open.

## Build and install from source

Additional requirements: Visual Studio 2026 with the C++ tools, CMake, and the ASIO SDK in `asiosdk`. The detailed commands are in [BUILD_DRIVERS.en.md](BUILD_DRIVERS.en.md).

From an administrator terminal at the repository root:

```cmd
.\install\build_and_install.bat
```

The script builds the `TimoxVasio` target in `build_driver_110`, copies `TimoxVasio.dll` to `C:\Program Files\Steinberg\VirtualASIO\1.2.9`, removes old VASIO1–VASIO4 entries and registers the driver. If an older DLL is still locked by an application, it says so; that DLL is no longer registered as a driver.

The engine and the application are built separately: see [BUILD_DRIVERS.en.md](BUILD_DRIVERS.en.md) and [gui/README.en.md](../gui/README.en.md).

## Uninstall

Uninstalling Setup also removes the driver registration if it still points to its DLL. If an audio application holds the file open, it may remain on disk until the application exits. For a manual install from the archive, in an administrator command prompt from the extracted folder (or `install\` in the repository):

```cmd
.\register_drivers.cmd uninstall
```

The command removes the ASIO and COM registration. For a manual installation, delete the installed DLL in `C:\Program Files\Steinberg\VirtualASIO\1.2.9\` after closing audio applications. For a Setup installation, uninstall **TimoxVasio** from Windows Settings.

## Linux · Debian 12 or 13 and Ubuntu 24.04 or 26.04

The engine and ASIO driver run on Windows. On the amd64 Linux machine, [verify the key and enable unstable](https://timox.github.io/apt/#unstable), then run `sudo apt update`. These draft packages have their own versions.

- To receive Windows audio in PipeWire, run `sudo apt install timoxvasio-pwar` and [configure the relay](FONCTIONS.en.md#with-pipewire-on-linux).
- For control without audio transport, run `sudo apt install timoxvasio-sdk` and [open the SSH tunnel](../sdk/client/README.md#linux).

Check candidates with `apt policy timoxvasio-pwar timoxvasio-sdk`. For browser control in 1.17 builds, see [Remote access](FONCTIONS.en.md#remote-access). This option defaults to off and uses unencrypted HTTP. Use it only on a trusted network.
