# TimoxVasio SC FX for Renoise

[Français](README.md) · [XRNX tool](com.timoxvasio.scfx.xrnx)

The tool runs a dedicated SuperCollider server on a stereo send. Edit the SC function from Renoise during playback. The initial patch is a stereo delay at 120 and 185 ms.

```mermaid
flowchart LR
    P["Track · #Send"] --> D["Renoise send · OUT 3–4"]
    D -->|TimoxVasio| S["scsynth · IN 1–2 → effect → OUT 1–2"]
    H["*Hydra · Input"] -. "OSC · dry/wet" .-> S
    S -->|TimoxVasio| R["Renoise return · #Line Input 3–4"]
    R --> M["Same track · next DSP"]
```

### Requirements

Windows x64, Renoise API 6.2, TimoxVasio 1.3.2 stable with the engine running, and SuperCollider installed in `Program Files\SuperCollider-<version>`.

Reserve a stereo output pair for the send and a free input pair for the return. If IN 1–2 is occupied, enable four inputs in the Renoise profile and select **3–4** in both **Return IN** and **#Line Input**.

The diagram shows the selected session’s ASIO send and return. A moving teal arrow means TimoxVasio reports both channels of that link as active and unmuted. An amber pulse marks an OSC evaluation request from Renoise to sclang over localhost. The arrows indicate routing independently of signal level. Windows PowerShell launches the processes and manages the TimoxVasio routes in the background. Closing and reopening the window restores the session and its draft.

### Track insert

Select the DSP that precedes the insert. In **Tools → TimoxVasio → SC FX**, choose the preset and its ASIO pairs, then click **Insérer sur la piste** and **Start SC**. Reserve one send pair and one return pair per insert.

| Track DSP chain | Function |
|---|---|
| **#Send** | Sends the signal to the dedicated TimoxVasio output. |
| **\*Hydra** | Automate **Input** to blend dry and processed audio in SC. The range is fully dry to fully wet. The device switch controls bypass. |
| **#Line Input** | Returns SC audio to the same track before the next DSP. |

Right-click the insert and choose **TimoxVasio → Éditer SC FX…** to recall its preset and session. The round trip adds ASIO buffer latency.

### Parallel send with a return track

This example uses **OUT 3–4** for the send, **IN 3–4** for the return and **OUT 1–2** for the master. In TimoxVasio Control, enable four inputs and four outputs in the Renoise process profile and at least two of each for scsynth. Select TimoxVasio as Renoise’s ASIO device. A profile change applies when the application reopens the driver.

| Track | Device | Mixer routing |
|---|---|---|
| Source | Insert **#Send** in Track Effects. Set **Receiver** to **SC Send** and enable **Keep Source** for parallel processing. | Master |
| SC Send | Create a **Send Track** and name it **SC Send**. | TimoxVasio OUT 3–4 |
| SC Return | Create a regular track. Insert **#Line Input**, select stereo IN 3–4 and enable both channels. | Master |
| Master | | TimoxVasio OUT 1–2, connected to the monitoring output in Control |

Create **SC Send** before selecting it as Receiver. The return track feeds the master directly. In **Tools → TimoxVasio → SC FX**, select **Send OUT 3–4** and **Return IN 3–4**, then press **Start SC**. Adjust the send with **#Send Amount** and the wet level with the **SC Return** fader. [Renoise routing devices](https://tutorials.renoise.com/wiki/Routing_Devices)

### Presets and song startup

Name the effect, enter the SC function and add session details under **Notes**. **Save** updates the selected preset. **Save as new** keeps a separate version. Each preset stores its code, notes, stereo pairs and API port in the local library.

To recall a saved preset, click **Charger…** and choose its name from the list. The saved code, notes and settings replace the current draft. Click **Évaluer le code** to apply the formula to the running server.

Enable **Lancer SC au chargement du morceau** for each preset to start with this song, then save the XRNS. On reopening, SC FX launches one dedicated server per selected preset. Give simultaneous effects separate return pairs and separate return tracks. For example, a second return on IN 5–6 requires six Renoise inputs. Closing the song stops its servers. Clearing the checkbox and saving the XRNS disables automatic launch for that preset. The XRNS stores references to the local library; moving the song to another computer also requires the library from the tool’s preferences.xml.

**Évaluer le code** replaces the effect with the function shown in the editor. Its argument carries the two input channels. Return the processed signal from the function. **Stop** removes the four tool cables and closes its SC processes. Closing the window keeps the effect running. An occupied input prevents patching.

The launcher reclaims its logical index after a PID change or engine reconnection. The index depends on the preset and the Renoise instance. When several Renoise instances use automatic identities, their opening order determines that identity.

Replace the active function with one of the seven commented alternatives, remove its leading `//` and click **Évaluer le code**. After the low-pass filter, saturation and stereo reverb, four examples combine multiple operations.

| Effect | Processing |
|---|---|
| Stereo tremolo | A 4 Hz oscillator modulates the left and right gains in opposite phase. |
| Envelope wah | Each channel’s amplitude sweeps its resonant filter cutoff from 300 Hz to 3.6 kHz. |
| Modulated echo | Two oscillators vary the delay times between 180 and 190 ms. A 3.8 kHz low-pass filters the wet output. |
| Shimmer | A 200 Hz high-pass precedes octave-up pitch shifting. Two all-pass filters diffuse the signal before stereo reverb. |

### Verification

Offline tests cover the API contract, routing and concurrent configuration edits. The Lua test simulates the Renoise host. With a simulated OSC server, sclang 3.14.1 compiles the effect, creates and replaces the synth and reports an invalid function. In-host XRNX operation and the hardware ASIO round trip await validation.
