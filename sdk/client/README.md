# TimoxVasio client SDK 1.4.0

TimoxVasio Setup offers the C++ client SDK and TimoxConsole independently. Select both to install the console binary alongside the developer files. Copy the installed `SDK` directory to a writable workspace before building examples. The standalone ZIP `TimoxVasio-SDK-1.4.0-win-x64.zip` includes both options and requires a separately installed engine. Extract the entire ZIP to keep the relative paths intact. See [TimoxConsole](../../examples/sdk-console/README.md) for a guided control client.

Windows x64, C++17, API 2.0 and shared-memory transport v10. `TimoxVasio::Control` also works on Linux.
`TimoxVasio::Client` compiles the engine’s transport source. For control alone, link `TimoxVasio::Control`.
It does not build the engine, driver or interface.

## Use from another CMake project

Pin a committed TimoxVasio revision containing this directory:

```cmake
include(FetchContent)
FetchContent_Declare(timoxvasio
    GIT_REPOSITORY https://github.com/timox/TimoxVasio.git
    GIT_TAG <full-commit-sha>
    SOURCE_SUBDIR sdk/client)
FetchContent_MakeAvailable(timoxvasio)
target_link_libraries(my_client PRIVATE TimoxVasio::Client)
```

For offline development, configure with
`-DFETCHCONTENT_SOURCE_DIR_TIMOXVASIO=C:/path/to/TimoxVasio`.
The checkout must match the pinned revision or contain intentional local SDK changes.

Include `audio_transport.h` and use `AudioClientMapping` to create the process transport,
publish client state and requested format, select active channels, wait for the engine's
attachment and audio generation acknowledgement, and exchange blocks. Keep allocation,
HTTP/WebSocket calls and waits outside the host's audio callback. Release the mapping
when the client stops. See SC-VST's `session/Bridge.cpp` for a plug-in integration.

The engine must already be running with a master clock. Client discovery opens the
process's versioned shared-memory mapping; loading the ASIO DLL is not required.
The transport identity is driver ID + PID + process creation time, not a plug-in
instance. A plug-in uses a dedicated relay process to avoid sharing its rings with
another insert or the host's ASIO driver. Its session handling belongs to the plug-in.

See [the automated console clients](../../examples/sdk-proof/README.md) for consumers
built separately from the engine. A generation is immutable: after replacement,
the engine opens a new view rather than refreshing an already mapped old epoch.
On shutdown, publish `Stopped`, retire the audio generation, then publish `Detached`
before releasing the mapping. Destroying the mapping alone does not publish detachment.

## Control client

For configuration alone link `TimoxVasio::Control` (C++17 and the bundled JSON header). It uses WinHTTP on Windows and the bundled cpp-httplib on Linux.
It can be used without opening any shared audio mapping.

```cpp
#include <timoxvasio/control.h>

int main() {
    timoxvasio::Control client; // local port 52525
    const auto state = client.state();
    return state.at("engine").at("state") == "error" ? 1 : 0;
}
```

Use one instance per control thread. Calls are synchronous and throw on errors. Keep the instance alive for a routing publication. Use `testOutput(driverId)` only after user permission and confirm audibility before calling `apply(payload)`. See the console sample for revision checks and the distinction between configured and active routes. Never automatically retry a write after losing its response.

Control integrations use the [API contract](../../api/openapi-v1.json), whose version is 2.0 despite the
`/api/v1` URL prefix. Identify processes by PID and `processStart`; do not use executable
names or instance slots for saved connections. Update the pinned revision and verify
transport/API compatibility together. The shared-memory layout version is independent
of the product and SDK versions.

MIDI messages use system MIDI ports connected to the engine patchbay. The HTTP MIDI
API configures and observes those routes; it does not inject arbitrary MIDI messages.
Do not send MIDI bytes or audio samples over the control WebSocket.

## Linux

