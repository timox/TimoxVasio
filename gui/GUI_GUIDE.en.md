# TimoxVasio user guide

[Français](GUI_GUIDE.md) | **English**

## Audio configuration

The interface shows physical ASIO drivers discovered by the engine and the single virtual driver, `TimoxVasio`. Select the physical driver, then choose a sample rate and buffer size from its advertised capabilities. The engine and TimoxVasio clients use the same sample rate and buffer size.

The API inventory shows connected applications with their PID, name, and channels actually allocated by each one. Available virtual endpoints correspond to these active channels. Physical ports are those returned by the driver after the sample rate is applied.

## Per-application channel profiles

The “Per-application channel profiles” panel reads and replaces the complete list through the documented `GET` and `PUT /api/v1/application-profiles` HTTP routes. A profile associates an executable name with separate input and output counts, each from 1 to 256. An empty list restores the 256/256 default; the initial `mixxx.exe` profile is 255/255.

The API returns clients whose advertised capability will change. Close and restart each listed application: an already initialized ASIO instance retains its counts until its next startup. Profiles do not reduce shared transport capacity or routes between applications.

If the panel reports that the route is unavailable (HTTP 404), rebuild and restart the connected engine with a version that includes the profiles API.

## Selection in an audio application

In an ASIO host, choose the ASIO sound API and then the `TimoxVasio` device. After installing the driver, close and restart the host to refresh its list. Mixxx 2.6 beta x64 currently removes this driver from its list because it advertises 256 inputs and outputs; see the [Mixxx compatibility analysis](../docs/mixxx-256-channel-compatibility.en.md). `TimoxVasio` remains visible for discovery even if the engine is not ready. To open an audio stream, start TimoxVasio and choose a clock in **Audio setup**.

## Routing

In **Routing**, the graph shows blocks and ports for the channels published by the engine. Connect an output to an input or choose **Create a new connection** from the background menu. The **Sources** and **Destinations** search fields suggest available channels. A connection is sent to the engine as soon as it is created or edited; the toolbar shows whether it applied or failed, and **Logs** keeps the routing journal. In the published 1.3.3, click **Apply configuration**.

Right-click a cable and to open **Modify connection…** (gain, mute), **Channel matrix…** and **Appearance…** (label, color, style). Right-click a block and choose **Appearance…** to set its palette and the style of its outgoing cables. An individual cable can use one of twelve shades of that palette. Its shade follows palette changes. **VU meter** badges show estimated loudness after gain and display a short label. Edit the connection to see its full label.

The **Circuit** style uses rounded corners to route around blocks when space allows. The arrow in the header collapses the block or reopens it with its connected ports visible. **+N unused ports** also shows the unused ports. **Expand all** opens every block and shows all of its ports.

The toolbar above the graph includes search, profiles, zoom, recentering, and automatic layout. **Graph view** groups block and connection actions. The sun or moon icon in the header changes the application theme. Each block palette and its cable variants adapt to the selected theme.

The light on an ASIO client block turns on when recent callbacks are observed. Click it to open **Performance → Applications** for that process. The cumulative counters appear alongside callback and frame rates for the last minute. A thinner amber line connects the last known readings on either side of missing data.

To check a route, choose **Add signal generator** from the graph background, then connect the generator output. Start the signal on the generator block. It follows active routes and their gain and mute settings.

## Windows audio and SSL 12

Configure bridges under **Audio setup → WASAPI**. Capture, output-mix copy, and process-copy options depend on the available endpoints. The [ASIO/WASAPI guide](../docs/ASIO_WASAPI_GUIDE.en.md) explains the signal paths.

If the optional SSL 12 module is installed, open **SSL 12** and choose **Check for SSL 360° processes**. Stop the listed processes before enabling **SSL 12 Direct Control**. Disable direct control before starting SSL 360° again.

![SSL 12 direct control showing meters and master levels for the four output pairs](../docs/images/ssl12-direct-control-1.3.0.png)

Distributed versions exclude the MIDI patchbay.

## WAV recording

Under **Recording**, choose two channels from the active routes and a WAV file path. Click **Start recording**, then **Stop recording** to finalize the stereo float32 file at the engine's sample rate.

## Performance

The “Performance” view reads `bufferHealth` from `GET /api/v1/state`: slowest physical callback, time available for one block, margin or overrun, delayed starts, processing overruns and observed callbacks over the last five-second window. The “Enable stage measurements” checkbox sends `performance.measurements.set`; collection, off at engine start, samples at most one callback in sixteen and publishes the mean, worst value and sample count of each stage (application call, ring write, ring wait, client read, routing, physical copy). Nothing is adjusted automatically. The [feature guide](../docs/FONCTIONS.en.md) explains how to read these values.

## API, logs, and engine lifecycle

The “API and Swagger” view shows the OpenAPI specification and WebSocket commands/events. Swagger UI, its styles, and the OpenAPI schemas are bundled with the application; display does not depend on a CDN. The WebSocket description comes from the `x-websocket` field in `openapi-v1.json`.

The “Logs” view lets users select the standard (`info`) or detailed (`debug`) level and refresh entries. Detailed mode records more control events. Entries are read through `GET /api/v1/diagnostics` and the level is saved through `PUT /api/v1/diagnostics`. The log is at `%LOCALAPPDATA%\TimoxVasio\logs\engine.log`, with up to four archives. The selected level is stored in `%LOCALAPPDATA%\TimoxVasio\diagnostics.json`. The **Start audio engine** and **Stop audio engine** buttons are in the application header.

Shutdown uses the `engine.stop` WebSocket command. It is refused while an ASIO client is connected. When Electron closes, the engine remains active and can continue serving audio applications; use “Stop engine” when no client is connected.

## Launch and development

See the [interface README](README.en.md) for Electron startup and development commands. The control contract is in the [JSON schema](../api/schemas/api-v1.json) and [OpenAPI](../api/openapi-v1.json).
