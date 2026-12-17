import React, { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';

const dismissedKey = 'timox.audioSetupAssistant.dismissed';

export function useSetupAssistant({ apiState, engine, configurationDirty }) {
    const [stage, setStage] = useState(null);
    const launcher = useRef(null);
    const heading = useRef(null);
    const manual = useRef(false);
    useEffect(() => {
        if (!manual.current) return;
        if (stage) heading.current?.focus();
        else {
            launcher.current?.focus();
            manual.current = false;
        }
    }, [stage]);
    const initialized = useRef(false);
    useEffect(() => {
        if (initialized.current || !apiState || !engine) return;
        initialized.current = true;
        if (configurationDirty || engine.physicalDriverId || engine.state !== 'idle' ||
            (engine.clockSource?.kind && engine.clockSource.kind !== 'asio') ||
            apiState.configurationRevision || apiState.configuredRoutes?.length ||
            apiState.configuredWasapiBridges?.length || apiState.nativeAudio?.enabled) return;
        try { if (window.localStorage.getItem(dismissedKey)) return; } catch {}
        setStage('welcome');
    }, [apiState, engine, configurationDirty]);
    const dismiss = () => {
        setStage(null);
        try { window.localStorage.setItem(dismissedKey, '1'); } catch {}
    };
    return { stage, setStage, dismiss, launcher, heading, open: () => { manual.current = true; setStage('welcome'); } };
}

export function SetupAssistant({ assistant, asioDrivers, selectedAsio, locked, onWindows, onAsio, onRouting, ready, onConfigure }) {
    const { stage, dismiss } = assistant;
    if (!stage) return null;
    return <section className="setup-guide" aria-label="Audio setup assistant">
        <div className="section-heading">
            <h3 ref={assistant.heading} tabIndex={-1}>{stage === 'welcome' ? '1 · Where should you hear sound?' :
                ready ? '3 · Connect your application' : '2 · Set up your device'}</h3>
            <button type="button" onClick={dismiss}>{ready && stage !== 'welcome' ? 'Finish' : 'Close guide'}</button>
        </div>
        {stage === 'welcome' ? <>
            <p>Connect your speakers or headphones. Choose how TimoxVasio should reach them. You can change this later.</p>
            <div className="setup-choices">
                <div><strong>Windows audio (WASAPI)</strong>
                    <p>Use your usual speakers, USB headset or built-in sound card. You can listen to a test before choosing.</p>
                    <button disabled={locked} type="button" onClick={onWindows}>Find my Windows output</button>
                </div>
                <div><strong>Audio interface (ASIO)</strong>
                    <p>{!asioDrivers.length ? 'No ASIO driver detected. Connect your interface or use Windows audio.' :
                        asioDrivers.length === 1 ? 'One ASIO driver detected. Use it if your speakers or headphones are connected to this interface.' :
                            `${asioDrivers.length} ASIO drivers detected. Choose the interface connected to your speakers or headphones.`}</p>
                    <div className="analysis-actions">
                        {!asioDrivers.length && <button type="button" disabled>Choose an ASIO interface</button>}
                        {asioDrivers.map(driver => <button key={driver.id} type="button" disabled={locked}
                            onClick={() => onAsio(driver.id)}>Use {driver.name}
                            {asioDrivers.some(other => other.id !== driver.id && other.name === driver.name) && ` · ${driver.id}`}</button>)}
                    </div>
                </div>
            </div>
        </> : ready ? <>
            <p>Open your music application and select TimoxVasio as its ASIO driver. In Routing, connect its outputs 1 and 2 to the left and right channels of your device. Start playback at low volume.</p>
            <button type="button" onClick={onRouting}>Open Routing</button>
        </> : <>
            <p>{stage === 'windows' ? 'Choose a Windows output, test it and confirm where you hear the two notes.' :
                selectedAsio ? `${selectedAsio.name} selected. Keep the default rate and buffer size to start.` :
                    'Choose an available ASIO driver below or go back to Windows audio.'} Then click Apply configuration. If opening the device fails, check Diagnostic.</p>
            <div className="analysis-actions">
                <button type="button" onClick={onConfigure}>Show device settings</button>
                <button type="button" onClick={() => assistant.setStage('welcome')}>Back to device types</button>
            </div>
        </>}
    </section>;
}

// Confirmation belongs to one endpoint. A late reply cannot confirm a new
// selection, including a device removed and then reconnected with the same ID.
export function useOutputTest(driverId) {
    const [result, setResult] = useState(null);
    const activeRequest = useRef(null);
    useEffect(() => {
        setResult(null);
        return () => { activeRequest.current = null; };
    }, [driverId]);
    const phase = result?.id === driverId ? result?.phase : null;
    const set = (next, message) => setResult({ id: driverId, phase: next, message });
    const play = async () => {
        const request = Symbol();
        activeRequest.current = request;
        set('playing');
        try {
            const reply = await engineClient.testWasapiOutput(driverId);
            if (request !== activeRequest.current) return;
            if (reply?.driverId !== driverId) throw new Error('The engine did not confirm the requested output.');
            set('played');
        } catch (error) {
            if (request === activeRequest.current) set('failed', error.message);
        }
    };
    return { phase, play, message: result?.message, confirm: () => set('confirmed'), reject: () => set('silent') };
}

export function UnavailableOutputs({ devices = [] }) {
    const unavailable = devices.filter(device => device.flow === 'render' &&
        (device.state !== 1 || device.error || !device.mixFormat?.channels || !device.mixFormat?.sampleRate));
    if (!unavailable.length) return null;
    const reasons = { 2: 'Disabled in Windows', 4: 'Device not present', 8: 'Unplugged' };
    return <details>
        <summary>Unavailable outputs ({unavailable.length})</summary>
        <ul>{unavailable.map(device => <li key={device.id}>{device.name || device.id} · {reasons[device.state] || device.error || 'Audio format unavailable'}</li>)}</ul>
        <p>Reconnect or enable the device in Windows Settings → System → Sound and refresh Windows endpoints.</p>
    </details>;
}

export function OutputTest({ test, disabled, name }) {
    const busy = test.phase === 'playing';
    if (!engineClient.supports('testWasapiOutput')) return <p role="alert">Update the TimoxVasio engine and Control to test this output.</p>;
    return <div className="setup-audition">
        <strong>Listen before applying</strong>
        <p>Lower the volume first. Two soft notes will play on {name} in shared mode. Your connections stay unchanged.</p>
        <div className="analysis-actions">
            <button type="button" disabled={disabled || busy} onClick={test.play}>{busy ? 'Playing…' : 'Test sound'}</button>
            {test.phase === 'played' && <>
                <button type="button" disabled={disabled} onClick={test.confirm}>I heard both notes here</button>
                <button type="button" disabled={disabled} onClick={test.reject}>Silent or wrong device</button>
            </>}
        </div>
        <div aria-live="polite">
            {test.phase === 'played' && <p>Did you hear both notes on the intended speakers or headphones?</p>}
            {test.phase === 'confirmed' && <p>Output confirmed · {name}</p>}
            {test.phase === 'failed' && <p role="alert">{test.message} Try another output or refresh Windows endpoints.</p>}
            {test.phase === 'silent' && <p>Check power, mute and the Windows volume mixer. HDMI may lead to a screen without speakers. Reconnect Bluetooth headphones or select another output, then test again.</p>}
        </div>
    </div>;
}
