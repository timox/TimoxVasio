# SSL 12 Windows Control Feasibility

**Date:** 2026-11-08  
**Scope:** Read-only source and documentation review. No device was opened, no driver was changed, and no physical hardware qualification was performed.

## Findings

- Douze describes the SSL Control I/F as USB `31e9:0024`, separate from the SSL 12 audio device (`31e9:0005`). It uses bulk OUT `0x02` and IN `0x81` and directly accesses it with libusb on Linux.
- Douze explicitly says it has no Windows target. Its notes say no kernel driver is attached to this interface on Linux; that observation cannot be assumed for Windows.
- Read-only PnP inspection on 2026-11-08 found control interface `USB\VID_31E9&PID_0024\S12-029094` using SSL's `oem563.inf` package, service `FTDIBUS`, driver version `2.12.36.20`. The audio interface `31e9:0005` uses separate driver packages and remains untouched.
- The installed `C:\Windows\System32\ftd2xx.dll` is version `3.2.21.1`. The SSL INF identifies the control PID and installs D2XX support; the DLL exports `FT_CreateDeviceInfoList`, `FT_GetDeviceInfoList`, `FT_GetDeviceInfoDetail`, `FT_OpenEx`, `FT_Close`, `FT_Read`, and `FT_Write`.
- D2XX enumeration while SSL 360 was closed identified the control interface as `31e9:0024`, serial `S12-029094`, description `SSL Control I/F`. `FT_OpenEx` by that serial and `FT_GetDeviceInfo` succeeded, then the handle was closed without sending transfers. No driver change is needed for this control-only identity/open path.
- A `FT_Read` with a 250 ms timeout returned zero bytes when no SSL 360 host session was active. A coordinated SSL 360 startup capture later showed an explicit I/O Mode GET and its state response. The production D2XX read/write session still needs implementation and hardware validation.
- TimoxVasio currently has no SSL USB transport or device-control plugin host. Its existing ASIO host is for audio and does not expose the SSL 360 mixer-control protocol.
- TimoxVasio currently has no SSL USB transport, device-control plugin host, or USB dependency. Its existing ASIO host is for audio and does not expose the SSL 360 mixer-control protocol.

## Decision

The user clarified that SSL 360 need not remain usable in parallel: TimoxVasio is intended to replace its control application. D2XX enumeration and open were confirmed for the control interface, so no driver change is needed for this path. The repository now has a D2XX transport and a single worker for the captured I/O Mode GET/SET; runtime protocol behavior still requires a coordinated hardware validation. The SSL audio/ASIO driver remains untouched.

The protocol codec and D2XX transport are implemented. The engine and `ApplicationProfilesApiTests` targets compile, and the React production build succeeds. The API and GUI expose readback-backed I/O Mode, preamp switches, and documented monitor switches. ALT cannot be enabled until ALT speaker output is enabled; enabling that output sends sub-operation `0x07` to `(control, instance)` `(5,2)`, `(0x20,2)`, then `(0x20,3)`. Four bus master level controls use control 9, sub-operation `0x06`, and the documented linear u32 scale. Because those writes have no device acknowledgement, the API reports only the last value Timox sent, not a hardware readback. Loopback source supports only the verified enum values 0–2 via control 11, sub-operation `0x08`; the last value sent is likewise not device readback. Other menu values remain unavailable pending verification. The GUI sends control SETs only after a user action. No runtime read/write or physical hardware validation has been performed from TimoxVasio yet.

The audio USB interface and SSL ASIO audio path must remain untouched. No firmware operations are in scope.

## Sources

- Douze protocol facts (CC0; Linux USB topology and framing): <https://github.com/xenicle/douze/blob/main/PROTOCOL.md>
- Douze project scope and AGPL-3.0 implementation: <https://github.com/xenicle/douze>
- SSL driver and SSL 360 requirement: <https://support.solidstatelogic.com/hc/en-gb/articles/7659012506653-Do-I-need-to-install-any-audio-drivers-to-use-SSL-12>
