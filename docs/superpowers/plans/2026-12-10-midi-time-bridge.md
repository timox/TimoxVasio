# MIDI time bridge implementation

1. Add timestamped receipt tests to the existing fake-backend patchbay suite; retain all untimed cases.
2. Carry host nanoseconds from Windows MIDI Services through the receive callback and patchbay. Convert valid future deadlines through the current audio sample grid and reuse BackendSink/SendAt. Keep late or absent times immediate and preserve timing without an audio reference.
3. Check MIDI clock regressions and multiword/remapping behavior. Build and run MidiPatchbayTests, MidiRoutingGraphTests and AudioTimebaseTests. Compile the enabled backend against installed SDK metadata if available.
4. Document behavior and the external transport/disabled-distribution limits; review the final diff.

Review focus: zero/late timestamps; integer overflow in QPC conversion; future timestamps without audio; rounding near current time; no added latency or changed payload on the legacy route path.

## Verification

- Observed the new deadline test fail with immediate output before implementation.
- Observed the event-time tempo test fail when callback jitter was used instead.
- MidiRoutingGraphTests, MidiPatchbayTests and AudioTimebaseTests passed in both the canonical MIDI-disabled build and the MIDI-enabled verification build.
- Built TimoxVirtualAsioEngine with Windows MIDI Services enabled from this repository in build_midi_time_bridge, using installed preview-11 SDK metadata and the existing local Ableton Link checkout. No dependency download, installation or packaging.
- No physical MIDI/audio latency measurements. The independent MIDI graph and existing distribution defaults are unchanged.
