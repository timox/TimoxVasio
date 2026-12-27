# MIDI 1.0 patchbay

[Français](MIDI_PATCHBAY.md) | [English](MIDI_PATCHBAY.en.md)

## Reading the MIDI graph

In **Overview**, follow the arrows from left to right. Select a block to isolate its paths or use a filter to dim the other cables. Blocks stay in place. Select a cable label for route options. Use **Map** to draw a new connection.

**Expected signals** stores requirements locally for each destination. Link clock outputs default to Clock, Start and Stop. For a drum machine that only needs tempo, clear Start and Stop. **Issues** highlights filtered signals, missing paths and availability problems with dashed lines. Check **Destination checks** for the cause before editing routes. *Forwarded* counts all messages on the route across categories. Hardware receipt is unverified.

On the left, **Ableton Link** shares tempo and phase. In the middle, **MIDI clock** converts this timing to MIDI clock and transport messages. **Mixxx follow** sends CC 20–24 on channel 16 for the Mixette Link Follow script. Select a bridge to isolate its outputs. The MIDI ports on the right do not identify Link participants.

The **Link** peer count button opens the session monitor described below.

In **Expected signals**, select **Uses Link directly (manual)** for a destination you know follows Link. This suspends default requirements and keeps custom checks. **Check Link + MIDI clock** flags possible double synchronization. Routing stays unchanged.

## Controlling Link without MIDI

Open **Ableton Link** in the local app sidebar and check **Standalone Link**. The MIDI module can stay stopped. TimoxVasio joins the local network without creating MIDI routes. The peer count excludes this instance.

1. Enter 20 to 300 BPM and select **Set BPM**, or press **Tap Tempo** at least twice. After a pause of more than three seconds, start a new series. Other participants can change the tempo.
2. **Start** and **Stop** share transport with peers using **Start Stop Sync**. Four-beat phase keeps moving even while stopped. These buttons do not launch audio applications.
   With transport stopped, choose **Start on next bar** to schedule beat 1 of the next four-beat Link bar. **Cancel start** cancels the countdown before MIDI Start is queued. After that, use **Stop** once playback begins. **Start** remains immediate. In Mixxx, enable **Share Start/Stop** in Mixette Link Peer and cue the first beat. The bridge sends Play in the first frame at or after launch (nominal 10 ms interval). Link does not seek tracks or enforce a launch policy on other applications.
3. For an RD-3, configure the output separately in **MIDI**. A route from **Link clock** shares this participant even with zero remote peers. Release any Link Lead or Mixxx publisher before adjusting tempo manually.

Uncheck **Standalone Link** to release local control. Routes and sources using Link keep the session active. Standalone activation lasts for the engine lifetime. Manually stopping or restarting the MIDI module moves the participant between processes and rejoins the session. Phase may be interrupted.

## Delegating one Link participant to Mixxx

In **MIDI → Clock**, connect **Mixxx · BPM + phase** to the duplex Mixxx group and choose **Mixxx Link Peer · bidirectional**. For an existing cable, open **Connection properties…**, select **Mixxx Link Peer**, then **Save**. This mode uses a direct connection with fixed script channels and bypasses audio sync on that cable. Explicitly disable conflicting routes on this group or other Link to Mixxx outputs before saving. Keep Link Lead, Mixxx Link and Mixxx Sync off.

In **Ableton Link**, check the TimoxVasio role and **Mixxx via TimoxVasio**. A connected deck confirms script presence and Link discovery. Audio alignment requires a separate measurement. The Traktor process name and PID confirm only an ASIO connection. Link does not identify remote peers.

