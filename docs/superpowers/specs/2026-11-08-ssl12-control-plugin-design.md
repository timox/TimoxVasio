# SSL 12 Control Module Design

**Status:** Implementation in progress; hardware qualification and several controls remain.

## Goal

Make the SSL 12’s hardware mixer and controls first-class in TimoxVasio. TimoxVasio began with this interface; shared audio routing should remain general while the SSL 12’s own capabilities stay visible and usable as a device-specific module.

## User-facing scope

The module exposes the SSL 12 controls available through its documented control interface: preamp switches (48 V, line/instrument, high-pass filter, polarity), the Monitor / Line 3–4 / Headphones A and B buses, per-channel routing and level controls, monitor controls, loopback source, meter/status feedback, physical USER button assignments, clock/sample-rate readback, and I/O Mode. The analog preamp gain knobs are handled inside the hardware and do not appear on the USB control interface, so TimoxVasio labels digital input mix level separately and does not present it as analog gain. The UI names SSL 12 channels and buses directly and distinguishes hardware controls from generic Windows audio endpoints. I/O Mode is a priority control because the user currently cannot reach its SSL 360 menu; its status and fixed-routing effect must be visible in TimoxVasio.

Douze FX, VST3 hosting, PipeWire graph setup, and generic MIDI expansion are out of scope. MIDI remains limited to the SSL 12’s MIDI In/Out endpoints. Audio drift correction remains driven by the existing ASIO reference clock and WASAPI bridge correction; MIDI Clock is not used for that purpose. Coordinated captures confirmed the I/O Mode write as opcode `0x6b`, sub-operation `0x07`, control `0x000e`, instance `0`, with value `0` for disabled and `1` for enabled. They also confirmed the GET request (`0x6b`, sub-operation `0x03`) and response (`0x6c`, sub-operation `0x05`) for the same control. A Windows D2XX transport and worker session now exist; command coverage, automated tests, and live SSL 12 qualification remain incomplete.

## Architecture

Add an SSL 12 device-control module to this monorepo, registered statically in the existing application. There is no general dynamic plugin loader today; do not introduce separately versioned plugin binaries or dependencies. The module owns SSL-specific capabilities, device session, and feature UI. It communicates with the engine through additive local API 1.1 endpoints; USB/control work runs on a control thread and never on an audio callback. TimoxVasio is intended to replace SSL 360 for device management; SSL 360 need not remain usable in parallel. Keep the SSL audio/ASIO driver and audio path intact.

Keep the generic engine graph and ASIO/WASAPI routing model unchanged. The SSL module may report the card’s own mixer state and clock readback but must not change the engine’s selected ASIO device or WASAPI routes implicitly.

Reuse the existing SSL 12 implementation in `xenicle/douze`, especially `tools/sslctl.py`, as the starting point for the mixer, matrix compiler, state and control behavior. Preserve the source attribution in Timox. Keep this SSL 12 module optional at both integration and activation time; adapt its Linux/libusb transport to Timox's Windows transport without changing core audio operation when the module is omitted or inactive. Do not add a parallel implementation of behavior that Douze already provides.

## Windows access and safety gate

Douze targets Linux and uses libusb against the SSL Control I/F (USB VID:PID 31e9:0024); Timox must retain a Windows transport adapter. Keep the SSL audio/ASIO path separate from the optional control module. Reuse Douze's existing command encoders and control behavior rather than inventing a second command set.

## Data and failure behavior

Persist only SSL module preferences in the existing TimoxVasio profile/configuration mechanism. Never copy SSL 360 profiles or secrets. Device absence, unsupported firmware, access denied, malformed frames, and disconnects must be shown as explicit module status; ordinary engine routing must remain available. A module failure must not stop the audio engine.

## Acceptance

- The module identifies the SSL 12 as a dedicated device with named channels/buses and clear hardware-vs-generic presentation.
- The API publishes routed client meter updates at about 10 Hz per endpoint, independently of graph refresh; short-term LUFS keeps its rolling 3-second window and refreshes as signal data arrives.
- The module controls I/O Mode with the capture-confirmed write and makes clear when the card’s internal routing matrix is bypassed; it reports device state through the capture-confirmed GET/notification path.
- Supported controls can be read and changed with validation and visible acknowledgement/error state.
- USB framing/decoding is covered by offline tests from protocol facts before any hardware I/O test.
- Audio callbacks never perform USB, allocation-heavy, blocking, or UI work.
- The module is packaged with the single TimoxVasio application and introduces no independent version or repository.
- No SSL audio-driver replacement, firmware write, or unrequested hardware qualification occurs.
