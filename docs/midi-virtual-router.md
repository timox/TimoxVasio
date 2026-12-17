# TimoxVasio MIDI endpoint and audio synchronization

The MIDI module publishes one bidirectional Windows MIDI Services Virtual Device. The stable routing ID is `midi:port:1:timox-bridge`. The client-side Windows endpoint ID is reported separately. An app sending to TimoxVasio feeds **From apps**. An app receiving from TimoxVasio listens to **To apps**. Nothing echoes automatically.

The optional `bridge` setting controls audio synchronization. A binding maps a local `midi:bridge:<id>` to one MIDI port. It creates no Windows endpoint. Synchronized routes use these bindings or the engine clock as their source and a binding as their destination. The GUI draws a single cable between the corresponding devices. Direct routes stay independent of the audio reference.

The time bridge maps the event timestamp to a sample position within a clock generation. A destination uses the current mapping of that generation to calculate its deadline. Expired deadlines send immediately. The optional clock correction applies to incoming clock ticks. Generated clock and transport are separate commands.

See [MIDI patchbay](MIDI_PATCHBAY.en.md) for the API, migration and operating instructions.
