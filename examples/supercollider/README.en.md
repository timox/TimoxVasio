# Using TimoxVasio with SuperCollider

[Français](README.md) · English

## A granular effects return in Renoise

Keep the dry snare on the Renoise Master and bring in a stereo grain tail on its own fader. Only the monitor mix needs physical outputs. TimoxVasio carries the send and return between the applications.

```mermaid
flowchart LR
    C["Snare"] --> M["Renoise Master"]
    C -->|"#Send · Keep Source"| E["To SC · outputs 3–4"]
    E -->|"TimoxVasio · SC inputs 11–12"| SC["SuperCollider · grains"]
    SC -->|"TimoxVasio · SC outputs 5–6"| R["SC Grains · Renoise inputs 1–2"]
    R --> M
    M -->|"TimoxVasio · Renoise outputs 1–2"| H["Stereo monitors"]
```

### Start SuperCollider

In TimoxVasio Control, start the engine with your usual monitor outputs. The example session ran at 48 kHz with a 512-frame buffer. In the application profiles, allocate at least **2 inputs and 4 outputs** to `Renoise.exe` and **12 inputs and 6 outputs** to `scsynth.exe`. After changing a profile, reopen the ASIO driver in Renoise and restart SuperCollider so the new channels become available.

Run this command in PowerShell from the repository root. Adjust the executable path to match your installation and wait for `SuperCollider 3 server ready`.

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' -D .\examples\supercollider\grains_renoise.scd 11 5
```

The arguments `11 5` select SC inputs **11–12** and outputs **5–6**, which were free in the example session. On an empty graph, omit both arguments to use **1–2** in each direction and change the SC channels in the table accordingly. If SuperCollider lists the driver under a different name from `ASIO : TimoxVasio`, set `$env:TIMOX_DEVICE` to that name before starting the script.

### Connect the TimoxVasio graph

| Signal | Source | Destination |
|---|---|---|
| Effects send | Renoise OUT **3–4** | scsynth IN **11–12** |
| Effects return | scsynth OUT **5–6** | Renoise IN **1–2** |
| Monitor mix | Renoise OUT **1–2** | Physical monitor outputs L/R |

### Set up three tracks in Renoise

1. **Snare** — Route the track to the Master. Add a `#Send` targeting a send track named **To SC**. Select **Keep Source** to retain the dry snare.
2. **To SC** — In the mixer, assign this send track to the TimoxVasio output pair **3–4**.
3. **SC Grains** — Create a regular track and lower its fader. Add a stereo `#Line Input` on inputs **1–2** in **L+R** mode. Route this track to the Master and the Master to outputs **1–2**.

Play a few widely spaced snare hits. Raise the snare send, then the **SC Grains** fader. Listen for grains after each hit. Muting the return should remove the tail while leaving the dry snare audible.

### Control the feedback

In the example song, **S02** sends audio to SC and **Track 04** receives the grains. Two paths can feed the grains back into the effect. The multiband send on **Track 04** feeds **S01 → S02**. The `#Line Input` on **S03** also receives inputs **1–2** and sends them to outputs **3–4**.

For a single pass, leave the line input on **Track 04** active, disable its multiband send and mute **S03**. To add feedback, leave that multiband send disabled, lower the **S03** fader fully, unmute the track and raise it slowly. **Track 04** now controls the level you hear and **S03** controls how much signal goes around again. Lower **S03** if repeats grow louder after the last hit.

## Multiband compressor

Send a stereo DAW output through TimoxVasio to SuperCollider. The compressor splits the signal into three bands with fourth-order Linkwitz–Riley crossovers, applies compression and gain per band, then limits the output and sends it to the selected monitor pair. To process a single Renoise track from PowerShell, follow the [command-line compressor guide](../../docs/RENOISE_SUPERCOLLIDER_CLI.en.md). For local API commands, see the [offline web interface](../api-web/README.md).

## Files

| File | Purpose |
|---|---|
| `timox_compresseur.scd` | Start the server and open the compressor controls |
| `compresseur_def.scd` | Shared `\timoxCompresseur` SynthDef for live and offline use |
| `render_wav.scd` | Render a stereo WAV offline |
| `pilotage/pilote.mjs` | Control the TimoxVasio API and compressor from Node.js |
| `timox_chaine.scd` | Run the three-pair Renoise → SuperCollider → Ableton demo |
| `chaine_def.scd` | Apply independent saturation, pitch shift and echo |
| `horloge_midi.scd` | Generate MIDI Clock corrected against the measured audio clock |
| `render_chaine_wav.scd` | Render the six-channel chain offline |

## Renoise → SuperCollider → Ableton

The six ASIO inputs carry low, mid and high bands in stereo. SC applies soft saturation to the lows, pitch shift to the mids and echo to the highs. It returns six channels in the same order. Ableton receives each pair on a separate track and mixes them to its Master. Choose channel numbers in Control. Track names in either DAW are up to you.

1. In TimoxVasio Control, select the SSL physical driver used in this demo. Set a common sample rate and block size for the three applications.
2. Route three Renoise pairs to `scsynth.exe` inputs 1–6, SC outputs 1–6 to three Ableton pairs, and the Ableton Master to the SSL. Verify each route before playback.
3. Close any existing SC server. Open `timox_chaine.scd` in the IDE and run the entire block with Ctrl+Enter. It opens TimoxVasio with six inputs and six outputs.
4. Select the corresponding stereo outputs in Renoise and stereo inputs in Ableton. An Ableton return to Renoise would create a loop in this demo.

