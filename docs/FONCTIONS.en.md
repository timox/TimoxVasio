# Using TimoxVasio

[Français](FONCTIONS.md) | **English**

This guide describes the interface of [TimoxVasio 1.3.5](https://github.com/timox/TimoxVasio/releases/tag/v1.3.5) (see the [changelog](../CHANGELOG.md)). The interface is in English. The icon rail on the left opens the views:

| View | Main use |
| --- | --- |
| Routing | Connect channels, open object context menus and load profiles. |
| Performance | Inspect engine measurements and the graph profiler for each client. |
| Audio setup | Choose the master device, clock and default channel counts. |
| Logs | Inspect engine and routing command logs. |

## Graph profiles

Save the graph through its background context menu. Profiles retain nodes, announced channel counts and connections. The catalog lets you search, load and delete profiles. When loading, explicitly select running processes and physical drivers for the nodes, then apply the profile. Confirm proposed channel adaptations; the application may need to reset its ASIO channels.

Connections identify a process by PID and creation time. They are not restored when another process with the same name starts. Legacy name-based configurations are kept aside; recreate them as manual profiles. Unsupported node types are reported when applying a profile.

## Performance and networking

The profiler shows the master clock and clients, callback cost, wait time and negotiated format mismatches. Wait time does not count as callback load. Transport losses and discarded timing samples are shown separately.

Choose PWAR or RTP L24 in the network client configuration. For RTP, use the PipeWire command provided by the interface and check both machines’ addresses and ports.

[1.3.5 release notes](RELEASE_NOTES_v1.3.5.en.md) · [API](API_QUICKSTART.md)
