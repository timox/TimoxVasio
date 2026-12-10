# TimoxVasio 1.3.4 — routing applies immediately

Routing changes apply as soon as they are made: creating, editing, reconnecting or removing a connection, adding a WASAPI bridge or moving a process's connections. Routing no longer has a draft or an **Apply configuration** button; device and clock settings stay in **Audio setup**. The toolbar shows whether a change is applying, applied or failed. After each command the interface checks the engine state for the links it touched. The **Routing journal**, in **Logs**, records the commands.

The PWAR client is configured in a single dialog: local IPv4 address and port, remote port (UDP, 8321 by default), state, counters and log. Every start failure reports its cause, and the engine logs the client's launch and exit.

`vasio-probe cadence` reports a driver `systemTime` that steps back, which makes some hosts drift.

The ASIO driver stays at version 1.2.8. Windows x64 build, unsigned Setup; check the download against `SHA256SUMS.txt`.
