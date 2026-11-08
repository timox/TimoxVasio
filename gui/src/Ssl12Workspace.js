import React, { useCallback, useEffect, useState } from 'react';
import './Ssl12Workspace.css';

const route = '/api/v1/devices/ssl12';
const sendBuses = [['monitor', 'Monitor'], ['line34', 'Line 3–4'], ['headphoneA', 'Headphones A'], ['headphoneB', 'Headphones B']];

function PeakMeter({ label, value }) {
    const known = Number.isFinite(value);
    return <div className="ssl12-meter-row">
        <span>{label}</span>
        <progress max="60" value={known ? Math.max(0, Math.min(60, value + 60)) : 0} aria-label={`${label} peak level`} />
        <strong>{known ? `${value.toFixed(1)} dBFS` : '—'}</strong>
    </div>;
}

const hexWord = (value, digits = 8) => `0x${Number(value).toString(16).toUpperCase().padStart(digits, '0')}`;

export default function Ssl12Workspace() {
    const [snapshot, setSnapshot] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [busDraft, setBusDraft] = useState({});
    const [inputLevelDraft, setInputLevelDraft] = useState({});
    const [inputSendDraft, setInputSendDraft] = useState({});
    const [loopbackDraft, setLoopbackDraft] = useState(null);

    const refresh = useCallback(async () => {
        try {
            const response = await window.vasio.httpRequest('GET', route);
            if (response.status !== 200) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
            setError(response.body.error || '');
        } catch (requestError) {
            setError(requestError.message || 'SSL 12 status is unavailable');
        }
    }, []);

    useEffect(() => {
        refresh();
        const timer = window.setInterval(refresh, 1000);
        return () => window.clearInterval(timer);
    }, [refresh]);

    const controlsPending = snapshot?.pendingIoMode != null || snapshot?.pendingPreamp != null ||
        snapshot?.pendingMonitor != null || snapshot?.pendingAnalogInputLevel != null || snapshot?.pendingAnalogInputSend != null || snapshot?.pendingBusMaster != null || snapshot?.pendingLoopbackSource != null;

    const setIoMode = async () => {
        if (!snapshot?.available || typeof snapshot.ioMode !== 'boolean' || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { ioMode: !snapshot.ioMode });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'I/O Mode change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setPreamp = async (control, channel, value) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { control, channel, value });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Preamp control failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setMonitor = async (control, value) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { control, value });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Monitor control failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setBusLevel = async (bus, valueDb) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { bus, valueDb });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Bus level change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setAnalogInputLevel = async (channel, valueDb) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { channel, valueDb });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Analog input mix level change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setAnalogInputSend = async (channel, bus, valueDb) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { channel, bus, valueDb });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Input send change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setLoopbackSource = async (loopbackSource) => {
        if (!snapshot?.available || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.httpRequest('PUT', route, { loopbackSource });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Loopback source change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const preampControl = (channel, name, label, value) => {
        const pending = snapshot?.pendingPreamp?.channel === channel && snapshot?.pendingPreamp?.control === name;
        return <button type="button" key={name} className="ssl12-preamp-toggle"
            aria-pressed={value === true} disabled={!snapshot?.available || typeof value !== 'boolean' || busy || controlsPending || pending}
            onClick={() => setPreamp(name, channel, !value)}>
            <span>{label}</span><strong>{pending ? 'Waiting…' : value == null ? 'Reading…' : value ? 'On' : 'Off'}</strong>
        </button>;
    };

    const monitorControl = (name, label, value) => {
        const pending = snapshot?.pendingMonitor?.control === name;
        const altUnavailable = name === 'alt' && value !== true && snapshot?.monitoring?.altSpeakerEnabled !== true;
        return <button type="button" key={name} className="ssl12-preamp-toggle"
            aria-pressed={value === true} disabled={!snapshot?.available || typeof value !== 'boolean' || busy || controlsPending || pending || altUnavailable}
            onClick={() => setMonitor(name, !value)}>
            <span>{label}</span><strong>{pending ? 'Waiting…' : value == null ? 'Reading…' : value ? 'On' : 'Off'}</strong>
        </button>;
    };

    return <div className="ssl12-workspace">
        <div className="workspace-heading"><div><h2>SSL 12</h2><p>Hardware controls</p></div></div>
        <section className="section ssl12-card" aria-labelledby="ssl12-iomode-title">
            <div className="section-heading"><div><h3 id="ssl12-iomode-title">I/O Mode</h3>
                <p>Switch the SSL 12 between its internal mixer routing and direct I/O operation.</p></div>
                <span className={`ssl12-status ${snapshot?.available ? 'connected' : 'disconnected'}`}>
                    {snapshot?.available ? 'Connected' : 'Not detected'}
                </span>
            </div>
            <dl className="ssl12-details">
                <div><dt>Device</dt><dd>{snapshot?.serial || '—'}</dd></div>
                <div><dt>Device sample rate</dt><dd>{snapshot?.actualSampleRateHz == null ? 'Reading…' : `${snapshot.actualSampleRateHz.toLocaleString()} Hz`}</dd></div>
                <div><dt>Current mode</dt><dd>{snapshot?.ioMode == null ? 'Reading…' : snapshot.ioMode ? 'I/O Mode enabled' : 'I/O Mode disabled'}</dd></div>
                {snapshot?.pendingIoMode != null && <div><dt>Requested mode</dt><dd>{snapshot.pendingIoMode ? 'I/O Mode enabled' : 'I/O Mode disabled'} (waiting for device)</dd></div>}
            </dl>
            <button type="button" className="ssl12-toggle" onClick={setIoMode}
                disabled={!snapshot?.available || typeof snapshot?.ioMode !== 'boolean' || busy || controlsPending}>
                {busy ? 'Sending…' : snapshot?.ioMode ? 'Disable I/O Mode' : 'Enable I/O Mode'}
            </button>
            {error && <p className="ssl12-error" role="status">{error}</p>}
            {snapshot?.ioMode && <p className="ssl12-note">The SSL 12 internal mixer routing is bypassed while I/O Mode is enabled.</p>}
            <details className="ssl12-observations">
                <summary>Device status observations ({snapshot?.statusNotification?.observationCount || 0})</summary>
                <p>Unidentified fields are shown as raw values. Change counts compare consecutive notifications; up to 32 observations are retained while this SSL 12 serial remains selected.</p>
                {(() => {
                    const status = snapshot?.statusNotification;
                    const latest = status?.recentObservations?.[status.recentObservations.length - 1];
                    if (!latest) return <p>No status notification received yet.</p>;
                    const changes = status.fieldChangeCounts || {};
                    return <div className="ssl12-observation-content">
                        <div className="ssl12-observation-summary">
                            <span>Sample rate: {latest.sampleRateWord.toLocaleString()} Hz ({changes.sampleRateWord || 0} changes)</span>
                            {latest.unknownWords.map((word, index) => <span key={index}>Unknown word {index + 1}: {hexWord(word)} ({changes[`unknownWord${index + 1}`] || 0} changes)</span>)}
                            <span>Unknown trailing word: {hexWord(latest.unknownTrailingWord, 4)} ({changes.unknownTrailingWord || 0} changes)</span>
                        </div>
                        <div className="ssl12-observation-history" role="region" aria-label="Recent device status observations" tabIndex="0">
                            <table><thead><tr><th>Time</th><th>Rate word</th><th>Unknown 1</th><th>Unknown 2</th><th>Unknown 3</th><th>Trailing</th></tr></thead>
                                <tbody>{status.recentObservations.slice(-8).reverse().map((item, index) => <tr key={`${item.observedAtUnixMs}-${index}`}>
                                    <td>{new Date(item.observedAtUnixMs).toLocaleTimeString()}</td><td>{hexWord(item.sampleRateWord)}</td>
                                    {item.unknownWords.map((word, wordIndex) => <td key={wordIndex}>{hexWord(word)}</td>)}
                                    <td>{hexWord(item.unknownTrailingWord, 4)}</td>
                                </tr>)}</tbody>
                            </table>
                        </div>
                    </div>;
                })()}
            </details>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-preamps-title">
            <div className="section-heading"><div><h3 id="ssl12-preamps-title">Analog inputs</h3>
                <p>Switch phantom power, the 75 Hz high-pass filter and input polarity for each preamp. Inputs 3 and 4 also select the rear Line input. Mixer level is a separate digital gain control.</p></div></div>
            <div className="ssl12-preamp-grid">
                {(snapshot?.preamps || []).map(input => <article className="ssl12-preamp-channel" key={input.channel}>
                    <h4>Input {input.channel}</h4>
                    {preampControl(input.channel, 'phantom', '48 V', input.phantom)}
                    {preampControl(input.channel, 'highPass', 'High-pass', input.highPass)}
                    {preampControl(input.channel, 'polarity', 'Polarity Ø', input.polarity)}
                    {input.channel >= 3 && preampControl(input.channel, 'lineInstrument', 'Line input', input.lineInstrument)}
                    {(() => {
                        const sent = snapshot?.analogInputLevelLastSentDb?.[input.channel - 1];
                        const value = inputLevelDraft[input.channel] ?? sent ?? 0;
                        const pending = snapshot?.pendingAnalogInputLevel?.channel === input.channel;
                        return <>
                            <label className="ssl12-level-input">Input mix level (dB, −85 = mute)
                                <input type="number" min="-85" max="12" step="0.1" value={value}
                                    aria-label={`Input ${input.channel} mixer level in decibels`}
                                    onChange={event => setInputLevelDraft(current => ({ ...current, [input.channel]: event.target.value }))} />
                            </label>
                            <p className="ssl12-note">Last sent by Timox: {sent == null ? 'none' : `${sent} dB`}</p>
                            <button type="button" disabled={!snapshot?.available || busy || controlsPending || pending || value === '' || !Number.isFinite(Number(value)) || Number(value) < -85 || Number(value) > 12}
                                onClick={() => setAnalogInputLevel(input.channel, Number(value))}>{pending ? 'Sending…' : 'Set mix level'}</button>
                        </>;
                    })()}
                    <h5>Sends (center pan)</h5>
                    {sendBuses.map(([bus, label], busIndex) => {
                        const draftKey = `${input.channel}:${bus}`;
                        const sent = snapshot?.analogInputSendsLastSentDb?.[input.channel - 1]?.[busIndex];
                        const value = inputSendDraft[draftKey] ?? sent ?? -85;
                        const pending = snapshot?.pendingAnalogInputSend?.channel === input.channel && snapshot?.pendingAnalogInputSend?.bus === bus;
                        return <div key={bus}>
                            <label className="ssl12-level-input">{label} send (dB, −85 = mute)
                                <input type="number" min="-85" max="12" step="0.1" value={value}
                                    aria-label={`Input ${input.channel} send to ${label} in decibels`}
                                    onChange={event => setInputSendDraft(current => ({ ...current, [draftKey]: event.target.value }))} />
                            </label>
                            <p className="ssl12-note">Last sent by Timox: {sent == null ? 'none' : `${sent} dB`}</p>
                            <button type="button" disabled={!snapshot?.available || busy || controlsPending || pending || value === '' || !Number.isFinite(Number(value)) || Number(value) < -85 || Number(value) > 12}
                                onClick={() => setAnalogInputSend(input.channel, bus, Number(value))}>{pending ? 'Sending…' : 'Set send'}</button>
                        </div>;
                    })}
                </article>)}
            </div>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-meters-title">
            <div className="section-heading"><div><h3 id="ssl12-meters-title">Hardware peak meters</h3>
                <p>Latest levels reported by the SSL 12 control interface, independent of Timox’s routed audio meters.</p></div></div>
            <div className="ssl12-meter-grid">
                <article className="ssl12-preamp-channel"><h4>Analog inputs</h4>
                    {(snapshot?.meters?.analogInputsDbfs || [null, null, null, null]).map((value, index) =>
                        <PeakMeter key={index} label={`Input ${index + 1}`} value={value} />)}
                </article>
                {[['line34Dbfs', 'Line 3–4'], ['headphoneADbfs', 'Headphones A'],
                    ['headphoneBDbfs', 'Headphones B'], ['monitorDbfs', 'Monitor']].map(([key, label]) =>
                    <article className="ssl12-preamp-channel" key={key}><h4>{label}</h4>
                        {(snapshot?.meters?.[key] || [null, null]).map((value, index) =>
                            <PeakMeter key={index} label={index === 0 ? 'Left' : 'Right'} value={value} />)}
                    </article>)}
            </div>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-monitor-title">
            <div className="section-heading"><div><h3 id="ssl12-monitor-title">Monitor controls</h3>
                <p>Control the monitor output and alternate speaker selection. Enable ALT speakers before selecting ALT.</p></div></div>
            <div className="ssl12-preamp-grid">
                {monitorControl('phaseInvertLeft', 'Left phase Ø', snapshot?.monitoring?.phaseInvertLeft)}
                {monitorControl('mono', 'Mono', snapshot?.monitoring?.mono)}
                {monitorControl('dim', 'Dim', snapshot?.monitoring?.dim)}
                {monitorControl('cut', 'Cut', snapshot?.monitoring?.cut)}
                {monitorControl('altSpeakerEnabled', 'ALT speaker enabled', snapshot?.monitoring?.altSpeakerEnabled)}
                {monitorControl('alt', 'ALT speaker', snapshot?.monitoring?.alt)}
            </div>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-bus-master-title">
            <div className="section-heading"><div><h3 id="ssl12-bus-master-title">Output bus levels</h3>
                <p>Set the software master level from mute (−∞, shown as −85) to +12 dB. The SSL Control I/F does not acknowledge these fader writes; Timox shows the last value it sent.</p></div></div>
            <div className="ssl12-bus-grid">
                {[["monitor", "Monitor"], ["line34", "Line 3–4"], ["headphoneA", "Headphones A"], ["headphoneB", "Headphones B"]].map(([bus, label]) => {
                    const sent = snapshot?.busMasterLevels?.find(level => level.bus === bus)?.lastSentDb;
                    const value = busDraft[bus] ?? sent ?? 0;
                    const pending = snapshot?.pendingBusMaster?.bus === bus;
                    return <article className="ssl12-preamp-channel" key={bus}>
                        <h4>{label}</h4>
                        <label className="ssl12-level-input">Requested level (dB, −85 = mute)
                            <input type="number" min="-85" max="12" step="0.1" value={value}
                                aria-label={`${label} requested level in decibels`}
                                onChange={event => setBusDraft(current => ({ ...current, [bus]: event.target.value }))} />
                        </label>
                        <p className="ssl12-note">Last sent by Timox: {sent == null ? 'none' : `${sent} dB`}</p>
                        <button type="button" disabled={!snapshot?.available || busy || controlsPending || pending || value === '' || !Number.isFinite(Number(value)) || Number(value) < -85 || Number(value) > 12}
                            onClick={() => setBusLevel(bus, Number(value))}>{pending ? 'Sending…' : 'Set level'}</button>
                    </article>;
                })}
            </div>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-loopback-title">
            <div className="section-heading"><div><h3 id="ssl12-loopback-title">Loopback source</h3>
                <p>Only None and the first two playback pairs are verified. The SSL 12 does not acknowledge this enum; Timox reports the last value sent.</p></div></div>
            <div className="ssl12-loopback-row">
                <label className="ssl12-level-input">Source to send
                    <select value={loopbackDraft ?? snapshot?.loopbackSourceLastSent ?? 0}
                        onChange={event => setLoopbackDraft(Number(event.target.value))}>
                        <option value={0}>None</option>
                        <option value={1}>Playback 1–2</option>
                        <option value={2}>Playback 3–4</option>
                    </select>
                </label>
                <button type="button" disabled={!snapshot?.available || busy || controlsPending}
                    onClick={() => setLoopbackSource(loopbackDraft ?? snapshot?.loopbackSourceLastSent ?? 0)}>
                    {snapshot?.pendingLoopbackSource != null ? 'Sending…' : 'Set source'}
                </button>
                <span>Last sent: {snapshot?.loopbackSourceLastSent == null ? 'none' : ['None', 'Playback 1–2', 'Playback 3–4'][snapshot.loopbackSourceLastSent]}</span>
            </div>
        </section>
    </div>;
}
