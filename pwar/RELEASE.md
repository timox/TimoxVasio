# PWAR 0.1.0-alpha.2

cmake/PwarVersion.cmake owns the product version. The Windows client and the Linux
relay print it with --version before audio/network startup. Windows resources use
numeric file version 0.1.0.2 and product 0.1.0-alpha.2.

The Linux relay no longer stays silent after its receive queue overflows. The older
libpwar relay and its Qt interface are gone; `pwar_stream_cli` is the only relay.

Control protocol **v1**, transport behavior and unknown latency/drift fields stay
unchanged. The previously observed 70,871 zero frames out of 480,000 and 116,992
Linux rejected frames remain unresolved. This version is not a stable audio claim.

## Build and provenance

Use the existing checkout; inspect git root/status and build from a clean commit.
Dependencies are the existing pinned SDK/JSON snapshot; no implicit downloads.

Windows (Visual Studio 2026 and Windows SDK):

```powershell
cmake -S . -B build -G "Visual Studio 18 2026" -A x64
cmake --build build --config Release --parallel 4
ctest --test-dir build -C Release --output-on-failure
.\build\Release\PwarAsioClient.exe --version
```

Linux (CMake, compiler, pkg-config and PipeWire development headers):

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Debug
cmake --build build --parallel 4
ctest --test-dir build --output-on-failure
(cd build && cpack -G DEB)   # Debian/Ubuntu package
```

Run these commands from `pwar/`. The program is `build/linux/pwar_stream_cli`.

The default Windows build emits pwar-build.json beside PwarAsioClient.exe. The
PwarLinuxBuildInfo target emits the same receipt for pwar_stream_cli. Receipts record version, protocol, exact commit, dirty state, platform,
filename and SHA-256. Hardware, UDP peers and PipeWire graphs are not started by
these build/version tests. PipeWire runtime dependencies must be installed on Linux.

## Integration

A rebuilt Windows client has a new SHA-256. Update `cmake/PwarClient.cmake` from the verified artifact and rebuild the engine supervisor; keep runtime hash verification enabled. The unified build (`scripts/build-unified-preview.ps1`) passes the client hash to the engine and pins client, version, revision and receipt in `gui/artifacts.lock.json`.
