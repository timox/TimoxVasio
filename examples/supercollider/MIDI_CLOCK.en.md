# SuperCollider MIDI Clock

[Français](MIDI_CLOCK.md) · English

The [three-band Renoise → SuperCollider → Ableton chain](timox_chaine.scd) loads [horloge_midi.scd](horloge_midi.scd). The script generates MIDI Clock at 24 pulses per quarter note. Its initial tempo is 120 BPM. The granular return runs independently.

The script estimates audio clock drift from the sample position reported by scsynth over a ten-second window. It adjusts the clock tempo by up to ±50 ppm. Changing the BPM also sets the high-band echo delay to an eighth note, limited to 50 ms–1 s.

Loading the script leaves MIDI transmission stopped. Transmission starts on request once a MIDI destination is configured and an audio clock estimate is available. It stops if the audio reference is more than two seconds old.
