# TimoxVasio 1.4.0 — profile graphs, no more name matching

TimoxVasio never chooses an application, a connection or a channel count from an executable name any more. An ASIO client is identified by its PID and its process creation time (`processStart`). A saved connection belongs to that process; when it ends, the engine destroys the connection and logs it.

Without an applied profile, the driver announces one global input and output value to every application, set in **Audio setup → ASIO → ASIO client channels** (8/8 by default). The counts come from the engine, no longer from a file read by the DLL.

A profile is a graph saved by hand from the patchbay: nodes (targeted application, channel counts, physical inputs and outputs) and connections. The catalog is searched by text. To apply a profile, the user binds each node to a running process or a physical driver. The engine checks the bound executable name, the channel counts and the availability of every end, and refuses with the reason per node. When only the channel counts differ, it proposes the counts to impose; once validated, the application is reset and the connections are created as soon as its channels are open. No profile is created or applied automatically.

The API reports the state of the graph without blocking anything: connection points available or not, dead, orphan, duplicate or unusable connections, dead nodes, loops with or without an exit, and connections repeatedly created and destroyed by several programs. The patchbay lists them in the **Graph health** box. A TimoxVasio client may declare cables in its publication; they become ordinary connections, without owner.

## API contract 2.0 break

The `/api/v1` paths and the `vasio.api.v1` subprotocol do not change, but the contract moves to 2.0.0 (`apiVersion: "2.0"`). Removed: `application-profiles`, `application-instances`, `routingInstance` and the `virtual:TimoxVasio:app:<exe>…` IDs. `routingProcessStart` becomes `processStart`. Virtual ports are saved as `<pid>@<processStart>`. The complete list is in [API.en.md](API.en.md#contract-20). Timox VASIO Control requires a 2.0 engine.

Clients to port: the SC-VST plug-in relay must be rebuilt for shared memory v10 and contract 2.0 (PID IDs, no more rewriting of the whole configuration, declared cables). This port is upcoming; until then, a relay from an earlier version is not seen by this engine.

## Migration

At the first start, `application-profiles.json` is renamed `application-profiles.json.pre-profile-graphs.bak` and is no longer read. Routes saved under an executable name are not carried over: the engine first copies `configuration.json` to `configuration.json.pre-profile-graphs.bak`, then ignores them. Recreate these connections in the patchbay, then save them as a profile to apply them again.

## Upcoming

- ASIO driver 1.2.9, built for this engine's shared memory v10. Driver 1.2.8 is not compatible with this engine: driver and engine must ship together.
- Windows "application copy" bridges: they can still select a process by executable name (`processName`); they will be bound by hand to a process (`processId` + `processCreationTime`).