Adjust audio node `2000` from the SC interpreter:

```supercollider
s.sendMsg('/n_set', 2000, 'pitch', 7);      // mids: +7 semitones, suggested range -12 to +12
s.sendMsg('/n_set', 2000, 'drive', 3);      // lows: saturation, value >= 1
s.sendMsg('/n_set', 2000, 'echoDecay', 2);  // highs: tail length in seconds
s.sendMsg('/n_set', 2000, 'midBypass', 1);  // bypass pitch shifting
```

### MIDI Clock

The chain loads `horloge_midi.scd`. It measures sample progress against system time over ten seconds and gradually adjusts the `TempoClock` that emits MIDI ticks. This follows the Mixette approach and runs independently of Mixxx. The BPM in the script sets the eighth-note echo time. The correction addresses long-term drift. Individual ticks can still jitter.

With the [Renoise Tool](../renoise-tool/README.md), click **Préparer ports MIDI** to create and select Windows MIDI Services ports. In each DAW, select the input endpoint reported by the Tool. To run SC on its own:

1. Run `MIDIClient.init; MIDIClient.destinations.postln;` in the SC interpreter.
2. Set `~timoxMidiTargets` to the destination pairs for Renoise and Ableton, for example `~timoxMidiTargets = [["Port A", "Port A"], ["Port B", "Port B"]];`.
3. Wait a few seconds after server startup, run `~timoxClockStart.value;` and enable MIDI Clock input on those ports in both DAWs. Use `~timoxClockStop.value;` to stop.
4. Change tempo with `~timoxClockSetBpm.value(128);`. The echo follows the eighth-note duration. Read the tick count from `~timoxClockTickCount` and the estimated frequency offset from `~timoxClockPpm`.

Ticks begin after a MIDI destination is configured and the audio reference is calibrated. If the reference stops advancing for more than two seconds, transmission stops.

## Requirements

- SuperCollider for Windows with ASIO support. Offline rendering was tested with 3.14.1.
- TimoxVasio installed and registered for live use. [Installation guide](../../docs/INSTALL.md)
- Node.js 22 or later for WebSocket API commands. Node.js 18 is sufficient for OSC commands.

## Start the compressor

1. Start TimoxVasio Control and select the physical ASIO driver.
2. Open `timox_compresseur.scd` in SuperCollider.
3. Place the cursor inside the parenthesized block and press Ctrl+Enter.
4. The server opens TimoxVasio with two inputs and two outputs, then opens the controls.

If needed, set `TIMOX_DEVICE` to the device name listed by `ServerOptions.devices` in sclang. Select TimoxVasio for the DAW stereo output. In Control, route that output to the inputs of `scsynth.exe`, then route the SC output to your physical monitor pair.

## Compressor controls

- **Input and output gain** are in dB and smoothed to avoid clicks.
- **Crossovers** default to 200 Hz and 2 kHz.
- **Threshold and ratio** set the gain reduction above the threshold for each band.
- **Bypass** disables compression while retaining output gain and limiting.

## Control from Node.js

Run these commands from this example directory. Replace `<port>` with the port reported by the engine.

```powershell
$env:TIMOX_API='http://127.0.0.1:<port>'
node pilotage/pilote.mjs etat        # engine state, clients and routes
node pilotage/pilote.mjs demarrer    # engine.start
node pilotage/pilote.mjs arreter     # engine.stop

# scsynth defaults to 127.0.0.1:57110; override with SC_HOTE and SC_PORT
node pilotage/pilote.mjs sc-regler loThr -30
node pilotage/pilote.mjs sc-bypass 1
node pilotage/pilote.mjs sc-arreter
node pilotage/pilote.mjs sc-demarrer
```

The SC script creates node 1000 at startup. Use `sc-demarrer` only after freeing it with `sc-arreter`. OSC commands check that the server responds. Parameter changes have no individual acknowledgement. The GUI sliders retain their displayed values after a Node.js change. Moving a slider sends its value to the synth.

## Check the processing with a WAV file

Offline rendering uses the same SynthDef as the GUI and works without a DAW, TimoxVasio or ASIO hardware. Select a stereo WAV and run the following from this directory, adjusting the executable and file paths.

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' .\render_wav.scd 'C:\audio\input.wav' 'C:\audio\compressed.wav'
```

The renderer reads the source and writes a separate stereo 16-bit PCM WAV at the original sample rate. To listen through the Windows output:

```powershell
$player = New-Object System.Media.SoundPlayer('C:\audio\compressed.wav')
$player.PlaySync()
```

The [Renoise demo Tool](../renoise-tool/README.md) configures the Renoise → SC → Ableton routes and controls the MIDI Clock used in this example.

## Compressor limitations and verification

- Each band has one compressor with fixed attack and release.
- The ASIO processing path adds one block of latency.
- Offline checks used a synthetic signal and three stereo WAV loops. Interactive server startup and the GUI were checked with TimoxVasio. End-to-end routing from a DAW remains unverified for the compressor example.
- WebSocket control in this example has not been tested against a live engine.
