# Using TimoxVasio with SuperCollider

[Français](README.md) · English

## A granular effects return in Renoise

The aim is to add a grain tail to a snare and mix it in Renoise. At the end of the setup, you will hear the snare through the Master as usual. Raising a second fader will bring in the grains after each hit. Lowering it will leave the dry snare.

Renoise sends a copy of the snare to SuperCollider, which turns it into grains. TimoxVasio carries that copy to the effect and returns the processed sound to a Renoise track. Only the final mix goes to your speakers or headphones. One stereo monitor output is enough.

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

1. Open **TimoxVasio Control → Audio setup → Clock**. Set **Clock source** to **Physical ASIO driver**. The audio interface supplies the sample clock.
2. In the **ASIO** tab, open **Selected driver** and choose the driver for the interface connected to your speakers or headphones.
3. Return to **Clock**. Keep the sample rate and buffer size used by your session. The example session ran at **48,000 Hz** with a **512-frame** buffer.
4. If you see **Changes pending**, click **Apply configuration**. If the engine is stopped, click **Start audio engine**. Open **Routing** and locate your interface block.

### 2. Listen to Renoise before adding the effect

In Renoise audio preferences, select **ASIO → TimoxVasio**. In the mixer, assign the **Master** to output pair **1–2**. In **Routing**, a **Renoise.exe** block should now appear alongside the interface.

Renoise needs two output pairs, **1–2** for the Master and **3–4** for the send, and one input pair, **1–2** for the return. If channels are missing, right-click **Renoise.exe → Configure process…**. Set **Input channels** to at least **2** and **Output channels** to at least **4**. Click **Assign profile to this process** (or **Update assigned profile**), then reopen the driver in Renoise audio preferences.

In **Routing**, right-click the graph background and select **Create a new connection**. Connect **Renoise OUT 1** to the left monitor output and **OUT 2** to the right. Hardware playback ports appear under **Inputs** on the interface block because they receive audio for playback. Keep these connections if they already exist. Click **Apply configuration** and play a passage in Renoise. **You should hear the song before continuing.**

### 3. Open SuperCollider and connect the send and return

Run the following command in PowerShell from the repository root, adjusting the SuperCollider path for your installation. It uses SC channels **1–2** in both directions. Use these pairs if they are free in your graph.

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' -D .\examples\supercollider\grains_renoise.scd
```

Wait for **SuperCollider 3 server ready**. The **scsynth.exe** block in **Routing** is the server that produces the grains. Use **Create a new connection** to add the two connections below, left to left and right to right. Click **Apply configuration**.

| Signal | Source | Destination |
|---|---|---|
| Snare copy to the effect | Renoise OUT **3–4** | scsynth IN **1–2** |
| Grains back to the Renoise mixer | scsynth OUT **1–2** | Renoise IN **1–2** |

**If you are using the tested session**, other applications already occupied the first SC channels. Its send uses **scsynth IN 11–12** and its return uses **scsynth OUT 5–6**. For this wiring, the **scsynth.exe** profile needs at least **12 inputs and 6 outputs**. Set them through **Configure process…** as for Renoise, then relaunch the script with `11 5` at the end of the command. Use the same Renoise channels shown in the table.

### 4. Mix the grains in Renoise

1. Create a **Send** track named **To SC** and assign its mixer output to **3–4**.
2. On the **snare**, add a **#Send** targeting **To SC** and select **Keep Source**. The dry snare continues to the Master.
3. Create a regular track named **SC Grains**. Lower its fader, add **#Line Input**, select stereo input **1–2** in **L+R** mode and route the track to the Master.
4. Play a few widely spaced hits. Raise the snare send and then the **SC Grains** fader. Mute the return track. The tail should disappear while the snare remains audible.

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

The [Renoise demo Tool](../renoise-tool/README.md) configures the Renoise → SC → Ableton routes and controls the MIDI Clock used in this example.

## Compressor limitations and verification

- Each band has one compressor with fixed attack and release.
- The ASIO processing path adds one block of latency.
- Offline checks used a synthetic signal and three stereo WAV loops. Interactive server startup and the GUI were checked with TimoxVasio. End-to-end routing from a DAW remains unverified for the compressor example.
- WebSocket control in this example has not been tested against a live engine.
