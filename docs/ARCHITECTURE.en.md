# TimoxVasio architecture

[Français](ARCHITECTURE.md) | **English**

See the [feature guide](FONCTIONS.en.md) to choose an output. The [exploratory ASIO/WASAPI design](ASIO_WASAPI_GUIDE.en.md) also covers proposed components.

## Purpose

Virtual ASIO driver 1.2.10 exposes channels to Windows x64 applications. Engine 1.17.2 transports audio blocks and routes them to other clients and devices. A physical ASIO driver can set the graph’s sample rate and block size. A primary WASAPI bridge can also provide playback and timing. One clock drives the graph at a time.

## Ecosystem

TimoxVasio is one of several related audio projects. SCMixer and TimoxVasio SC FX exchange audio with the engine. SC-DSP and SCMixer-Builder come into play before run time and process no TimoxVasio stream.

![TimoxVasio ecosystem: SC-DSP feeds SC-VST and SCMixer, SCMixer-Builder compiles a standalone app, TimoxVasio connects software, the sound card, Windows and Linux](images/timoxvasio-ecosysteme-en.svg)

## Overview

```mermaid
flowchart LR
    A[ASIO application A] -->|IASIO / buffers| D[TimoxVasio.dll]
    B[ASIO application B] -->|IASIO / buffers| D
    D <-->|shared memory<br/>up to 256 channels per direction| E[TimoxVirtualAsioEngine.exe]
    E -->|ASIO callbacks and buffers| P[Physical ASIO driver]
    E <-->|WASAPI bridges| W[Windows audio devices]
    S[C++ SDK client] <-->|Transport v10| E
    C[Control application] <-->|HTTP / WebSocket| API[Documented local API]
    API <--> E
    E -->|profile graphs saved by hand| F[(profile-graphs.json)]
    E -->|announced channel count| D
```

The DLL and engine are separate components. The API is the configuration and inventory contract. Control does not directly read shared audio memory or private engine files. See the [API contract](API.en.md) and [driver sequences](DRIVER_SEQUENCES.en.md).

## Capacity and active channels

Standard capacity is 256 inputs and 256 outputs. Before signalling attachment, the engine announces the current process override, falling back to remembered counts for the executable basename and then to `defaultClientChannels` (8/8 by default). Preferences load before client discovery. Cables remain bound to the process. To work around the 8-bit channel count of the target stable Mixxx version, announce at most 255 channels to Mixxx, through the global value or an applied profile. The shared transport still has 256 slots per direction.

Each host chooses channels in `createBuffers`. The inventory then lists only allocated channels. API channel numbers start at 1; ASIO `channelNum` indexes start at 0. A count of 255 therefore covers indexes 0–254; a count of 256 covers 0–255.

## Routing

The engine applies API-validated routes in a common audio graph:

1. Virtual output of one process to virtual input of another.
2. Virtual output to physical driver output.
3. Physical driver input to virtual input.
4. Physical input to physical output through the engine.

The optional USB/IP card exchanges stereo PCM32 audio at 48 kHz with the Windows node. The native backend compensates for clock drift.

A connection designates a process by its PID and creation time (`processStart`), never by its executable name. When that process ends, the engine destroys its connections. A saved profile graph is applied by hand, node by node, to processes the user designates; the engine checks that they match and refuses with the reason.

The engine follows the selected primary clock’s sample rate and block size. A virtual application requesting different values is refused; no implicit sample-rate conversion takes place.

## Mixxx

The 255-channel setting is a TimoxVasio-side compatibility measure. The generic channel-count representation fix belongs in Mixxx. The [Mixxx compatibility note](mixxx-256-channel-compatibility.en.md) records the observations, local patch, and validation limits. The sequences provide reproducible material for a Mixxx maintainer; they do not claim a Mixxx PR has already been published.

## License and identity

Original code is released under `GPL-3.0-only`, subject to the ASIO SDK and third-party dependency licenses. The COM name remains `TimoxVasio`. See [Licensing](LICENSING.en.md).
