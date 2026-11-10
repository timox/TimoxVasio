# Requested Audio and SSL 12 Work Completion Plan

> **For agentic workers:** Use the native execution path and implement the tasks in order. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the four requested behavior areas, reuse existing implementations wherever possible instead of reinventing them, and leave a truthful evidence-based resumption report.

**Architecture:** Persist WASAPI process bridges by executable name and resolve all live matching instances into one logical graph source. Make the audio test generator an ordinary graph source that uses normal routes. Treat client-published internal routing as owned by the client and integrate it as explicit graph topology through ConAPI. Implement the SSL 12 logical mixer as host-owned state compiled into the documented gain matrix; keep USB access on the existing control worker. The SSL 12 control code is a greffable, optional TimoxVasio module: it can be omitted when no SSL 12 is used, and it can remain inactive when included. TimoxVasio's normal startup, audio and routing must work either way; SSL 12 must never become a core dependency.

**Tech Stack:** C++17 engine, WASAPI/Core Audio, Windows D2XX, API 1.1 JSON/WebSocket, Electron/React, existing CMake/Jest tests.

**Spec:** User-provided goals in `docs/superpowers/reports/2026-11-09-reprise-objectifs-incomplets.md`; SSL protocol facts in `docs/superpowers/specs/2026-11-08-ssl12-control-plugin-design.md` and the linked CC0 Douze `PROTOCOL.md`.

## Global constraints

- Preserve existing instance-bound `processLoopback` configurations when adding name-bound configurations.
- A name-bound bridge groups all matching live instances under one stable bridge ID and retains its configuration while no matching process is active.
- Never read or write audio, allocate, or wait on the audio callback.
- Test signal audio travels through normal graph routes and never bypasses route gain, mute, or validation.
- ConAPI-published client topology remains owned by the publishing client; Timox displays it as read-only and keeps ordinary routes on the process's actual ASIO ports.
- Apply Douze's SSL 12 mixer/control implementation within Timox's existing worker/API/UI, and record the source URL in the code and documentation.
- Preserve API 1.1 compatibility, current user data, authentication, the ASIO driver, and the pre-existing local artifact-lock edit.
- Before adding implementation, reuse the existing Timox code or the existing upstream implementation that already provides the requested behavior.
- A build alone does not prove behavior; offline contract tests and coordinated runtime/hardware evidence are required for their respective claims.

## Review focus

- Several instances with the same executable name appear under one logical process bridge without duplicate process-tree capture.
- A process stopping and restarting leaves configured routes intact and rebinds the logical bridge to every matching live instance.
- Test signal start/stop is safe under route changes and reaches only connected destinations.
- ConAPI topology updates, disconnects, revisions, channel maps, and stale clients do not leave ghost internal routes.
- SSL logical state, matrix writes, mute/solo restoration, send pan, and reconnect behavior remain coherent when requests overlap or a write fails.
- Device commands with no acknowledgement are reported as sent-only; acknowledged controls settle from device notifications.

### Task 1: Name-bound process bridge groups

**Files:** `include/wasapi_backend.h`, `include/wasapi_bridge_configuration.h`, `src/wasapi_bridge_configuration.cpp`, `src/wasapi_bridge_manager.cpp`, `include/audio_routing_runtime.h`, `src/audio_routing_runtime.cpp`, `src/control_api_server.cpp`, `api/schemas/api-v1.json`, `api/openapi-v1.json`, `gui/src/WasapiProcessList.js`, `gui/src/App.js`, related WASAPI/API/UI tests. The authoritative preview/package build compiles repository-root `src/`; `engine/src/` is a separate extracted tree and is not a substitute.

**Interface:** Add a name selector to the process-loopback configuration while preserving the existing PID/creation-time/path form for saved configurations. Normalize the selector to a case-insensitive executable basename. The manager resolves all active render-session processes with that basename and maintains one runtime source per configured bridge ID. The runtime sums their capture streams into the same graph ports. If no matches exist, publish unavailable status and keep desired routes/configuration.

- [ ] Add bridge-configuration tests for name selector validation, persistence round-trip, old instance-bound JSON, and mixed-selector rejection.
- [ ] Add manager tests for zero, one, and multiple name matches, process exit/restart, and duplicate child-tree avoidance.
- [ ] Implement logical group lifecycle and fixed-storage, callback-safe summing of all matching capture streams.
- [ ] Preserve one public bridge ID and one set of graph ports while summing per-process SPSC inputs; the existing runtime requires unique bridge IDs and IO generations, so a selector-only change is insufficient.
- [ ] Update Audio setup to create/restore one bridge per executable basename and show the current matched PIDs under that bridge.
- [ ] Correct the current UI claim that PID-bound bridges already follow an executable name.
- [ ] Run focused bridge manager, routing runtime, API, and GUI tests.

### Task 2: Graph-routable test signal

**Files:** `include/audio_routing_runtime.h`, `src/audio_routing_runtime.cpp`, `src/control_api_server.cpp`, `api/schemas/api-v1.json`, `api/openapi-v1.json`, `docs/API.md`, `gui/src/RoutingPatchbay.js`, its tests, and relevant engine runtime/API tests.

**Interface:** Add a synthetic source endpoint to the normal graph. `audio.testSignal.start` selects the fixed 1 kHz, −30 dBFS sine source; the active route set determines its destinations. It must be routable to every compatible input and does not require `client.routing.publish` or a special SCMixer path. Preserve the existing command as a compatible adapter where practical.