Linux gets the control part: state, routing, MIDI configuration and engine commands. Audio transport uses Windows shared memory and stays on the PC running the engine. To carry audio between the two machines, use [PWAR](../../docs/FONCTIONS.en.md#with-pipewire-on-linux).

The `timoxvasio-sdk` package contains the headers, a CMake package and TimoxConsole. It supports Debian 12 and 13 and Ubuntu 24.04 and 26.04 on 64-bit PCs. [Add the Timox APT repository](https://timox.github.io/apt/), then:

```sh
sudo apt install timoxvasio-sdk
```

```cmake
find_package(TimoxVasioClient 1.4 REQUIRED)
target_link_libraries(my_client PRIVATE TimoxVasio::Control)
```

The engine accepts local connections only. From Linux, open an SSH tunnel to the Windows PC (its OpenSSH server must be installed), then use the client as if the engine were local:

```sh
ssh -N -L 52525:127.0.0.1:52525 user@windows-pc
TimoxConsole show state
```

Everyone who can open this tunnel can change the configuration.

## MIDI control

Link `TimoxVasio::Control` and install the optional MIDI module on the engine host. These synchronous HTTP calls belong on a control thread. They work without building the native MIDI client.

```cpp
timoxvasio::Control control;
auto snapshot = control.midi(); // observe without changing the monitor selection
auto config = snapshot.at("configuration");
if (snapshot.value("supportsRouteActions", false) && !config.at("routes").empty()) {
    auto& rule = config.at("routes").at(0); // choose the intended route by ID in production
    rule["action"] = "deny";
    rule["messages"] = {"controlChange"};
    // control.replaceMidiConfiguration(config); // replaces every route after review
}
control.setMidiClock({{"bpm",125}});
```

`learnMidiClock` accepts a slot and an action (`begin`, `commit` or `cancel`) plus an optional port. `monitorMidi({portId})` replaces the module’s shared monitor selection. Use `monitorMidi({portId}, {{portId, lastSequence}})` for newer records and `monitorMidi({})` to clear the selection. Reads return snapshots and HTTP failures throw exceptions. Use [the MIDI guide](../../docs/MIDI_PATCHBAY.en.md) for rule semantics and the native client below for real-time traffic.

## Optional MIDI client

Set `TIMOX_CLIENT_MIDI=ON` before adding this directory, then link
`TimoxVasio::MidiClient`. It builds the same Windows MIDI Services backend as the
engine. Public headers are `windows_midi_services_backend.h` and `midi_backend.h`.
The calling application remains C++17; the backend is compiled as C++20.

Supply `TIMOX_MIDI2_WINMD`, `TIMOX_CPPWINRT`, and if not discovered
`TIMOX_CPPWINRT_HEADERS`, as for the engine's Windows MIDI Services build.
The metadata/runtime versions must match those described in
[`WindowsMidiServices.cmake`](../../cmake/WindowsMidiServices.cmake).
Call `timox_stage_midi_runtime(my_client)` after declaring the final executable
so the app-local DLL and PRI, when available, are staged beside it.

Create the backend, set its receive handler before opening endpoints, then use
opaque OS endpoint IDs from the API inventory with `OpenEndpoint`. `SendAt`
uses nanoseconds on `std::chrono::steady_clock`; past timestamps send immediately.
Close connections and destroy the backend before destroying callback state.
When the service or matching runtime is unavailable, the factory returns null
and explains why. Do not silently substitute a simulated MIDI backend.

`Control::publish` sends once without waiting for a reply when HTTP state advertises `routingPublishNoReply`. Older engines still receive an identified command. See the SDK proof for a bounded HTTP check of the process instance and revision, including `clientRoutingErrors`.

### Confirm channel configuration separately from audio

SDK 1.3.0 adds `Control::publicationStatus(snapshot, report)`. Pass the result of `state()` and the complete published report including `processStart`. The helper performs no I/O. It checks client ID, PID, creation time and revision. A matching rejection returns `error`. If `published` is false with no error, the snapshot has not confirmed the report.

For a matching report, `routingConfiguration` describes capacity across the process. Older servers without this field only confirm publication. `buffersReady` and `activity` can be null when unavailable. Confirm actual audio separately with open buffers and a running engine and client whose callback count advances. See `examples/sdk-proof`. Use `TimoxConsole show clients` to inspect the same fields.
