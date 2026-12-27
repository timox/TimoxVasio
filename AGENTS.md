# TimoxVasio repository guide

## Active repository
- The root is the directory returned by `git rev-parse --show-toplevel` in this clone.
- Keep changes within this public repository.
- Before any build or installation, confirm the root with `git rev-parse --show-toplevel` and read `git status`.

## Canonical binaries and paths
| Component | Role | Build | Distribution |
|---|---|---|---|
| `TimoxVasio.dll` | ASIO driver loaded by applications | `build_driver_110\Release\TimoxVasio.dll` | Embedded in Setup and available in `gui\dist\TimoxVasio Driver 1.2.10.zip` |
| `TimoxVirtualAsioEngine.exe` | Audio engine and API server | `build_codex_110\Release\TimoxVirtualAsioEngine.exe` | Embedded under `resources\backend\` in both Electron executables |
| `Timox VASIO Control` | Electron interface | Sources in `gui\` | `gui\dist\TimoxVasio-<version>-Setup.exe` |

Electron uses the engine in `build_codex_110\Release` during development and packaging. The packaged application launches it from `process.resourcesPath\backend`. Electron Setup installs the interface, engine, and ASIO DLL, and registers the driver with administrator rights. The ZIP remains available for manual driver installation.

The 1.2.10 driver installs to `C:\Program Files\Steinberg\VirtualASIO\1.2.10\TimoxVasio.dll`. This versioned path allows registration while another application still holds an older DLL open. Restart that application to load the new version.

## Provenance
- Never select a binary by name alone. Check its path, timestamp, and SHA-256.
- Compare the packaged engine with the built engine and the driver in both Setup and ZIP with the built driver.
- If a file is missing or its hash differs, stop packaging and rebuild the relevant component.
- `gui\dist\win-unpacked\resources\backend\TimoxVirtualAsioEngine.exe` is a control copy, not a separate deliverable.

## Design system
- Before changing the interface, read `design/LISEZMOI.md`: the reference design system lives in `design/design-system/`, the application theme in `gui/src/theme/`, and `gui/src/theme/design-tokens.test.js` keeps them aligned.

## Mandatory interface rule
- The left navigation contains sections and global state/actions only. Never place contextual process, channel, connection, or selection details there.
- Routing object actions originate in the context menu of the background, process, or cable. Their detail forms open in modal dialogs.
- Never render a permanent connection-properties panel beside the graph, on either side. Selecting a cable alone must not open a detail panel or dialog.
- Keep this rule across screen sizes and future changes unless the user explicitly changes it.


## One-way routing publications — user decision, 2026-12-27
- No redundant processing or tests justified as reliability or security. One authoritative implementation and one proof per distinct invariant; fail fast, without fallback, retry or auxiliary cache.
- Send `client.routing.publish` once without an envelope ID, without waiting for an acknowledgement and without automatic state reads. An explicitly requested verification is one separate GET state call. Do not turn a state-change event or an old revision into a read loop or a simulated acknowledgement.
- Keep the actual audio state, a sent declaration and an observed rejection distinct. A legacy acknowledged publication is not an allowed fallback for new clients.

## Mandatory invariant: one path, fail fast
- If an engine, route, device, identity, capacity or revision changes and invalidates an operation already in progress, abort that operation immediately with an explicit error identifying the operation and expected/observed condition. Do not repair, re-read to check again, retry, wait for the inconsistency to disappear, substitute defaults or adapt parameters silently. A new attempt requires a new explicit request.
- Normal state changes are events, not confirmations. Waiting for a necessary event may use a single deadline; no polling or automatic replay. Any requested state read is a single snapshot. Do not treat an error, unavailable state or inconsistent data as a valid empty result.
- Cleanup may release only actually engaged resources; it is not an alternative execution path. Report cleanup failures separately. Do not interrupt the real-time audio stream to hide a control-plane design error.
- This applies to every component, GUI, SDK, examples, standalone tools and tests. One source of truth, one execution path, one proof per distinct invariant. No additional cache, duplicate validation or defensive fallback. Exceptions require the user's explicit decision based on a demonstrated constraint.

## Mandatory reuse — upstream open-source audio references

User decision (2026-12-27): **do not implement something that has already been implemented**. This applies to every agent (architecture, software, DSP, integration and tests), in addition to the skills and fail-fast rules.

- Before designing, modifying or optimizing any processing, systematically search SCMixer, TimoxVasio, their existing libraries and relevant free/open-source audio projects. Reuse an existing implementation and its contract; eliminate competing implementations without adding redundant wrappers, caches or fallback paths.
- For every audio decision, consult relevant upstream source and documentation: [ALSA](https://alsa.alsa-project.org/alsa-doc/alsa-lib/pcm.html) ([alsa-lib](https://github.com/alsa-project/alsa-lib), PCM parameters, buffers and clocks), [PulseAudio](https://gitlab.freedesktop.org/pulseaudio/pulseaudio) (streams, states and control), [PipeWire](https://gitlab.freedesktop.org/pipewire/pipewire) (graph, ports, negotiation and real-time scheduling), [Mixxx](https://github.com/mixxxdj/mixxx) (cross-platform DJ engine, mixing, routing, DSP and architecture). For specialized DSP, consult the relevant existing free/open-source library or project as well, e.g. SuperCollider.
- For every audio PR, record the upstream project, version/tag or commit SHA, file/symbol and reference behavior, existing local implementation, reuse decision and constraints. Naming a project or a skill is not evidence. If no equivalent exists, document the search and gap before proposing new code.
- If an existing implementation cannot be integrated (license, real-time constraint, platform, dependency or contract), stop and present evidence to the user. No reimplementation, divergent adaptation or new structural dependency without the user's explicit decision. Respect licensing, attribution and distribution obligations; do not copy upstream code blindly.
- These projects are references to study, not dependencies to add indiscriminately. Upstream patterns do not override the user's one-path, event-driven, no-publication-acknowledgement, fail-fast, no-retry, no-fallback, no-cache and no-redundant-tests requirements.
