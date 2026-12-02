# Optional SSL 12 Module Implementation Plan

> **For agentic workers:** execute task by task in this session; keep changes small and review each boundary.

**Goal:** Make SSL 12 hardware control an independently installable companion that does not add SSL-specific code or endpoints to the TimoxVasio engine.

**Architecture:** A dedicated local companion executable owns SSL 12 protocol, USB transport, and device API. A separate companion UI uses that API and may read generic routing state from the engine. The installer exposes the companion as an optional component.

**Tech Stack:** Existing C++17 engine and Windows transport, existing HTTP library, React/Electron UI, electron-builder NSIS installer.

**Spec:** `docs/superpowers/specs/2026-11-29-ssl12-optional-module-design.md`

## Global Constraints

- The ASIO driver and generic audio-routing engine remain independent of SSL 12.
- The SSL 12 module binds only to loopback and starts only when launched.
- Stable driver 1.2.7 remains unchanged; no release or hardware qualification is part of this change.
- Installer omission must leave a usable core application and must not remove user data on upgrade/uninstall.

## Review Focus

- Module omitted: core engine starts and serves generic API without SSL-specific routes.
- Module installed but device absent: companion reports unavailable and core audio remains unaffected.
- Companion absent or stopped: core UI and routing keep working.
- Upgrade/uninstall: selected module files and user preferences are handled without deleting unrelated data.
- Installer silent mode: optional component selection has a deterministic documented default.

## File Map

- `src/control_api_server.cpp`, `CMakeLists.txt`: remove device ownership and SSL endpoints from the core engine.
- `src/ssl12_control.*`, `src/ssl12_transport_win32.cpp`, new `ssl12-module/`: build the companion API process from the extracted hardware control.
- `gui/src/App.js`, `gui/src/Ssl12Workspace.js`, new companion entry point: remove SSL controls from the core app and host them in the optional companion.
- `gui/package.json`, `gui/assets/installer.nsh`, installer scripts: package and conditionally install/shortcut the companion.
- `api/`, `gui/api/`, release docs and artifact manifest: keep only the generic engine contract in core and document component provenance.

## Tasks

### Task 1: Extract a standalone SSL 12 control service

Create an executable that owns `Ssl12Control`, its Win32 transport and the existing SSL 12 HTTP contract on loopback. Give the service a deterministic local discovery mechanism for its companion UI. Keep the same validation and error responses. Ensure its startup does not start or configure the audio engine.

### Task 2: Remove SSL 12 ownership from TimoxVasio engine

Remove SSL 12 sources, endpoint handlers, schemas and compile-time stubs from the core engine. Preserve generic routing endpoints and API version behavior. Remove `TIMOX_ENABLE_SSL12` once no consumer depends on it.

### Task 3: Separate the SSL 12 interface

Move the SSL 12 workspace into a dedicated companion entry point and product identity. Remove the SSL 12 navigation and workspace from Timox VASIO Control. Keep any generic route summaries read-only through the existing engine API.

### Task 4: Make the companion an installer component

Package the companion executable and UI as an optional NSIS component with a Start Menu entry. Omission leaves only the core app and driver installed. Preserve the existing driver registration, upgrade handling, and user data. Pick and document the component default in interactive and silent installs.

### Task 5: Reconcile packaging metadata and documentation

Update build scripts, artifact locks, version/provenance checks, release notes and user docs to represent the separate module. Build only from committed verified inputs; do not claim hardware qualification.

## Verification

Use the existing project checks for the generic engine, companion service, renderer and package verifier. Verify both installer selections and inspect packaged paths and hashes. Do not install or launch the package or access SSL 12 hardware as part of automated checks.
