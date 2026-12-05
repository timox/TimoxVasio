# Process a Renoise track with SuperCollider from PowerShell

[Français](RENOISE_SUPERCOLLIDER_CLI.md) · English

Send the **Bass** track to the three-band compressor in this repository. The other tracks continue through the Renoise Master. The processed bass and the Master meet at the same stereo monitor outputs on the SSL 12 used in this example.

## Signal flow

```mermaid
flowchart LR
    B["Renoise · Bass<br/>outputs 3–4"] -->|TimoxVasio| I["scsynth.exe<br/>inputs 1–2"]
    I --> FX["Three-band compressor"]
    FX --> O["scsynth.exe<br/>outputs 1–2"]
    O -->|TimoxVasio| SSL["SSL 12<br/>outputs 1–2"]
    M["Renoise · other tracks<br/>Master on outputs 1–2"] -->|TimoxVasio| SSL
    P["PowerShell · pilote.mjs"] -. "Local OSC controls" .-> FX
```

Channel numbers belong to each application. TimoxVasio connects Renoise outputs 3–4 to SuperCollider inputs 1–2. ASIO carries the audio and OSC carries parameter changes. This effect runs independently of MIDI Clock and Link.

## 1. Isolate the bass in Renoise

1. First set up monitoring. Follow [steps 1 and 2 of the TimoxVasio setup guide](../examples/supercollider/README.en.md#1-choose-the-monitor-output-in-timoxvasio-control) to select your interface, start the engine, configure Renoise and connect its Master. The SSL 12 is the monitor interface in this example.
2. Play the song with the bass still on the Master. Confirm that you hear the mix through outputs **1–2** and that Renoise offers a second output pair **3–4**. You can now send the bass to the compressor.
3. In the **Mix** view, set the **Bass** track output to hardware pair **3–4**. Leave the other tracks on the **Master**, assigned to **1–2**. A dedicated hardware output bypasses the Renoise Master effects. [Renoise mixer manual](https://tutorials.renoise.com/wiki/Mixer)

## 2. Start the server from PowerShell

Install SuperCollider for Windows with ASIO support and Node.js 18 or later. Open two terminals at the repository root. UDP port **57120** must be free. If another server such as SCMixer is running, verify the instance in Control before playback.

**Terminal 1 — Compile the effect and launch the server.** Adjust the SuperCollider path for your installation. Use a dedicated temporary directory for the compiled definition.

```powershell
$sc = 'C:\Program Files\SuperCollider-3.14.1'
$defs = New-Item -ItemType Directory -Force (Join-Path $env:TEMP 'timox-renoise-synthdefs')
& "$sc\sclang.exe" -D .\examples\supercollider\compiler_compresseur.scd $defs.FullName
if ($LASTEXITCODE -ne 0) { throw 'Compressor compilation failed' }
Get-Item (Join-Path $defs.FullName 'timoxCompresseur.scsyndef')

$env:SC_SYNTHDEF_PATH = $defs.FullName
& "$sc\scsynth.exe" -B 127.0.0.1 -u 57120 -H 'ASIO : TimoxVasio' -i 2 -o 2
```

Wait for **SuperCollider 3 server ready** and keep the terminal open. If the driver is rejected, use the exact device name listed by SuperCollider at startup. Windows device names can include the audio API prefix. [SuperCollider audio device selection](https://doc.sccode.org/Reference/AudioDeviceSelection.html)

**Terminal 2 — Start the compressor.** The server opens the driver at startup. Run the following once to create the stereo processing node.

```powershell
$env:SC_PORT = '57120'
$pilote = '.\examples\supercollider\pilotage\pilote.mjs'
node $pilote sc-demarrer
```

## 3. Connect the two signal paths in Control

Open the **audio graph** and connect each source to its destination, left to left and right to right. To edit channel mapping, right-click the cable and open its connection properties.

| Source | Destination | Signal |
|---|---|---|
| Renoise OUT **3–4** | scsynth IN **1–2** | Bass before compression |
| scsynth OUT **1–2** | SSL 12 OUT **1–2** | Processed bass |
| Renoise OUT **1–2** | SSL 12 OUT **1–2** | Rest of the mix |

Check the existing routes. An additional direct route from **Renoise 3–4 to SSL 1–2** would mix in a second, dry copy of the bass. Play a short bass-only pattern and follow the meters through the table, then bring the other tracks back in.

## 4. Listen and adjust the effect

In **terminal 2**, reduce the compressor output by 12 dB. Only the bass should get quieter. Restore the output gain to zero and compare the compression on a repeating passage.

```powershell
node $pilote sc-regler outDb -12
node $pilote sc-regler outDb 0
node $pilote sc-regler loThr -30
node $pilote sc-regler loRatio 6
node $pilote sc-bypass 1
node $pilote sc-bypass 0
```

Bypass retains output gain and limiting. If the whole mix changes level, check which pair feeds scsynth. If the input meter moves but the output stays silent, check terminal 1 after `sc-demarrer`. A *SynthDef not found* error means the server did not load the compiled file. [Compressor parameters](../examples/supercollider/compresseur_def.scd)

## Restore the original mix

Stop playback and route **Bass** back to the **Master** in Renoise. In terminal 2, run `node $pilote sc-arreter` to free the node. In terminal 1, press **Ctrl+C** to close this server. The TimoxVasio engine and other routes can stay active.
