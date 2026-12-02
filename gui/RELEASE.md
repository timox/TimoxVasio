# TimoxVasio preview packaging

See the [optional module policy and upstream sources](../docs/MODULES.md).

The current GUI candidate is **1.3.0-alpha.29**. It bundles the generic engine,
API **1.1**, PWAR **0.1.0-alpha.1**, and the canonical ASIO driver **1.2.7**.
The installer offers the separate SSL 12 control module as an optional component.
The checkbox starts unchecked on a fresh install and checked if the previous
installation includes the module. Clear it during an upgrade to remove the module.
The module owns its local API and talks directly
to the device; the engine does not contain its protocol, USB transport or API.
The MIDI patchbay is not part of this preview. The test installer is not a stable
1.3.0 release.

Close ASIO applications and uninstall **Timox VASIO Control 1.2.7** before running
the 1.3.0 preview Setup. The products have separate Windows installer identities
and share the same ASIO driver registration. The Setup stops if the stable
1.2.7 registration is still present.

The installer offers PWAR as a separate option.
It is off on a fresh install and selected on upgrade if the previous installer
installed its client. Clearing it removes the client and retains its settings.
The module selection page checks for the 64-bit D2XX library and lists the Linux
relay and UDP requirements for PWAR. TimoxVasio checks the peer during use, when
its address is known. The packaged alpha.26 predates the PWAR option.

The setup registers the driver from
`C:\Program Files\Steinberg\VirtualASIO\1.2.7`; the portable executable does
not register or install the driver. This is an unsigned preview, not a stable
1.3.0 release.

`artifacts.lock.json` records the component revisions and SHA-256 pins. The
unified build script compiles the canonical engine, SSL 12 module, PWAR and
driver from one clean source revision, creates the driver ZIP and test installer,
then verifies packaged engine binaries and API schema copies.
`gui/dist/TimoxVasio Driver 1.2.7.zip`
contains the same driver hash as the setup and canonical driver build.

Routing graph appearance is stored in the user's existing local profile. Block
palettes and outgoing-link styles use a separate preference key, so restoring the
default layout and upgrading the application preserve the choices. The graph
uses [React Flow edge markers](https://reactflow.dev/examples/edges/markers) and
[custom edges](https://reactflow.dev/learn/customization/custom-edges).

The SSL 12 module is still an alpha feature. Hardware control, disconnect and
reconnect behavior have not been qualified through TimoxVasio. Several SSL 12
matrix writes are unacknowledged; the API labels them as last-sent values.
