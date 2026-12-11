# MIDI virtual router implementation

1. Backend: extend persisted configuration/status with the agreed bridge contract; validate bindings and internal routing; compile assigned ports into the existing routing runtime; introduce a generation-bound frame event at ingress and decode it at egress. Add tests for persistence, filtering, direct bypass, disable/no-clock, unavailable bindings and sample timing.
2. Frontend: consume the agreed contract, add contextual assignments/module control, show bridge aliases in a synchronized domain and ordinary ports outside with assignment links. Preserve route editing and saved layouts; test meaningful interactions and domain boundaries.
3. Integration: update API schemas/contracts and bilingual MIDI docs; verify MIDI-enabled and explicit OFF builds, GUI tests and contracts; enable canonical MIDI build support without packaging or installation. Review the combined diff and inspect the rendered UI if the available runtime permits.

Review focus: no automatic changes to old routes; reject cross-domain cables and nested bindings; late MIDI and clock restarts; disabled/unavailable bridge must never be shown active; assignment removal must not silently destroy unrelated routes.
