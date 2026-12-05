# Using TimoxVasio with SuperCollider

[Français](README.md) · English

## A granular effects return in Renoise

A Renoise send track feeds a granular effect in SuperCollider through TimoxVasio. The processed signal returns to a dedicated mixer track.

```mermaid
flowchart LR
    C["Snare"] --> M["Renoise Master"]
    C -->|"Copy via send"| E["To SC track"]
    E -->|"TimoxVasio"| SC["SuperCollider · grain effect"]
    SC -->|"TimoxVasio"| R["SC Grains track · return fader"]
    R --> M
    M --> H["Speakers or headphones"]
```

### 1. Choose the monitor output in TimoxVasio Control

In **Audio setup → Clock**, set **Clock source** to **Physical ASIO driver**. Select the interface under **ASIO → Selected driver**. Set the session sample rate and buffer size under **Clock**, then **Apply configuration**. Use **Start audio engine** if the engine is stopped.

### 2. Configure the Renoise channels

Select **ASIO → TimoxVasio** in Renoise. Allocate at least **2 inputs / 4 outputs**. To change the allocation in Control, right-click **Renoise.exe** in **Routing**, open **Configure process…**, save the profile and reopen the driver in Renoise.

Assign the Master to **OUT 1–2**. In **Routing**, connect that pair to the interface monitor ports (under **Inputs** on the hardware block). Add missing routes from the graph background menu, **Create a new connection**, then **Apply configuration**.

### 3. Patch the SC send and return

From the repository root in PowerShell:

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' -D .\examples\supercollider\grains_renoise.scd
```

| Source | Destination |
|---|---|
| Renoise OUT **3–4** (send) | scsynth IN **1–2** |
| scsynth OUT **1–2** (wet) | Renoise IN **1–2** |

Apply both stereo routes in **Routing**. To use different SC ports, append the first input and output channel numbers to the command. For example, `11 5` selects inputs **11–12** and outputs **5–6**. Allocate those channels in the SC profile and patch accordingly.

### 4. Set up the Renoise mixer

| Track | Device / assignment | Output |
|---|---|---|
| Snare | **#Send → To SC**, **Keep Source** | Master |
| To SC (send track) | Effects send bus | OUT **3–4** |
| SC Grains (regular track) | **#Line Input**, IN **1–2**, **L+R** | Master |

### Control the feedback

To add feedback, insert a `#Send` on **SC Grains** targeting **To SC**, with **Keep Source** enabled. Start with the send level at zero and raise it gradually.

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

To run SC on its own:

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

Select TimoxVasio for the DAW stereo output. In Control, route that output to the inputs of `scsynth.exe`, then route the SC output to your physical monitor pair.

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

## Compressor limitations and verification

- Each band has one compressor with fixed attack and release.
- The ASIO processing path adds one block of latency.
- Offline checks used a synthetic signal and three stereo WAV loops. Interactive server startup and the GUI were checked with TimoxVasio. End-to-end routing from a DAW remains unverified for the compressor example.
- WebSocket control in this example has not been tested against a live engine.
