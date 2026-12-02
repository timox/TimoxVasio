# SSL 12 Control Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an integrated SSL 12 control module that exposes its mixer and hardware capabilities in TimoxVasio.

**Architecture:** Statically register an SSL-specific module in the existing monorepo and expose it through additive API 1.1 contracts and a dedicated GUI surface. Keep all USB control off audio threads; do not introduce a general dynamic plugin loader. Start with Windows transport feasibility and read-only identity before enabling writes.

**Tech Stack:** Existing C++17 engine, Windows device/USB APIs selected by the feasibility task, Electron/React GUI, existing API 1.1 schema and test infrastructure.

**Spec:** `docs/superpowers/specs/2026-11-08-ssl12-control-plugin-design.md`.

## Global Constraints

- Keep all source changes inside TimoxVasio.
- Reuse Douze's existing SSL 12 mixer/control implementation as the module baseline, preserve the source URL, and adapt only the transport/integration needed by Timox on Windows.
- Keep the SSL audio/ASIO driver untouched; SSL 360 need not coexist with TimoxVasio.
- Do not install, replace, detach, or rebind a USB control-interface driver without explicit approval for that exact system change.
- Reuse Douze's existing SSL 12 control behavior and command implementation where present; adapt its Linux/libusb transport to the optional Timox Windows transport.
- USB and UI work must never run on audio callbacks.
- SSL module failure must not stop generic audio routing.
- Preserve API 1.1 compatibility, authentication, user data, and single-instance behavior.
- Do not start GUI/audio processes or qualify physical hardware without coordinated explicit request.

## Review Focus

- SSL Control I/F is claimed by the Windows SSL driver: report the needed control-only access change without touching the audio driver.
- Device disconnect or access denial: retain engine routing and report module status.
- Malformed/checksum-invalid USB frames: reject safely without applying partial state.
- Unsupported firmware/device identity: keep the module read-only or unavailable.
- SSL controls and engine ASIO/WASAPI routing: no implicit cross-configuration changes.

### Task 1: Windows control-interface feasibility

**Files:**
- Create: `docs/superpowers/reports/2026-11-08-ssl12-windows-control-feasibility.md`
- Inspect: `engine/CMakeLists.txt`, `gui/package.json`, existing Windows device access and packaging rules.

**Interfaces:**
- Produces a documented decision on a supported Windows access method; SSL 360 coexistence is not required.
- Does not modify device drivers or communicate with the card beyond read-only identity.

- [ ] Confirm the exact TimoxVasio repository root and clean/dirty status before any build or install.
- [ ] Inspect available Windows API and packaging conventions; document the proposed transport, driver ownership, and coexistence evidence.
- [ ] SSL 360 may be closed; if access requires installing/rebinding a control-only driver, document the exact device/interface and consequences, then stop before the system change.
- [ ] Record whether physical hardware validation is still required before implementation.

### Task 2: Offline protocol codec

**Files:**
- Create: `engine/include/ssl12_protocol.h`
- Create: `engine/src/ssl12_protocol.cpp`
- Create: `engine/tests/ssl12_protocol_tests.cpp`
- Modify: `engine/CMakeLists.txt`

**Interfaces:**
- `ssl12::EncodeFrame(uint8_t opcode, std::span<const uint8_t> payload) -> std::vector<uint8_t>` is not available under C++17; use pointer/size inputs instead: `EncodeFrame(uint8_t opcode, const uint8_t* payload, size_t size)`.
- `ssl12::FrameDecoder::Feed(const uint8_t* bytes, size_t size) -> std::vector<Frame>` strips USB packet headers, reassembles split frames, validates lengths/checksums, and skips idle heartbeats.

- [ ] Add failing tests for checksum encoding, fragmented frames, multiple frames, heartbeat packets, invalid header, truncated frame, oversized length, and checksum rejection.
- [ ] Run the focused codec test and confirm the new assertions fail.
- [ ] Reuse Douze's command encoders and protocol behavior, adapting them to Timox's transport; cap retained incomplete-frame data to one maximum-length frame.
- [ ] Run the focused codec test and verify all cases pass.

### Task 3: SSL 12 control session and state model

**Files:**
- Create: `engine/include/ssl12_control.h`
- Create: `engine/src/ssl12_control.cpp`
- Create: `engine/tests/ssl12_control_tests.cpp`
- Modify: `engine/CMakeLists.txt`

**Interfaces:**
- `Ssl12Control` exposes `Connect`, `Disconnect`, `Snapshot`, and validated setter methods for controls supported by the existing Douze implementation and Timox integration.
- Platform I/O is behind `Ssl12Transport`; production implementation is chosen only from Task 1’s documented supported method. Tests use a fake transport.

