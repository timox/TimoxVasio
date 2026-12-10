# TimoxVasio client SDK 1.0

Windows x64, C++17, TimoxVasio 1.3.5, API 2.0 and shared-memory transport v10.
This target compiles the engine's canonical transport source; there is no separate copy to update.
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

The engine must already be running with a master clock. A compatible ASIO DLL must be
loaded in the represented process for client discovery. A plug-in may use a dedicated
relay process as its identity; its session handling belongs to that plug-in.

The SDK supplies the audio transport, not an HTTP/WebSocket client. Control integrations
use the [API contract](../../api/openapi-v1.json), whose version is 2.0 despite the
`/api/v1` URL prefix. Identify processes by PID and `processStart`; do not use executable
names or instance slots for saved connections. Update the pinned revision and verify
transport/API compatibility together. The shared-memory layout version is independent
of the product and SDK versions.
