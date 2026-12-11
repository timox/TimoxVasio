# MIDI time bridge

Implement the bridge requested after the audio/MIDI timing discussion: preserve MIDI 1.0 messages and their timing between ordinary Windows MIDI endpoints and the engine's audio timebase.

## Approach

Extend the existing Windows MIDI Services backend, AudioTimebase and MidiPatchbay. Reuse scheduled SendAt output, filtering, channel remapping and transposition. A separate transport or an audio-thread MIDI queue would duplicate these facilities without an internal instrument consuming block events today.

Receive callbacks carry host nanoseconds (zero means unavailable). Convert timestamped events to the nearest audio sample with the current reference mapping, then back to the host deadline for ordinary MIDI output. Preserve host deadlines when no audio reference runs. Late or untimestamped messages go immediately; no block-sized latency is imposed on live playing. Existing generated/reclocked MIDI Clock remains supported.

No UI, persistence, driver protocol, packaging or default MIDI enablement changes. Windows MIDI Services performs endpoint format conversion; sample-accurate sound production by external devices is outside the bridge's guarantee. Audio restarts must not replay old frame positions: each received event uses one mapping snapshot.

The MIDI graph remains independent, as explicitly requested during implementation. Do not attach its ports to audio process nodes in this change. Timing remains automatic without additional user-facing technical settings.

## Validation

Exercise future deadlines, sample rounding with card drift, late/missing timestamps, stopped and software reference clocks, filtering, channel/group remapping, multiword messages and existing MIDI clock tests. Compile the enabled Windows backend when the installed SDK permits. Hardware latency calibration is not part of this change.
