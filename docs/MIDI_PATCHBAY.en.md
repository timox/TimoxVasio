# MIDI 1.0 patchbay

[Français](MIDI_PATCHBAY.md) | [English](MIDI_PATCHBAY.en.md)

The engine connects MIDI 1.0 ports to each other, like a hardware patchbay. It uses **Windows MIDI Services** (preview 12) but stays **MIDI 1.0 only**: only MIDI 1.0 devices are listed, MIDI 2.0 endpoints are ignored, and only MIDI 1.0 messages travel. ASIO does not carry MIDI: these ports are separate from the audio driver.

## TimoxVasio in Windows

The optional MIDI module publishes one bidirectional **TimoxVasio** device through the Windows MIDI Services Virtual Device transport. Audio and MIDI have separate maps and share the reference clock. The device remains registered while the module is running, even without routes. Verify visibility in the target application on Windows.

- To send from Live, select TimoxVasio as its MIDI output. Connect **From apps** to a device input.
- To receive in Live, connect a controller output to **To apps**. Select TimoxVasio as Live’s MIDI input.
- **MIDI endpoints** changes visibility only. **Connections…** lists all routes, including hidden ones. Right-click TimoxVasio for clock settings. The map shows only actual routes.
- A direct route works independently of audio. Enabling audio sync applies to new cables and resumes synchronized routes when the reference is running. Existing direct cables remain direct.

## Routes

A route links a source port to a destination port. Several routes can leave one source (split) or reach one destination (merge). Options, all optional:

- `channels`: accepted source channels (1 to 16, all by default);
- `messages`: accepted categories: `notes`, `polyPressure`, `controlChange`, `programChange`, `channelPressure`, `pitchBend`, `systemRealtime` (clock, start/stop), `systemCommon`, `sysex`;
- `outputChannel`: rewrites the channel;
- `transpose`: semitone offset. A note moved outside 0 to 127 is dropped, for note on and note off alike, so no note hangs;
- `enabled`: turns the route off without deleting it.

A route stays inactive when its source cannot send, its destination cannot receive, or a port is absent. A route from a port to itself is rejected. The engine does not detect loops that go through an application echoing its input to its output (MIDI thru).

Only MIDI 1.0 messages travel. Any other message (MIDI 2.0, utility, UMP stream, flex data) is dropped; there is no MIDI 2.0 translation.

Routing runs on Windows MIDI Services receive threads, never in the audio callback. It does not allocate; the graph is swapped as a whole on each configuration change.

## Observation and topology

### Distribute a clock to several MIDI outputs

The MIDI and audio maps stay separate. Only the time reference crosses between them. Start ASIO with the desired audio interface. In MIDI, open **Detect MIDI clocks…** to listen on shared or already open MIDI 1.0 inputs. Choose an active source with a measured BPM, select the outputs and click **Route corrected clock**. Closing the dialog releases temporary monitoring. Existing routes and explicit monitors remain in place.

Each new connection carries only MIDI Clock (F8, 24 ticks per quarter note). Check for another clock sent directly by other software. Use the existing cable properties when the destination already has a clock connection. The source keeps one timing history across participants. Each tick gets one sample position and deadline, including for a newly joined output. A clock restart discards the timing history. Device and cable latency may still differ.

To simulate a source, choose **Engine clock** in manual mode and use **Route engine clock**. Set tempo and start or stop from the TimoxVasio block. The generator follows the current reference and also works with the software clock. It does not start when adding a route.

### Passive capture

Right-click an existing MIDI 1.0 source and choose **Monitor incoming MIDI…**. The engine opens or reuses its input. No route, loopback or audio clock is required. Other applications can continue using the endpoint if it supports sharing. A session link identifies an open endpoint. It cannot attribute a packet to a process or reveal private writes to an output.

**Show timing** displays the Windows MIDI Services timestamp converted to monotonic nanoseconds (`service`), or local receipt time (`arrival`) if unavailable. With an active audio reference the monitor and bridge use the same rounded frame position and clock generation. Compare frame numbers only within one generation. Grouped rows show the last packet’s timing.

The engine buffers 1,024 packets per monitored port. Control requests updates every 250 ms, including while collapsed. **Remove** stops monitoring. A gap counts packets overwritten before the next read. It cannot detect loss upstream of the engine. The display retains the latest 1,024 packets in memory and initially shows 64 rows.

For incremental reads use `GET /api/v1/midi?observe=1&monitor=midi:port:1:usb&after=42:midi:port:1:usb`. Repeat both parameters for multiple sources. Use the last sequence per port, starting at zero. Without `after`, each port returns up to 64 packets. `eventNs` is a decimal string to preserve precision. `frame` and `generation` are null without a running audio reference.

### Activity and clock

The engine itself is not drawn as an application attached to devices: that attachment only meant it had their endpoint open and could be mistaken for a route. Port tags show known uses: `Timox · Monitor`, `Timox · Route source`, `Timox · Route destination`, `Timox · Clock route`, tempo/MIDI Learn input, or `Bridge assigned`. Source and destination tags appear on their respective sides. An inactive route is labelled configured; an assignment does not imply the bridge is sending messages.

When the API reports an open endpoint without a more precise purpose, the tag remains `Timox · Port open`. An open port alone never implies monitoring. Other applications retain their observed session links; tag tooltips explain their scope.

MIDI clock sends 24 ticks (F8) per quarter note, 48 messages per second at 120 BPM: counting every message would make a port look busy all the time. Per port the engine therefore separates:

- `activity`: every MIDI 1.0 message except clock ticks and active sensing (FE). An activity light should use `activity.lastUnixMs`;
- `clock`: tick count, clock running (a tick less than one second ago), measured tempo (`bpm`, moving average over tick intervals), last transport received (start, continue, stop);
- `activeSensing`: keep-alive messages some devices send.

**Clock emitter.** MIDI 1.0 clock carries no sender address: only the port it arrives on identifies it. `engine.observations.midi.clockSources` lists those ports with their tempo.

One misleading case remains: the engine forwards clock from port A to application B, and B sends it back on its "In" (MIDI thru). B then looks like a source. When the engine itself sends clock to a port that also emits clock, it marks that port `echoSuspected`: probably an echo, not a real source.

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
- **Reclocked incoming clock** (`reclock: true` on a route).
  - Ticks received from an application or device are no longer forwarded as they arrive: the patchbay re-emits them on a regular grid in reference clock samples.
  - A fit over the last 48 ticks (two beats) predicts where each tick belongs; it is sent at that time plus a 2 ms margin.
  - Exactly one tick goes out per tick in: the source tempo and beat position are kept, only jitter (USB, Windows) disappears.
  - Start, stop and continue pass through and reset the grid.
  - Without a running reference clock, ticks pass through unchanged.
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
    {"id": "keys-to-live", "source": "midi:port:1:keys", "destination": "midi:port:1:timox-bridge"},
    {"id": "live-to-synth", "source": "midi:port:1:timox-bridge", "destination": "midi:port:1:synth"}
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
