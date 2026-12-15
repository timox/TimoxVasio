# MIDI virtual router and synchronized domain

Approved intent: keep the MIDI graph independent from audio. The bridge is an optional virtual router at the boundary of an explicitly drawn synchronized domain. Assign ordinary physical or application MIDI ports to it; it exposes internal representations of those ports, not new Windows devices. Direct ordinary routes remain available outside the domain.

## Shared configuration and status contract

Optional `bridge: { enabled: boolean, ports: [{ id, name, portId }] }` in MIDI configuration; absent means disabled with no bindings for backward compatibility. Binding id uses the existing virtual-port identifier restrictions; names are short printable display names. `portId` names a native `midi:port:...` or ordinary `midi:virtual:...` port, never another bridge port or engine clock. Duplicate ids and duplicate bound port ids are rejected.

Each binding exposes `midi:bridge:<id>` in existing status `ports`, with `kind: "bridge"`, `endpointId` holding the bound ordinary port id, mirrored source/destination capabilities, online/open state and counters. Missing ports retain inactive bindings. Bridge routes may connect internal bridge ports to each other or the engine clock, not directly to ordinary ports: the binding is the explicit boundary crossing. Existing routes retain their behavior.

Ordinary receive processing remains independent. When enabled with a running reference, a bound receive message is additionally encapsulated as an event positioned in reference frames with a clock generation. Internal routing reuses existing filters/transposition. At a bound output, convert the event frame time back through the same reference generation and emit ordinary MIDI using existing scheduled output; late events emit immediately. No reference means synchronized paths wait/drop incoming live events rather than silently pretending to synchronize; direct routes continue. No audio-thread allocation or locking is added.

## Interface

Reuse the existing MIDI graph styling and context-menu/modal workflow. Draw a labeled synchronized domain containing the internal bridge-port representations (and engine clock when displayed). Keep ordinary devices/apps outside; show non-editable assignment links to the boundary. One persistent module block exposes enabled/disabled/waiting/unavailable state and the reference. Its context menu opens an assignment dialog and real enable/disable action persisted through the MIDI API. No permanent properties panel or contextual sidebar details. No fake cable endpoints, duplicate OS MIDI devices or silent destructive migration.

## Activation and limits

Enable MIDI for the canonical engine build configuration after validating the implementation; retain explicit OFF builds and unavailable-service handling. Packaging/installation is not requested. No guarantee of physical synthesis latency or recovery of already late input.
