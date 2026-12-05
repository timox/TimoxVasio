# TimoxVasio SC FX for Renoise

[Français](README.md) · [XRNX tool](com.timoxvasio.scfx.xrnx)

The tool runs a dedicated SuperCollider server on a stereo send. Edit the SC function from Renoise during playback. The initial patch is a stereo delay at 120 and 185 ms.

```mermaid
flowchart LR
    P["Track · #Send"] --> D["Renoise send · OUT 3–4"]
    D -->|TimoxVasio| S["scsynth · IN 1–2 → effect → OUT 1–2"]
    S -->|TimoxVasio| R["Renoise return · #Line Input 1–2"]
    R --> M["Master · OUT 1–2"]
```

### Setup

1. Windows x64, Renoise API 6.2, TimoxVasio 1.3.2 stable, Node.js 22+ on PATH and SuperCollider installed in `Program Files\SuperCollider-<version>`. In TimoxVasio Control, start the engine with the session clock and monitor output.
2. Select **ASIO → TimoxVasio** in Renoise. Under **Routing → Configure process…**, the Renoise profile needs at least **4 outputs / 2 inputs**, and scsynth needs **2 outputs / 2 inputs**. A profile change takes effect the next time that process opens the driver.
3. Assign the Master to **OUT 1–2** and patch this pair to the monitors in Control. Assign a send track to **OUT 3–4** and insert **#Send** on the source track. On a separate track routed to Master, insert **#Line Input** on **IN 1–2**. Sending the return back to the send track would create a feedback loop.
4. Open the XRNX in Renoise. Under **Tools → TimoxVasio → SC FX**, **Start** launches SC and connects both pairs. **Send OUT** and **Return IN** specify the first channel of each pair. The default API port is **52525**.

**Evaluate** replaces the effect with the function shown in the editor. Its argument carries the two input channels. Return the processed signal from the function. **Stop** removes the four tool cables and closes its SC processes. Closing the window keeps the effect running. An occupied input prevents patching.

The launcher reclaims its logical index after a PID change or engine reconnection. It derives the index from the Renoise instance’s routing identity. When several Renoise instances use automatic identities, their opening order determines that identity.

### Verification

Offline tests cover the API contract, routing and concurrent configuration edits. The Lua test simulates the Renoise host. With a simulated OSC server, sclang 3.14.1 compiles the effect, creates and replaces the synth and reports an invalid function. In-host XRNX operation and the hardware ASIO round trip await validation.