- [ ] Add fake-transport tests for discovery states, handshake failure, disconnect, command validation, and snapshot updates.
- [x] Implement a single control worker that owns the device session, performs the captured handshake, parses notifications, and publishes snapshots.
- [x] Implement captured I/O Mode and documented preamp boolean operations; USB I/O never runs on audio callbacks.
- [x] Add documented monitor switches (phase invert left, mono, dim, cut, ALT, ALT speaker enable) with readback; require ALT speaker enable before selecting ALT.
- [x] Add the four documented bus master faders; preserve the distinction between the last value sent and hardware readback because continuous writes are unacknowledged.
- [x] Confirm I/O Mode GET/SET from coordinated captures: GET `0x6b/0x03`, response `0x6c/0x05`, SET `0x6b/0x07`, control `0x000e`, instance `0`; `0` disables and `1` enables. The offline codec now encodes both requests and decodes the state response.
- [x] Decode the observed SSL hardware peak-meter notification for analog inputs and the four stereo output buses; publish dBFS snapshots without adding work to the audio callback.
- [x] Read the current device sample rate from the observed `0x6c/0x11` notification; leave unidentified clock fields untouched.
- [x] Retain a bounded history of the same status notification, expose unidentified words as raw values, and count changes across consecutive observations for correlation.
- [x] Implement D2XX session initialization, keepalive, I/O Mode, and supported preamp controls.
- [x] Add verified USER button assignment writes for buttons 1–3 and function values 0–5; expose last-sent state without claiming readback. Exclude the unverified value 6.
- [x] Clarify that analog preamp gain is hardware-knob-only; label Timox input faders as digital mixer level.
- [ ] Add fake-transport tests and validate connection/reconnect, acknowledgement, malformed frames, and disconnect behavior.
- [ ] Validate GET/SET behavior against the SSL 12 with a coordinated capture.

### Task 4: Additive API 1.1 contract

**Files:**
- Modify: `engine/src/control_api_server.cpp`
- Modify: `api/schemas/api-v1.json`
- Modify: `api/openapi-v1.json`
- Modify: API contract tests and `docs/API.md`

**Interfaces:**
- Add `GET /api/v1/devices/ssl12` for a snapshot and `PUT /api/v1/devices/ssl12` for validated control changes.
- Return explicit availability, identity/firmware, state, and error fields. Keep schema additions optional to existing clients.

- [ ] Add API tests for unavailable device, invalid values, and acknowledged control using the fake transport.
- [x] Implement additive GET/PUT routes; PUT returns 202 after queueing, and GET reports the worker snapshot.
- [x] Extend GET/PUT state and request schema for monitor controls.
- [x] Add a validated bus master level request and report requested values as sent-only state.
- [x] Add the loopback values implemented by the reused SSL control behavior as sent-only state; keep device acknowledgement distinct from last-sent state.
- [x] Add output bus master faders with the protocol's linear u32 encoding; expose the last sent value separately because these writes have no SSL acknowledgement.
- [x] Expose latest SSL hardware peak readings as an optional additive meter object in the API state.
- [x] Expose actual device sample rate as an optional API state field, without inferring its clock source.
- [x] Expose raw unknown status words, their change counts, and the latest 32 observations through the API.
- [x] Add the documented USER button assignment request and last-sent state to the additive API contract.
- [x] Update the API 1.1 OpenAPI and JSON schema and document the routes.
- [ ] Run focused API/schema tests and confirm API 1.1 clients remain compatible.

### Task 5: SSL 12 module UI

**Files:**
- Create: `gui/src/Ssl12Workspace.js`
- Create: `gui/src/Ssl12Workspace.css`
- Modify: `gui/src/App.js`
- Create: `gui/src/Ssl12Workspace.test.js`

**Interfaces:**
- The workspace consumes only the preload API methods for SSL 12 snapshot and control changes.
- Group UI by the physical SSL 12 surface: analog preamps, playback returns/buses, monitoring/device settings, and hardware buttons.

- [ ] Add UI tests for unavailable device, control submission, state acknowledgement, and disconnect.
- [x] Show I/O Mode and preamp controls only after readback, including the fixed-routing consequence.
- [x] Add monitor switches and gate ALT until ALT speaker output is enabled.
- [x] Add master level controls for Monitor, Line 3–4, Headphones A and B, clearly labeling the values as sent rather than read back.
- [x] Display SSL hardware input and output peak meters separately from Timox routed-audio meters.
- [x] Display the sample rate reported by the SSL 12 device.
- [x] Show unknown status words and their recent observation history in a collapsed diagnostic section.
- [x] Add USER button assignment controls with visible last-sent-only state.
- [x] Add the SSL 12 workspace to global section navigation; it does not alter generic graph navigation.
- [x] Production React build succeeds; focused React tests remain to run.

### Task 6: Packaging and verification

**Files:**
- Modify: `gui/artifacts.lock.json` only if a pinned native helper is required; prefer no new binary/helper dependency.
- Modify: release docs only where needed for the SSL 12 device requirements.

- [ ] Verify the repository root and `git status` before building.
- [ ] Run focused codec, control, API, and UI tests, then the required build/preflight.
- [ ] Produce a non-release preview only after all required artifact pins and hashes validate.
- [ ] Do not run GUI/audio or physical hardware qualification without the explicit coordination requested by the repository guide.
