# TimoxVasio 1.3.5 — manual graph profiles and diagnostics

Profiles save a routing graph and its channel counts. Load a profile from the catalog, then explicitly bind its nodes to running processes and physical drivers. Confirm any proposed channel adaptation; the ASIO application may need to reset its channels before connections become active.

**Migration:** routes are no longer restored by executable name. Connections belong to a process instance identified by PID and `processStart`. Legacy name-based configurations are kept aside and are not applied automatically. Recreate them as graph profiles and apply them manually. Default channel counts are global; an applied profile can impose different counts.

The API contract is now **2.0**; URLs remain under `/api/v1`. Integrations must use explicit profile bindings and process identity. See the [API quick start](API_QUICKSTART.md).

The graph profiler compares the master clock and its clients: callback cost, wait time, negotiated format and transport losses. Discarded timing samples are separate from audio losses. Routing diagnostics report unavailable endpoints, orphan connections, duplicates and loops.

The network client offers **PWAR or RTP L24**, with a PipeWire command in the interface. RTP can connect to a PipeWire peer without the PWAR relay. The module remains optional and alpha.

Routing changes still apply immediately. Cable drop targets and level meters have been improved. The workflow fetches remote commits before pushing the version update, and the React profiler compilation error is fixed.

Interface and engine: **1.3.5**; ASIO driver: **1.2.8**; PWAR: **0.1.0-alpha.1**. Windows x64, MIDI excluded, unsigned binaries. Verify downloads against `SHA256SUMS.txt`.

Download deliverables from **Actions > successful run > Summary > Artifacts**, archive `TimoxVasio-1.3.5-<sha>`. If draft release creation was selected, the files are also attached to that draft; publish it to make them public. See the [build guide](BUILD_UNIFIED_PREVIEW.md#build-on-github-actions).
