# TimoxVasio 1.3.2 — multi-instance routing

ASIO clients with the same executable name can have separate routes. Disconnecting one client leaves the others’ indices unchanged. Existing name-based routes target the first ordinary instance. The ASIO driver remains at version 1.2.7.

A launcher can claim a logical index for its server. Once the driver opens, read its PID and `routingProcessStart` from `GET /api/v1/state`, then send `PUT /api/v1/application-instances` with `{"pid":1234,"processStart":"<value from state>","index":2}`. Apply routes using that PID’s ports. An identical claim is idempotent. A stale PID or an occupied index for the same executable returns HTTP 409.

The claim lasts until the client disconnects or the engine restarts. Reclaim the same index on reconnect. Saved routes wait for their claimed index. Automatic indices follow attachment order and are separate from claimed indices.

Windows x64 release based on stable 1.3.1, excluding the MIDI candidate. The installer is unsigned.
