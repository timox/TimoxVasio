# TimoxVasio 1.3.3 — event-driven engine and plug-in relays

The ASIO driver moves to version 1.2.8. It reports every ASIO state change to the engine, which no longer scans for clients. The engine, the WASAPI bridges and the interface react to Windows and engine events instead of timed loops and retries.

Driver 1.2.8 installs to `C:\Program Files\Steinberg\VirtualASIO\1.2.8\TimoxVasio.dll`. Setup removes the 1.2.7 registration left by an earlier 1.3 install. Restart any audio application that still holds the old DLL open.

In the patchbay, each plug-in attached to a host application is a RELAI card inside a translucent zone that wraps the host's block. The plug-in's input and output are each either routed by TimoxVasio or left on the host track.

The PWAR network client starts again from an installed release: the engine wrongly rejected its SHA-256.

Windows x64 release. The installer is unsigned.
