# SSL 12 Windows Control Feasibility

**Date:** 2026-11-08  
**Scope:** Source review, read-only device checks and observation of SSL 360 traffic. The observations predate the optional SSL 12 module. No driver change or TimoxVasio write was tested.

## Findings

- Douze describes the SSL Control I/F as USB `31e9:0024`, separate from the SSL 12 audio device (`31e9:0005`). It uses bulk OUT `0x02` and IN `0x81` and directly accesses it with libusb on Linux.
- Douze explicitly says it has no Windows target. Its notes say no kernel driver is attached to this interface on Linux; that observation cannot be assumed for Windows.
- Read-only PnP inspection on 2026-11-08 found control interface `USB\VID_31E9&PID_0024\S12-029094` using SSL's `oem563.inf` package, service `FTDIBUS`, driver version `2.12.36.20`. The audio interface `31e9:0005` uses separate driver packages and remains untouched.
- The installed `C:\Windows\System32\ftd2xx.dll` is version `3.2.21.1`. The SSL INF identifies the control PID and installs D2XX support; the DLL exports `FT_CreateDeviceInfoList`, `FT_GetDeviceInfoList`, `FT_GetDeviceInfoDetail`, `FT_OpenEx`, `FT_Close`, `FT_Read`, and `FT_Write`.
- D2XX enumeration while SSL 360 was closed identified the control interface as `31e9:0024`, serial `S12-029094`, description `SSL Control I/F`. `FT_OpenEx` by that serial and `FT_GetDeviceInfo` succeeded, then the handle was closed without sending transfers. No driver change is needed for this control-only identity/open path.
- A `FT_Read` with a 250 ms timeout returned zero bytes when no SSL 360 host session was active. A coordinated SSL 360 startup capture later showed an explicit I/O Mode GET and its state response. The production D2XX read/write session still needs implementation and hardware validation.

## Decision

The user clarified that SSL 360 need not remain usable in parallel: TimoxVasio is intended to replace its control application. D2XX enumeration and open were confirmed for the control interface, so no driver change is needed for this path. The repository now has a D2XX transport and a single worker for the captured I/O Mode GET/SET; runtime protocol behavior still requires a coordinated hardware validation. The SSL audio/ASIO driver remains untouched.

The protocol codec and D2XX transport are implemented. The engine and `ApplicationProfilesApiTests` targets compile, and the React production build succeeds. The API and GUI expose readback-backed I/O Mode, preamp switches, and documented monitor switches. ALT cannot be enabled until ALT speaker output is enabled; enabling that output sends sub-operation `0x07` to `(control, instance)` `(5,2)`, `(0x20,2)`, then `(0x20,3)`. Four bus master level controls use control 9, sub-operation `0x06`, and the documented linear u32 scale. Because those writes have no device acknowledgement, the API reports only the last value Timox sent, not a hardware readback. Loopback source supports only the verified enum values 0–2 via control 11, sub-operation `0x08`; the last value sent is likewise not device readback. Other menu values remain unavailable pending verification. The GUI sends control SETs only after a user action. No runtime read/write or physical hardware validation has been performed from TimoxVasio yet.

The audio USB interface and SSL ASIO audio path must remain untouched. No firmware operations are in scope.

## USB captures and readback on 2026-11-08

- The user’s I/O Mode capture contained five writes on bulk endpoint `0x02`. The `0x6b/0x07` request writes control `0x000e`, instance zero. The captured frames were `ff 6b 07 07 00 0e 00 00 00 00 87` for off and `ff 6b 07 07 00 0e 00 00 00 01 88` for on. The user confirmed the matching off/on/off/on/off sequence.
- The SSL 360 startup capture contained the I/O Mode read `ff 6b 06 03 00 0e 00 00 00 82` and the `0x6c/0x05` notification `ff 6c 09 05 00 0e 00 00 00 01 00 01 8a`. SSL 360 sent a separate write of zero about 155 ms later. The reason for that write was undetermined.
- Startup traffic showed a 256-byte flush, handshake `0x01/0x02/0x05/0x4b/0x4e`, 36 subscriptions (`0x13`), finalization (`0x1f/0x14`) and keepalive (`0x1b`).
- A later read-only test of the then-integrated engine API showed changing input levels on all four channels and output levels at `−120 dBFS`. It established D2XX input readback without qualifying signal injection or device writes.
- The same API test returned `actualSampleRateHz: null`. The startup capture linked GET `ff 6b 06 03 00 0c 00 00 00 80` to a `0x6c/0x11` response carrying `48000` Hz. Commit `66ac1a1` added the missing request and an offline regression test. Readback from the hardware after this correction was unverified.

See the [preview release guide](../../../gui/RELEASE.md) for the current packaging and qualification status.

## Sources

- Douze protocol facts (CC0; Linux USB topology and framing): <https://github.com/xenicle/douze/blob/main/PROTOCOL.md>
- Douze project scope and AGPL-3.0 implementation: <https://github.com/xenicle/douze>
- SSL driver and SSL 360 requirement: <https://support.solidstatelogic.com/hc/en-gb/articles/7659012506653-Do-I-need-to-install-any-audio-drivers-to-use-SSL-12>
