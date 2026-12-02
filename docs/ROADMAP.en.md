# Roadmap

[Français](ROADMAP.md) | **English**

Work to consider after the stable release and during preview testing. The order does not indicate priority and no dates have been announced.

- **Validate compatibility with ASIO4ALL.** ASIO4ALL can be selected as the physical driver, but no TimoxVasio release has been validated with it. Test opening, reconfiguration and routing with a WDM device behind ASIO4ALL, and document the limits.
- **Correct MIDI clock drift from the audio interface clock.** Use the physical driver's sample position, which already serves as the master clock, as the time reference for a MIDI clock so that it does not drift against the audio.
- **Make the SuperCollider example and audio tests reliable.** Diagnose the WAV rendering failures observed so far: one channel in the six-channel chain can be silent, and the compressor test can measure a higher output level than expected. Check channel routing, processing gain, and test assertions before treating the example as validated.
- **Port TimoxVasio to Linux on top of PipeWire.** Study a version where PipeWire replaces the virtual ASIO driver and the physical interface, keeping the routing engine, the local API and Control.
- **Make test feedback easier with a shareable dump.** Produce in one step, from Control or the API, a diagnostic archive (DLL and engine versions and hashes, configuration, profiles, routes, state, latest performance measurements, logs) that the user can attach to a bug report, with no audio data and no unnecessary personal information.
- **Qualify the preview WASAPI bridges.** Verify capture, copy, and render bridges with real hardware. The [ASIO/WASAPI guide](ASIO_WASAPI_GUIDE.en.md) explains the signal paths and the [specification](WASAPI_BRIDGE_SPEC.en.md) documents the design.
