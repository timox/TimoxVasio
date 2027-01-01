# Using TimoxVasio

[Français](FONCTIONS.md) | **English**

This guide describes the interface of [TimoxVasio 1.17.2](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) (see the [changelog](../CHANGELOG.md)). The interface is in English. The icon rail on the left opens the views:

| View | Main use |
| --- | --- |
| Routing | Connect channels, open object context menus and load profiles. |
| MIDI | Connect and monitor MIDI ports, if the [module](MIDI_PATCHBAY.en.md) is installed. |
| Analysis | Check cable quality, transport incidents and stereo correlation. |
| Performance | Inspect engine measurements and the graph profiler for each client. |
| Audio setup | Choose the master device, clock and default channel counts. |
| Logs | Inspect engine and routing command logs. |

## ASIO channels and MIDI groups

**Configure ASIO channels** remembers the input and output counts for every instance with the same executable name. The host still needs to open those channels. Routes remain specific to the running process. [MIDI groups](MIDI_PATCHBAY.en.md#groups) separate application traffic independently of audio channels.

## Choose an output and add bridges

1. Under **Audio setup → Setup assistant**, confirm the only ASIO driver or choose the correct one from the list. For Windows playback, select **Find my Windows output**.
2. For WASAPI, select an output. Lower the volume, click **Test sound** and choose **I heard both notes here** only if you hear both notes on the intended device. Otherwise, choose **Silent or wrong device** and try another output. The test uses shared mode.
3. Click **Apply configuration**. The primary bridge provides playback and timing. Avoid adding another playback bridge for the same output.
4. In **Routing**, connect application outputs 1 and 2 to the chosen left and right channels. To add a microphone, right-click the graph background and select **Add Windows audio bridge…**. Process capture copies the stream. If you hear it twice, check the original output too.

If playback fails, check connections and select **Refresh Windows endpoints**. The engine retains the selected output. **Audio setup → Diagnostic** provides ASIO driver checks and engine reset.

**Changing the device** removes every connection, including those between applications. The interface shows how many before **Apply configuration**. If the new device refuses to open, the saved configuration and connections are kept. To reuse a graph later, save it in a profile first.

## Virtual sound card and direct monitoring

The Windows virtual sound card is a stable, optional feature of TimoxVasio. It uses USB/IP.

To hear your mix through ordinary Windows speakers, use the primary WASAPI bridge above. To send audio between the graph and an application that uses Windows playback or recording devices, select **Virtual sound card** in [Setup](INSTALL.en.md).

1. In **Routing**, right-click the graph background and open **TimoxVasio virtual sound card**. Check **Card** and click **Enable the card** if needed.
2. **Listen to an application.** Select the TimoxVasio speakers in that application. Connect the outputs of the **Windows** node to your interface outputs.
3. **Record a mix.** Connect the desired sources to the microphone inputs of **Windows**. In OBS, for example, select the TimoxVasio microphone. Check its meter before recording.

These endpoints connect directly to the graph. No extra WASAPI bridge or “Retour micro” device is required. The WASAPI picker hides the TimoxVasio card to prevent feedback. Each Windows device has its own block in the graph.

**Direct monitoring.** Start with the headphone volume low. Connect a physical input to the desired physical outputs in **Routing**. The engine processes this route without an intermediate application. Avoid routing a loopback output to its own input. If you hear an echo, check whether your interface is also monitoring that input.

## Graph profiles

Save the graph through its background context menu. Profiles retain nodes, announced channel counts and connections. The catalog lets you search, load and delete profiles. When loading, explicitly select running processes and physical drivers for the nodes, then apply the profile. Confirm proposed channel adaptations; the application may need to reset its ASIO channels.

Connections identify a process by PID and creation time. They are not restored when another process with the same name starts. Legacy name-based configurations are kept aside; recreate them as manual profiles. Unsupported node types are reported when applying a profile.

## Check a cable with Signal quality

Open **Analysis → Signal quality**, choose an active, unmuted cable under **Audio route** and click **Run test · 10 s**. For a stereo pair, measure each channel separately.

| Signal setting | Effect on audio | Results |
| --- | --- | --- |
| **Current audio** | None. The test observes what is playing. | Source and destination peaks, full-scale samples, client output misses. |
| **Test signal** | Replaces the audio on this cable for ten seconds, after confirmation. | Delay, gain change, harmonic distortion (H2 to H5) and RMS noise. |

**Lower your speakers and headphones before using Test signal.** Check that no return feeds the output under test. The destination must have a single source, with a route gain at or below 0 dB.

By default the measurement excludes the interface converters. To include them, connect the output to a line input that is already routed and select that input under **Measure at**. **Export report** saves the measurements as JSON, without audio. [Measurement details and WebSocket command (French)](API.md#mesurer-un-câble-dans-analysis--signal-quality).

## Remote access

Each musician can see the configuration live from a phone, tablet or computer, in a web page. Nothing to install. Audio does not go through these devices.

1. In **Audio setup → Remote access**, tick **Remote access**. If Windows asks, allow TimoxVasio on private networks.
2. On the device, on the same network, scan the QR code or open the address shown, then enter your name and the code.

On a phone, the page shows audio connections, the MIDI configuration and the SSL 12 headphone mixes. On a wider screen, it shows the application’s **Routing**, **MIDI** and **SSL 12** views.

**Only one device edits at a time.** The TimoxVasio PC does at first; all others are read-only. A musician taps **Ask to edit**; nothing changes until someone clicks **Allow** on the PC. The PC then becomes read-only. It can take over at any time with **Take back control**, and gets control back by itself if the device disconnects.

The tab lists connected devices and their access. **Disconnect** removes one, which must enter the code again; **New code** changes the code without cutting connected devices. Connections, requests and changes are recorded with their author in **Logs**.

The page uses HTTP, without encryption: turn remote access on only on a network you trust.

## Performance and networking

The profiler shows the master clock and clients, callback cost, wait time and negotiated format mismatches. Wait time does not count as callback load. Transport losses and discarded timing samples are shown separately.

### Link Audio

[**Download the interactive clock and latency diagram in French**](horloges.html). On GitHub, choose **Download raw file**, then open the HTML file in a browser. It works offline. Switch directions and adjust the sliders to estimate the playout margin.

In TimoxVasio 1.18.13 with Link Audio 0.1.4, the receiving device sets the playback rate. Windows follows the engine clock and Linux follows its PipeWire graph driver. The receiver compensates for small clock differences independently of session tempo. The playout offset includes the 1 ms filter delay. The diagram does not measure end-to-end analog latency.

See the [Windows client](../link-audio/WINDOWS.md) and [PipeWire relay](../link-audio/README.md) guides for routing and commands.

### PWAR between two Windows PCs

Each PWAR module acts as both client and server, sending and receiving audio. No Linux relay or separate server is needed.

1. Install the **PWAR** module on both PCs and set each engine to 48 kHz.
2. On each PC, right-click the **Routing** background and select **Manage PWAR client…**. Keep **PWAR** as the protocol and enter the other PC’s IPv4 address in **Remote IPv4 address**. Both UDP ports default to 8321.
3. Click **Start client** on both PCs. In **Routing**, connect your source to PWAR inputs 1 and 2 on the first PC and PWAR outputs 1 and 2 to the speakers on the second. For return audio, repeat in the opposite direction.

If you change the ports, match each PC’s send port to the other PC’s listening port. Check that the firewall allows UDP traffic between the two machines.

### With PipeWire on Linux

The PWAR relay receives audio from the Windows PC and exposes it in PipeWire. It can also send audio back to Windows.

**1. Install the relay.** [Add the Timox APT repository](https://timox.github.io/apt/), then install the package. The `timoxvasio-pwar` package supports Debian 12 and 13 and Ubuntu 24.04 and 26.04 on 64-bit PCs (amd64):

```sh
sudo apt install timoxvasio-pwar
```

The `.deb` file is also attached to [published releases](https://github.com/timox/TimoxVasio/releases). For another system, [build the relay](../pwar/RELEASE.md#build-and-provenance).

**2. Start it** with the Windows PC’s IPv4 address:

```sh
pwar_stream_cli --ip 192.168.1.20 --receive_name "Studio PC"
```

It listens on UDP port 8321, which the Linux firewall must let in. `--receive_name` sets the name under which Windows audio appears in PipeWire; the default is `pwar-receive`.

**3. Send audio from Windows.** Start the PWAR client with the Linux machine’s address in **Remote IPv4 address**, keeping the **PWAR** protocol. In **Routing**, connect your source to PWAR inputs 1 and 2.

**4. Connect the receiver in PipeWire.** The relay does not connect itself to anything: without this step you hear nothing. `pw-link -i` lists the available inputs. To listen on a sound card:

```sh
pw-link "Studio PC:output_FL" <card>:playback_FL
pw-link "Studio PC:output_FR" <card>:playback_FR
```

A graphical tool such as qpwgraph lets you draw the same links with the mouse.

**To send audio back to Windows**, connect a source to `pwar-send:input_FL` and `pwar-send:input_FR`. It arrives on PWAR outputs 1 and 2 in **Routing**.

The relay prints its counters every second. If `rx_packets` stays at 0, nothing arrives from Windows: check the address and the firewall.

Without the relay, the **RTP L24** protocol talks to PipeWire directly: the client dialog shows the configuration to copy.

[Installation](INSTALL.en.md) · [API](API_QUICKSTART.en.md) · [SDK and console](../examples/sdk-console/README.md)