- [ ] Add route-runtime tests proving the source follows route gain/mute to physical outputs, ASIO inputs, and compatible WASAPI render destinations.
- [ ] Add API tests for invalid settings, start/stop idempotence, route replacement, and stop-on-engine-reset.
- [ ] Implement callback-safe signal generation from preallocated state and connect it as a normal graph source.
- [ ] Add a selectable test-source node and visible start/stop state in Routing.
- [ ] Run focused routing runtime, API contract, and GUI tests.

### Task 3: ConAPI internal topology integration

**Files:** `src/control_api_server.cpp`, `api/schemas/api-v1.json`, `api/openapi-v1.json`, `gui/src/RoutingPatchbay.js`, `gui/src/App.js`, `docs/API.md`, and new focused engine/UI fixtures.

**Interface:** Keep `client.routing.publish` as the client's full-snapshot proposal. Validate each report against its publishing connection and current process identity; expose the latest revision to state and WebSocket subscribers. Render the reported internal links as a read-only subgraph owned by the client. Keep ordinary Timox connections on the process's real ASIO input/output ports.

- [x] Inspect the SCmix serializer at `timox/SCMixer/engine/src/runtime/timoxvasio-client.js`; document its exact fields/channel numbering and mirror its `master`/`cue` report in the API test fixture. Live publication is still unverified.
- [x] Add API tests for valid SCMixer-shaped publication, duplicate IDs, invalid channels, stale revisions, client disconnect, and exact process-name matching.
- [x] Add GUI tests proving internal source-to-master/cue and bus-to-output links render, refresh on a new revision, and are removed on disconnect.
- [ ] Ensure route edits use the process's real ASIO ports and never mutate client-owned internal routes.
- [x] Run focused ConAPI and RoutingPatchbay tests (`ApplicationProfilesApiTests.exe`; `RoutingPatchbay.test.js`, 19/19).

### Task 4: SSL 12 logical mixer state and matrix compiler

**Files:** `include/ssl12_control.h`, `src/ssl12_control.cpp`, `include/ssl12_protocol.h`, `src/ssl12_protocol.cpp`, `src/control_api_server.cpp`, `api/schemas/api-v1.json`, `api/openapi-v1.json`, `gui/src/Ssl12Workspace.js`, its CSS/tests, and a persistent SSL 12 state store following existing configuration patterns.

**Interface:** Keep the SSL 12 module optional both at integration and activation: Timox must run without the module included; an included module may stay inactive until enabled, performs no D2XX probing while disabled, and does not gate audio startup or routing. Add byte-level TX/RX diagnostics through the existing engine log at Debug level. Add host-owned logical mixer state for the eight strips and output buses. Each strip stores fader, pan, mute, solo and three auxiliary send levels; the compiler derives the L/R gain-matrix cells and emits bounded `0x6b` continuous writes on the control worker. Keep device state separate from desired logical state and sent-only values. Preserve the existing direct device controls.

- [ ] Inventory the controls and behavior already implemented by Douze, then record the Timox transport/API adaptations and any behavior Douze does not implement.
- [ ] Add pure unit tests for matrix cell addressing, linear gain conversion, constant-power pan, mono/stereo source mapping, mute, solo, and restoration after solo/cut.
- [ ] Add fake-transport tests for queue ordering, failed partial batches, device acknowledgements, and no-ack sent state. (Current tests cover exact writes and persisted-state replay after a new control session.)
- [x] Verify Timox builds with SSL support omitted; verify an included but disabled extension makes no D2XX calls and enabled Debug diagnostics record outgoing and incoming exchange bytes.
- [x] Persist the host-owned strip/send state atomically and replay its matrix and sends after connection/reconnection, without changing the ASIO or audio routing paths.
- [ ] Expose validated additive API operations and GUI controls for each confirmed strip, send, bus and monitoring operation in the recovered surface.
- [x] Reuse Douze's loopback values and bus/source mappings: all nine loopback source values are exposed in the worker/API/GUI, and the mixer compiler already uses the documented source slots and send buses.
- [x] Add Douze's headphone A/B Mono, Cut and Follow Mix 1–2 mode writes (`0x6b/0x07`) through the worker/API/UI; expose last-sent values without claiming device acknowledgement.
- [ ] Run focused SSL protocol, control, API-schema, and GUI tests.

### Task 5: Coordinated runtime and SSL 12 qualification

**Files:** `docs/superpowers/reports/2026-11-09-reprise-objectifs-incomplets.md`, focused qualification evidence under `docs/superpowers/reports/`, and build artifacts only after source verification.

- [ ] Verify engine API reports all process instances grouped by the configured executable name and the graph route survives restart.
- [ ] Verify the test source reaches its normal routed destinations and stops cleanly without starting unintended outputs.
- [ ] Verify a real SCmix ConAPI publication through engine state, WebSocket event, GUI graph, and ordinary routes through its actual ASIO ports.
- [ ] With the SSL 12 connected and the audio session coordinated, verify each supported read/write control against device readback or its sent-only contract; record the actual results.
- [ ] Verify Timox starts and routes audio with the optional SSL 12 module disabled and with no SSL card attached; confirm D2XX traffic appears only while enabled and Debug logging is active.
- [x] Run the React suite (24/24 suites, 170/170 tests) and GUI/API contract checks (7/7) after the current UI/source changes. Re-run release preflight after any packaging-input changes.
- [ ] Compare built/packaged binaries by canonical path, timestamp and SHA-256; do not create or publish a release.
- [ ] Update the reprise report from evidence and leave any unverified hardware or ConAPI cases explicitly open.