Install `MixetteFollow.js` and `MixettePeer.midi.xml` from [k3](https://github.com/timox/k3/tree/main/mixxx_midi_clock). Enable only **Mixette Link Peer** on this group with deck SYNC off. Channel 16 carries tempo, beat phase and transport to Mixxx (CC 20–25). Channel 15 carries tempo proposals, optional transport and presence to the engine (CC 26–30). Do not add a return cable.

Check the delegated deck under **Ableton Link**. The engine hosts one additional SDK participant while the script is present, leaving on shutdown or after 1.5 s of silence. Moving pitch during playback proposes tempo. Phase corrections stay local. Playback is manual unless `shareTransport` is enabled. Run `MidiPatchbayTests --mixxx-peer` only on an isolated network as it changes tempo and transport.

## Monitoring a Link session

Open **MIDI → Link session** to see the tempo and number of other peers reported by the engine. **TimoxVasio · local role** shows whether it follows Link, waits for input or publishes from a source. Link Lead can reassert the source tempo. Opening this view changes no settings.

**Session history** keeps the last 100 observed changes in memory while the MIDI section is open, including its other views. Times are local to the viewing computer. Brief changes between samples can be missed. Three alternating jumps of at least 1 BPM within five seconds trigger a warning. A deliberate adjustment can also trigger it. Monitoring never corrects the tempo.

Use **Edit roles** to record a name, type and intended role for each Link participant. This list and the notes stay local. Link does not identify peers or the author of a tempo change. A manual role cannot restrict another participant.

Return to **Overview** for bridges and **Signal paths** for MIDI outputs. A device controlled only via MIDI does not count as a Link peer.

## MIDI connections

Showing a device creates no connection. If Ableton sends directly to the SSL 12, TimoxVasio leaves that traffic and its timing untouched. If you add a parallel path through TimoxVasio, only that copy follows the routing rules. Choose one path to avoid duplicates.

The engine connects MIDI 1.0 ports to each other, like a hardware patchbay. It uses **Windows MIDI Services** but stays **MIDI 1.0 only**: only MIDI 1.0 devices are listed, MIDI 2.0 endpoints are ignored, and only MIDI 1.0 messages travel. ASIO does not carry MIDI: these ports are separate from the audio driver.

<a id="groups"></a>

## Which application sends the clock?

In **MIDI ports and groups…**, enable the virtual device, add a named port for each sender and restart the MIDI module. One device exposes up to 16 groups. Windows can present each group as a separate MIDI 1.0 port. Match the group number even when the application omits your label.

| Application output | TimoxVasio block | Example route |
| --- | --- | --- |
| Traktor → TimoxVasio Gr 2 | traktor · Group 2 | Monitor only |
| Renoise → TimoxVasio Gr 3 | renoise · Group 3 | From apps → TD-3 |

Each group has 16 channels. Clock ticks (`F8`) have no channel or sender ID. If two apps share a group, their ticks mix. A client list cannot identify the sender of each tick. After changing groups, check each app’s output selection. Stop one clock at a time to verify the mapping.

Compare **Monitor incoming MIDI…** on the source with **Monitor sent MIDI…** on the destination. The latter shows what Windows accepted. It cannot confirm delivery to the hardware. The TD-3 input monitor in TimoxVasio shows messages coming **from** the instrument, including any notes it sends back.

At 24 ticks per quarter note, a clock can set the tempo without starting a pattern. Check for Start (`FA`), Continue (`FB`) and Stop (`FC`). SCMixer 0.2.28 tempo detection sends ticks only. Start playback on the receiving device if required.

## Renoise → TimoxVasio → TD-3

Right-click **From apps → TD-3** and select **Turn on clock correction** or **Turn off clock correction**. Both keep the same cable, notes, transport and destination. Leave **Clock out** disconnected for this path.

Send clock and transport from Renoise to TimoxVasio. Show the TD-3 in **MIDI endpoints** and select the corresponding external sync on the device.

- Existing **From apps** cable to the TD-3 input. Right-click it, open **Connection properties…** and select **Clock + transport + position**. This replaces the filter. Keep any additional note types you need checked.
- Using the **MIDI clock** generator. Remove F8 from the direct path first. Drag **From apps** to **Clock in**, confirm, then drag **Clock out** to the TD-3 input. Check transport and restart playback in Renoise. No MIDI return cable is needed.

F8 carries 24 ticks per quarter note. Start (FA) restarts from the beginning and Continue (FB) resumes on the next tick. Stop (FC) halts playback. Song Position (F2) counts six-tick units when supported. Equal tempos do not guarantee step alignment.

Right-click the cable and choose **Measure BPM change…**. Enable physical SSL input 1 for the audio test. Play one short note per sixteenth without slides, above −30 dBFS after 8 ms below −40 dBFS. Start the test, hold 120 BPM for three seconds and switch directly to 128 BPM. Estimates start at the first changed tick interval. MIDI shows accepted scheduling or immediate submission time. Audio includes step timing, synthesis and capture. A dash means unavailable. This test does not measure constant phase offset.

## Isolate Mixxx on a dedicated port

1. In **MIDI**, right-click **TimoxVasio** and choose **MIDI ports and groups…**. Enter `Mixxx` and click **Add port**. Group 1 keeps its connections. Each addition creates a group with one MIDI 1.0 input and output on the same device, up to 16 groups. Use **Remove** to delete a named port. Other group numbers stay unchanged. Legacy MIDI apps may shorten long names.
2. Check **Enable the TimoxVasio virtual device** after reading the Windows MIDI Services warning. Close MIDI apps, click **Restart MIDI module**, then reopen the apps. The choice persists. Clear the checkbox and restart the module to withdraw the device.
3. In Mixxx, send **MIDI for light** to the Mixxx group output and enable **Beat**. Reserve this port for Mixxx. Right-click the Mixxx group and choose **Monitor incoming MIDI…**. Start playback, then stop it.
4. **MIDI for light · Beat** indicates a Note On 50 at velocity 100 received within the past 3.5 seconds. The **F8** counter may remain empty. If only other messages arrive, check the script's Beat setting. The badge identifies the message and group. Another application can send the same note on that port.

## TimoxVasio in Windows

The optional MIDI module publishes one bidirectional **TimoxVasio** device through the Windows MIDI Services Virtual Device transport. Audio and MIDI have separate maps and share the reference clock. The device remains registered while the module is running, even without routes. Verify visibility in the target application on Windows.

- To send from Live, select TimoxVasio as its MIDI output. Connect **From apps** to a device input.
- To receive in Live, connect a controller output to **To apps**. Select TimoxVasio as Live’s MIDI input.
- **MIDI endpoints** changes visibility only. **MIDI routing table…** lists all routes, including hidden ones. The map shows notes, controllers and other messages. Synchronization has its own **Clock** view. Point at a block or cable to fade the other connections. **Auto-arrange** repositions blocks to reduce crossings.
- A direct route works independently of audio. Enabling audio sync applies to new cables and resumes synchronized routes when the reference is running. Existing direct cables remain direct.

To create a route without drawing a cable, open **MIDI routing table…**, choose **Source** and **Destination**, then **Route options…**, **Set message filter…** and **Save**. Hidden devices remain available in the table.

### Clock view

Open **MIDI → Clock**. Every arrow reads from left to right.

| Column | Content |
|---|---|
| **Sends** | Ports sending a clock, with their tempo and last transport message |
| **MIDI clock** or **Internal clock** | Generator: followed source on the left, generated tempo on the right |
| **Receives** | Outputs receiving a clock. **2 clocks at once** means two clocks reach the same output |

A cable that bypasses the generator forwards the source clock directly, with or without correction. An unfiltered route appears here once its source sends F8. If it also carries notes, it stays visible in **Map**. To separate them, choose **Allow all except clock** when creating the note cable.

Drag a sender to **Clock in** to make the generator follow it, or to an output to forward it directly. Right-click the generator for source, tempo and transport.

### Double or half tempo

One F8 always means 1/24 of a quarter note. It cannot tell whether the sender or the device counts eighth notes or half notes. An 87 BPM track analyzed at 174 produces a valid clock that runs twice too fast.

In **Clock source… → External MIDI Clock (F8)**, **Generated tempo** corrects the generated clock:

- **Half** sends one tick out of two, keeping the even ticks since Start. The position (F2) is halved.
- **Double** adds a tick between two received ticks. The position is doubled.

The setting applies without stopping the clock and affects every generator output. Changing the source resets it to 1. With **Half**, an odd position is rounded up and the output waits for that point before resuming. Direct cables are unchanged.

### Traktor settings

| Traktor receives the clock | Traktor sends the clock |
|---|---|
| **Preferences → Controller Manager → Add… → Generic MIDI**, then **In-Port**: the TimoxVasio group | Same page, then **Out-Port**: the TimoxVasio group |
| **Preferences → External Sync → External Clock Source → EXT** | **Preferences → External Sync → Enable MIDI Clock** |
| **Master Clock** panel: **EXT**, then start the clock in TimoxVasio | **Master Clock** panel: **Start/Stop**. **SYNC** sends Stop then Start |

If the panel is missing, tick **Preferences → Global Settings → Show Global Section**. Traktor ignores incoming MIDI Clock while Link is on. The source and destination dialogs repeat these steps. Source: [Traktor Pro manual](https://docs.native-instruments.com/online-guides/traktor-pro-manual/en/advanced-operation-of-traktor).

### Clock sources

**Clock source…** selects what drives **Clock out**. The **Clock** view separates this output from directly routed F8 inputs. Arrows show configured destinations, including hidden devices. An active route does not confirm delivery. If multiple routes allow F8 to the same output, open **MIDI routing table…** and exclude **Clock** on the extra routes.

- **Ableton Link** shares tempo and beat phase across apps on the local network. Any participant can change tempo. In standalone mode or with at least one other participant, TimoxVasio generates 24 F8 ticks per quarter note. Open **Detect MIDI clocks…**, choose **Clock out · Ableton Link**, select outputs and confirm.
  - **Start and Stop**: when an app that shares Start/Stop plays, devices receive Start at the beginning of the next bar. They receive Stop when it stops or when the last participant leaves outside standalone mode. In Ableton Live, turn on **Start Stop Sync** in the Link preferences.
  - **Apps that do not share Start/Stop**: right-click **MIDI clock**, then **Start devices on the next bar**. **Restart** realigns a device with the bar and **Stop devices** stops it. Other Link apps are neither started nor stopped.
  - **Bar**: always four beats. The downbeat must be right in the source app. In DJ software, check the track's beat grid.
  - **Existing routes**: they only pass F8. Add **Start** and **Stop** in their properties.
- **Link clock** is a second clock, always driven by Link. It runs alongside any **Clock out** source. One device can follow Link while another follows the internal clock.
  - **Enable**: in the **Clock** view, drag a cable from the **Link clock** block to a device. TimoxVasio then joins the Link session. It leaves when no connection starts from this block, unless standalone mode or another source also uses Link.
  - **Start or stop devices**: same rules and commands as above, by right-clicking **Link clock**.
  - **One clock per device**: do not connect **Clock out** and **Link clock** to the same output.
- **External MIDI Clock (F8)** follows the selected input. Choose TimoxVasio if Traktor sends ticks there. To forward those ticks directly, select that input in **Detect MIDI clocks…**.
- **Internal** uses the manual tempo. The audio reference paces the generator.

**Mixxx · MIDI for light** provides MIDI Clock without a Link peer. In Mixxx, send the script output to TimoxVasio and enable **Beat**. Start ASIO. In **Clock source…**, select **Mixxx · MIDI for light** and the TimoxVasio input. In **Detect MIDI clocks…**, choose **Clock out · Mixxx**, select destinations and confirm. The map shows tempo after two beats. **Also share tempo and beat phase with Ableton Link** is off by default.

For a new Mixxx output, leave **Send Start** checked to start the external sequencer. On an existing cable use **Connection properties… → Allow only selected messages → Clock + Start + Stop**. F8-only filters remain unchanged. Use one clock source per destination.

Start follows the second valid beat. The first F8 is scheduled 1 ms later. A quarter note contains 24 ticks, six per sixteenth or eight per eighth-note triplet. Missing beats for 1.5 quarter notes or losing the ASIO reference triggers one Stop. Transport is inferred with a detection delay. Beat carries no bar or song position, so this mode generates neither Continue nor Song Position Pointer.

To join during playback or align step one, right-click the clock block and choose **Restart patterns on next Mixxx beat** just before the desired beat. The next beat sends Stop then Start to all outputs allowing those messages. Check **Monitor sent MIDI…**. Use one note sequencer at a time. Disable Renoise note preview when playing the TD-3’s own pattern.

The previous **Compatibility → Mixxx MIDI for light → Ableton Link** mode publishes Beat and BPM to Link only. **Clock out** stays off in that mode.

**Incoming MIDI Clock (F8)** shows the ports receiving ticks, their tempo and the applications Windows reports as connected. A PID identifies a connected process. It cannot prove which process sends ticks. Outside a live session, disable one application's Sync output at a time and check whether ticks stop. This interrupts the affected clock. **Detect MIDI clocks…** also listens on shared inputs during the scan.

With a single TimoxVasio group, **Likely F8 source** identifies a single external application when sessions are reported and no echo is suspected. The Windows protocol manager is excluded. This remains an inference.

## Routes and filters

Drag a cable, then choose **Set message filter…** or **Allow all messages**. No traffic is forwarded on the new cable before confirmation. **MIDI routing table…** lists rules including hidden endpoints. Open a row’s menu and choose **Connection properties…** to edit it.

Each route matches one source, a set of message types and, for channel messages, a set of input channels. It affects only its destination. Routes are independent. A deny rule on one cable does not override another cable. Without a route, nothing is sent.

- `action: "allow"` passes only matches. This is the default for existing routes.
- `action: "deny"` drops matches and passes everything else supported by the route.
- `channels` selects input channels 1–16. Clock, transport and SysEx ignore this field.
- `messages` selects types. Omission selects all. `notes` includes note-on and note-off. `controlChange` includes ordinary CC, RPN and NRPN. Clock ticks are filtered before optional correction.

- `outputChannel`: rewrites the channel;
- `transpose`: semitone offset. A note moved outside 0 to 127 is dropped, for note on and note off alike, so no note hangs;
- `enabled`: turns the route off without deleting it.

A route stays inactive when its source cannot send, its destination cannot receive, or a port is absent. A route from a port to itself is rejected. The engine does not detect loops that go through an application echoing its input to its output (MIDI thru).

Only MIDI 1.0 messages travel. Any other message (MIDI 2.0, utility, UMP stream, flex data) is dropped; there is no MIDI 2.0 translation.

Routing runs on Windows MIDI Services receive threads, never in the audio callback. It does not allocate; the graph is swapped as a whole on each configuration change.

## Observation and topology

### Distribute a clock to several MIDI outputs

The MIDI and audio maps stay separate. Only the time reference crosses between them. Start ASIO with the desired audio interface. In MIDI, open **Detect MIDI clocks…** to listen on shared or already open MIDI 1.0 inputs. Choose an active source with a measured BPM, select the outputs and click **Route corrected clock**. Closing the dialog releases temporary monitoring. Existing routes and explicit monitors remain in place.

Check whether the route carries F8 alone or includes transport. Check for another clock sent directly by other software. Use the existing cable properties when the destination already has a clock connection. The source keeps one timing history across participants. Each tick gets one sample position and deadline, including for a newly joined output. A clock restart discards the timing history. Device and cable latency may still differ.

To simulate a source, choose **Clock out · Internal** in manual mode and use **Route engine clock**. In the **Clock** view, right-click **Internal clock** to set the tempo and start or stop it. Incoming ticks remain visible on their port. The generator follows the current reference and also works with the software clock. It does not start when adding a route.

### Passive capture

Each TimoxVasio group has a separate block with its Windows group number. Its name is a user label and cannot identify the sending process. For example, connect **From apps** on **Traktor · Group 2** to both the TD-3 input and **To apps** on **Renoise · Group 3**. Arrows indicate direction and each cable shows its filter.

Right-click the TD-3 and choose **Monitor sent MIDI…**. **Sent to** shows final packets after filtering, transformations and destination group selection, only when accepted by the MIDI API. Times show host submission (`submission`) or the requested deadline (`scheduled`). Acceptance does not confirm hardware delivery. Refusals are separate from display gaps. Open **Monitor incoming MIDI…** as well to compare with notes emitted or echoed by the TD-3.

Right-click an existing cable and select **Connection properties… → Allow only selected messages → Clock + transport + position → Save**. F8 ticks set the rate. Start plays from the beginning, Stop halts playback and Continue resumes it. Song Position Pointer (F2) expresses a location in units of six ticks. The source must send these messages and the receiver must support them.

`message!=clock` hides timing ticks in this monitor only. Start, Continue, Stop and other messages remain visible. This display filter leaves routing unchanged.

Use `monitor=sent:<portId>` and `after=<sequence>:sent:<portId>` to read `recentSentMessages` without opening an input. Each direction has its own sequence.

Right-click an existing MIDI 1.0 source and choose **Monitor incoming MIDI…**. The engine opens or reuses its input. No route, loopback or audio clock is required. Other applications can continue using the endpoint if it supports sharing. A session link identifies an open endpoint. It cannot attribute a packet to a process or reveal private writes to an output.

**Display & statistics → Show timing** displays the Windows MIDI Services timestamp converted to monotonic nanoseconds (`service`), or local receipt time (`arrival`) if unavailable. With an active audio reference the monitor and bridge use the same rounded frame position and clock generation. Compare frame numbers only within one generation. Grouped rows show the last packet’s timing.

After enabling monitoring, click **↙ IN** (incoming) or **↗ SEND** (accepted sends) on the map to open and highlight the matching trace. Drag the divider left or use its arrow keys to widen the panel. Double-click to restore automatic sizing.

Capture continues in other TimoxVasio tabs. **Copy displayed rows** copies the filtered and grouped display as tab-separated text. **Export all CSV** saves all retained packets for that stream, oldest first, including hidden ticks, UMP words and timestamps. Import `Event ns` as text in spreadsheets to preserve every digit. Export before removing the monitor, restarting the module or quitting TimoxVasio.

### Conversations and filters

Open monitors from the block context menu. **Monitors** groups streams by device and direction. Click an IN or SEND badge to reveal its stream. Select streams in **Conversation**. Dashed links to the Trace block copy monitored packets without creating MIDI routes.

**Example · Follow a SysEx exchange across two groups**

```mermaid
flowchart LR
    A["codexcontrol · Group 5"] -. IN .-> T["Trace · 4 streams"]
    A -. SEND .-> T
    B["TimoxVasio · Group 1"] -. IN .-> T
    B -. SEND .-> T
    T --> C["Conversation"]
```

Select **IN** and **SEND** for both groups. On each virtual port, **IN** comes from applications and **SEND** goes to applications. The four dotted lines let you observe both directions without changing the routing.

Use `message=sysex` to see both directions or `message=sysex sens=send` to isolate sends. Here are the last two packets on Group 1.

| Time | Stream | Message | Data | Raw UMP |
| --- | --- | --- | --- | --- |
| 02:00:05,431 | SEND · TimoxVasio | System exclusive | Continue · 6 data bytes | `30262263 75657322` |
| 02:00:05,431 | SEND · TimoxVasio | System exclusive | End · 6 data bytes | `30363A5B 5D7D5D7D` |

**Continue** carries another fragment of the same SysEx message. **End** completes it. Both can arrive in the same millisecond. With `all`, **2256 / 2256** means all retained packets match. **Ready** means recording has yet to start. Choose **Export all CSV** to save the history already in memory.

**Record CSV…** writes new observations to a new file, sorted by timestamp within each incoming batch. **Pause** skips packets until **Resume**. **Stop** closes the file and unlocks the selection. Recording ends before a complete row would exceed 5,000,000 UTF-8 bytes including the header. Existing files are never overwritten. Monitor gaps are reported during capture. Missing packets cannot be recovered.

Each stream and the conversation have independent filters. Use `all` to clear, `message!=clock` to hide F8, `message=cc data=74 valeur=96` to match controller 74 at value 96, `message=note canal=1` for notes on channel 1, `code=0xF8` for status F8 and `sens=send` for sent packets. Spaces combine conditions. Filters affect display and copy only.

The engine buffers 1,024 packets per monitored port and direction. The map subscribes over WebSocket when opened. The engine batches incoming traffic and pushes updates even when the monitor is collapsed. Changing the incoming monitor selection opens or closes the corresponding ports. **Remove** stops monitoring. A gap counts packets overwritten before the next read. It cannot detect loss upstream of the engine. The display retains the latest 1,024 packets in memory and initially shows 64 rows.

For incremental reads use `GET /api/v1/midi?observe=1&monitor=midi:port:1:usb&after=42:midi:port:1:usb`. Repeat both parameters for multiple sources. Use the last sequence per port, starting at zero. Without `after`, each port returns up to 64 packets. `eventNs` is a decimal string to preserve precision. `frame` and `generation` are null without a running audio reference.

### Activity and clock

Port labels distinguish monitoring, clock, and routing. A session reported by the API only means that a client has opened the port. It creates no cable on the map. A busy monitor may miss messages without affecting routing.

MIDI clock sends 24 ticks (F8) per quarter note, 48 messages per second at 120 BPM: counting every message would make a port look busy all the time. Per port the engine therefore separates:

- `activity`: every MIDI 1.0 message except clock ticks and active sensing (FE). An activity light should use `activity.lastUnixMs`;
- `clock`: tick count, clock running (a tick less than one second ago), measured tempo (`bpm`, moving average over tick intervals), last transport received (start, continue, stop);
- `activeSensing`: keep-alive messages some devices send.

**Clock emitter.** MIDI 1.0 clock carries no sender address: only the port it arrives on identifies it. `engine.observations.midi.clockSources` lists those ports with their tempo.

One misleading case remains: the engine forwards clock from port A to application B, and B sends it back on its "In" (MIDI thru). B then looks like a source. When the engine itself sends clock to a port that also emits clock, it marks that port `echoSuspected`. This warning never filters incoming messages. Missing F8 ticks suspend clock generation while preserving the transport state. Stop requires FC.

**MIDI routing table** shows where routes are saved automatically. After 10 seconds without a reply, check the module and MidiSrv process IDs, startup stage and exported logs. **Restart MIDI module** requests a clean shutdown. After three seconds the engine forces only its own MIDI child to exit and waits up to three more seconds for confirmation. It never starts a replacement without confirming exit. MidiSrv and the audio engine stay in place. Held notes may stick and in-flight messages can be lost. Logs show shutdown stages and forced exits.

During startup, **MIDI** shows time since module launch and the latest reported step, even without MIDI traffic. If progress stalls, use **Diagnostic → Export logs** before restarting. Follow one PID in `midi/engine.log`. `CreateVirtualDevice` requests device creation, `CreateEndpointConnection` prepares the connection and `Open` opens it. The entry `Virtual MIDI device opened` confirms that the connection opened successfully. `MidiEndpointDeviceWatcher::Start` then starts device monitoring. The last reported step locates the wait without establishing its cause. After 90 seconds the UI reports the timeout and the module can still finish starting.

## Reference clock and drift

The **reference clock** is the clock that paces the audio graph (`engine.clockSource`): the physical ASIO driver, or the engine's software clock without a card. It is the timebase for all engine MIDI. Do not confuse it with MIDI clock master/slave roles: those say who sends the ticks; the reference clock says on which time scale they are placed.

A card has its own real frequency, slightly different from its nominal value (48,000 Hz) and from Windows timers: a few tens of ppm, about 0.1 s per hour. MIDI timed by Windows timers would therefore drift from the audio. The engine never falls back to them.

- **Measurement.** At each buffer the reference clock publishes its sample position:
  - for ASIO, the driver's own position (`samplePosition`), not a callback count that would miss dropped buffers;
  - for the software clock, the block schedule.

  Each position is paired with the Windows performance counter (QPC) time. A linear fit over about 30 s gives the reference clock's real frequency (`referenceClock.measuredSampleRate`) and its offset in ppm. The counter only converts a sample time into a send timestamp. The measurement is available after about 2 s. `referenceClock.source` is `asio`, `software`, or `none` when it is not running.
- **Engine clock** (`midi:clock:engine`).
  - The engine generates a MIDI clock by counting reference clock samples. Each tick (24 per quarter note) is placed at its sample time, converted to a timestamp with the measured frequency, and sent ahead. Windows MIDI Services emits it on time, so this clock never drifts from the audio.
  - Route it like any source.
  - `PUT /api/v1/midi/clock` sets the tempo (`bpm`, saved) and transport (`start`, `stop`, `continue`, sent to destinations).
  - `start` and `continue` require a running reference clock (`409 NO_REFERENCE_CLOCK`).
  - If the reference clock stops, the engine clock waits (`waitingForReferenceClock`) without sending ticks, then resumes when it returns.
- **Generator in External MIDI Clock mode.**
  - Received ticks are numbered from Start or Continue. Each generated tick is placed on the source tick with the same number, at the time estimated by a fit over up to 48 ticks. The phase therefore holds after a tempo change or a lost tick.
  - The first 8 ticks follow the received ones. Three ticks in a row off by more than a quarter interval on the same side mean a new tempo and restart the measurement.
  - Without Start or Continue, the generator stays stopped.
  - `ratio` (0.5, 1 or 2) in `PUT /api/v1/midi/clock` sets the generated tempo relative to the received one.
- **Reclocked incoming clock** (`reclock: true` on a route).
  - The optional clock correction estimates the period from up to 48 ticks and allows a 2 ms scheduling margin. The first ticks pass through immediately. Windows sends past-due messages immediately, including Stop and Note Off. No lost tick is replayed.
  - Start, stop and continue reset the estimate. Without an audio reference, direct routes pass ticks through and synchronized routes wait for audio.
- **Tempo measurement.** The tempo shown for a port is measured in reference clock samples, by a fit over the last 48 ticks: it is the tempo the audio recording will show.

An incoming clock whose oscillator is independent of the reference clock (a drum machine with its own crystal) keeps its own tempo: reclocking reduces jitter while preserving the frequency offset between the two oscillators. The engine clock is built on the reference clock and has no such offset.

## API

- `GET /api/v1/midi` re-reads the MIDI 1.0 port list and reopens routed ports that came back (device plugged in again). It then returns ports, configuration and, per route, `active`, `forwarded` and `filtered`.
- `PUT /api/v1/midi/configuration` replaces the full configuration, applies it and saves it to `%LOCALAPPDATA%\TimoxVasio\midi-patchbay.json`.

Use the stable port ID `midi:port:1:timox-bridge` for TimoxVasio in both directions. Its Windows client ID is returned in both `inputEndpointId` and `outputEndpointId` when available. `midi:bridge:<id>` denotes an internal binding for synchronized routes. The map resolves each binding to its endpoint. The compatibility field `virtualPorts` must be empty. On migration, the module backs up the old configuration before removing legacy application ports and their dependencies. It does not remove Windows devices. Replace the example device IDs with values from GET.

```json
{
  "virtualPorts": [],
  "routes": [
    {"id": "keys-to-live", "source": "midi:port:1:keys", "destination": "midi:port:1:timox-bridge",
     "action": "deny", "channels": [4], "messages": ["controlChange", "clock"]},
    {"id": "keys-to-synth", "source": "midi:port:1:keys", "destination": "midi:port:1:synth",
     "action": "allow", "messages": ["clock"], "reclock": true}
  ]
}
```

Error codes: `INVALID_MIDI_CONFIGURATION` (400), `MIDI_CONFIGURATION_FAILED` (500), `MIDI_UNAVAILABLE` (503). The engine starts normally without Windows MIDI Services; only the MIDI patchbay is unavailable.

## Requirements and build

Windows 11 with Windows MIDI Services preview 12 and Virtual Device transport.

Preview 12 ships no new API package. Build against the `Windows.Devices.Midi2` NuGet metadata **0.99.92-preview.11**. The build downloads nothing:

```powershell
cmake -S . -B build -G "Visual Studio 18 2026" -A x64 `
  -DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON `
  -DTIMOX_MIDI2_WINMD="C:\path\to\Windows.Devices.Midi2.winmd"
```

CMake generates the C++/WinRT projection with the Windows SDK `cppwinrt.exe` and uses C++20 for the MIDI-enabled engine (standard coroutines). Without the option the engine builds as before and `GET /api/v1/midi` reports `available: false`.

## Limitations

- Port names and directions come from the MIDI 1.0 name table and the blocks the device declares. This mapping has not been checked with real devices yet.

## Locating clock irregularities

Open **MIDI → Measure clocks…** or **Performance → Audio & MIDI clocks**, choose a path and select **Start measurement**. Recording stops after two minutes at most. **Stop measurement** keeps the plots available for inspection with a shared cursor. Leaving the tab discards the current run.

After stopping, choose **Save local reference** to keep one run on this computer. Only the path, date and plot readings are saved. Repeat the measurement on the same path to compare on shared axes. Dashes and hollow circles show the reference, the solid line shows the new run. Use **Replace local reference** or **Remove reference** to manage it.

Output connections use separate buffers. **Longest time to output worker** measures routing and wake-up time. The **refused** count on a destination includes local drops and backend refusals since module startup. **Slowest MIDI send call** shows the maximum time spent submitting an F8 to the selected destination, including rejected calls. Compare this with scheduling lead and audio incidents.

- Compare input and output variation. Each point is the largest absolute change between consecutive intervals per reading. Tempo changes also produce peaks. Mixxx input beats (note 50) and generated output (24 F8 per quarter note) have independent scales.
- On direct routes the signed shift compares output and input timestamps. A negative scheduling lead means the requested deadline had passed at submission. Immediate sends use submission time.
- Compare audio drift against Windows and audio incidents. Audio windows appear when received. Coinciding peaks alone do not prove causation.

Diagnostic gaps can occur on any port. Rejections count backend failures on the selected path. Accepted sends give no guarantee of physical timing or device reception. Verify these with a separate capture.

## Reading the map and signal paths

Use **Map → MIDI endpoints** to search and show devices, then drag cables. **Signal paths** shows one row per configured route, including endpoints hidden on the map. Select the middle block, then **Connection properties…**, to change the filter, output channel, transposition or clock handling. An active route does not confirm delivery.

Each UMP group represents a logical port here. A device can expose up to 16 groups with 16 channels each. **Group 2** identifies the second group. **Ch 2** identifies the second channel within the chosen group. F8 clock and transport are independent of channel. TimoxVasio supports up to 16 groups. Audio timing adds no private data to outgoing MIDI messages.

### Restart a pattern on one cable

[Mixette MIDI Clock](https://github.com/timox/k3/tree/main/mixxx_midi_clock) sends FA, F8 and FC directly. Route the chosen Mixxx group to the device or select **External MIDI Clock (F8)** to drive the generator. Avoid duplicate clocks. Reserve **Mixxx · MIDI for light** for the separate Beat note mapping.

Right-click a cable and choose **Add pattern restart…**. Allow Clock, Start and Stop. **Clock + Start + Stop** in allow mode excludes notes. Clear **Pattern restart on this cable** to remove the block and keep the route.

- **Received Start** counts from the next F8 after Start. With 96 ticks, Stop and Start precede tick 97, repeating every four quarter notes.
- **First tick** generates Start before the first tick. A continuous clock can trigger playback even when the source is paused. Stop disarms until Start. Silence does not indicate position.
- **Start only** sends FA at each boundary. Eight ticks are a third of a quarter note. A playing device may ignore FA. Commands precede the tick in submission order without an artificial delay. Check the actual device response.

Use `restartTicks` (1–65535, omit to disable), `startOnFirstTick` and `startOnly` (both default false). Ticks count after filtering, before backend submission. No retry.

### If virtual device creation stalls

In **MIDI ports and groups…** or on the MIDI error screen, **Restart MIDI module** restarts only the TimoxVasio companion. If that fails, save your work. **Restart Windows MIDI Services…** interrupts MIDI in all applications. Confirm the restart and approve the Windows administrator prompt. The audio engine stays up.

TimoxVasio stops its companion and requests a normal MidiSrv restart. After ten seconds in stop pending, a separate prompt lets you force the verified service process to exit via `taskkill.exe`, even if shutdown was already pending. TimoxVasio checks the PID, system session and MidiSrv.exe path before and after confirmation. No is the default. Shared, changed or unverified processes are never offered for termination.

Check the virtual device and routes in the map. You may need to reopen ports in other applications. If the issue recurs, export logs in **Diagnostic** and check Windows Update and the [Microsoft MIDI tracker](https://github.com/microsoft/MIDI/issues/1047). Recovery is manual.
