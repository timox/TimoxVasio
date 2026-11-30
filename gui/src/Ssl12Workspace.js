import React, { useCallback, useEffect, useRef, useState } from 'react';
import './Ssl12Workspace.css';
import SectionTabs from './SectionTabs';

const sendBuses = [['line34', 'Line 3–4'], ['headphoneA', 'Headphones A'], ['headphoneB', 'Headphones B']];
const userButtonFunctions = ['Dim', 'Cut', 'Mono sum', 'Invert left phase', 'ALT', 'Talkback'];
const physicalButtons = ['CUT', 'ALT', 'TALK'];
const mixerStripNames = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Playback 1–2', 'Playback 3–4', 'Playback 5–6', 'Playback 7–8'];

function PeakMeter({ label, value }) {
    const known = Number.isFinite(value);
    const level = known ? Math.max(0, Math.min(60, value + 60)) : 0;
    return <div className="ssl12-meter-row">
        <span>{label}</span>
        <div className="ssl12-meter-track" role="meter" aria-label={`${label} peak level`} aria-valuemin="-60" aria-valuemax="0" aria-valuenow={known ? Math.max(-60, Math.min(0, value)) : undefined} aria-valuetext={known ? `${value.toFixed(1)} dBFS` : 'No data'}>
            <span style={{ height: `${level / 60 * 100}%` }} />
        </div>
        <strong>{known ? `${value.toFixed(1)} dBFS` : 'No data'}</strong>
    </div>;
}

function LevelFader({ label, valueDb, disabled, pending, orientation = 'vertical', onCommit }) {
    const [draft, setDraft] = useState(valueDb);
    const dirty = useRef(false);
    useEffect(() => { if (!dirty.current) setDraft(valueDb); }, [valueDb]);
    const commit = () => {
        if (!dirty.current) return;
        dirty.current = false;
        onCommit(draft);
    };
    return <label className={`ssl12-fader ssl12-fader-${orientation}`}>
        <span className="ssl12-fader-label">{label}</span>
        <strong className="ssl12-fader-value">{pending ? 'Sending…' : draft <= -85 ? '−∞ dB' : `${draft.toFixed(1)} dB`}</strong>
        <input type="range" min="-85" max="12" step="0.5" value={draft}
            aria-label={`${label} level`} aria-valuetext={draft <= -85 ? 'Mute' : `${draft.toFixed(1)} decibels`}
            disabled={disabled || pending}
            onChange={event => { dirty.current = true; setDraft(Number(event.target.value)); }}
            onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
        {orientation === 'vertical' && <span className="ssl12-fader-scale" aria-hidden="true"><span>+12</span><span>0</span><span>−30</span><span>−60</span><span>−∞</span></span>}
    </label>;
}

function PanControl({ label, value, disabled, onCommit }) {
    const [draft, setDraft] = useState(value);
    const dirty = useRef(false);
    useEffect(() => { if (!dirty.current) setDraft(value); }, [value]);
    const commit = () => {
        if (!dirty.current) return;
        dirty.current = false;
        onCommit(draft);
    };
    return <label className="ssl12-level-input">{label} pan: {draft < 0 ? `L ${Math.abs(draft)}` : draft > 0 ? `R ${draft}` : 'Center'}
        <input type="range" min="-100" max="100" step="1" value={draft}
            aria-label={`${label} pan`} disabled={disabled}
            onChange={event => { dirty.current = true; setDraft(Number(event.target.value)); }}
            onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </label>;
}

const hexWord = (value, digits = 8) => `0x${Number(value).toString(16).toUpperCase().padStart(digits, '0')}`;

export default function Ssl12Workspace({ apiState }) {
    const [snapshot, setSnapshot] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [processes, setProcesses] = useState(null);
    const [processMessage, setProcessMessage] = useState('');
    const snapshotGeneration = useRef(0);
    const [loopbackDraft, setLoopbackDraft] = useState(null);
    const [tab, setTab] = useState('outputs');
    const directEnabled = snapshot?.enabled === true;
    const ssl360Running = Boolean(processes?.length);

    const sslOutputBuses = [
        ['monitor', 'Monitor', 'monitorDbfs', 1], ['line34', 'Line 3–4', 'line34Dbfs', 3],
        ['headphoneA', 'Headphones A', 'headphoneADbfs', 5], ['headphoneB', 'Headphones B', 'headphoneBDbfs', 7]
    ];
    const physical = (apiState?.physicalDrivers || []).find(driver => driver.id === apiState?.engine?.physicalDriverId);
    const clients = (apiState?.virtualDrivers || []).flatMap(driver => driver.clients || []);
    const outputRoutes = sslOutputBuses.map(([, , , firstChannel]) => {
        return (apiState?.routes || []).filter(item => {
            const destination = /^physical:(.+):output:(\d+)$/.exec(item.destinationEndpointId || '');
            return destination?.[1] === apiState?.engine?.physicalDriverId &&
                [firstChannel, firstChannel + 1].includes(Number(destination[2]));
        }).map(item => {
            const source = /^virtual:TimoxVasio:(\d+):output:(\d+)$/.exec(item.sourceEndpointId || '');
            const client = source && clients.find(entry => String(entry.pid) === source[1]);
            const destination = physical?.outputEndpoints?.find(endpoint => endpoint.id === item.destinationEndpointId);
            return `${client?.processName || 'Application'} ${source ? `ch ${source[2]}` : ''} → ${destination?.name || item.destinationEndpointId}`;
        });
    });

    const refresh = useCallback(async () => {
        const generation = snapshotGeneration.current;
        try {
            const response = await window.vasio.ssl12Request('GET');
            if (generation !== snapshotGeneration.current) return;
            if (response.status !== 200) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
            setError(response.body.error || '');
        } catch (requestError) {
            if (generation === snapshotGeneration.current) setError(requestError.message || 'SSL 12 status is unavailable');
        }
    }, []);

    useEffect(() => {
        if (!directEnabled || busy) return undefined;
        const timer = window.setInterval(refresh, 1000);
        return () => window.clearInterval(timer);
    }, [busy, directEnabled, refresh]);

    const checkSsl360 = async () => {
        setBusy(true);
        setProcessMessage('');
        try {
            setProcesses(await window.vasio.getSsl360Processes());
            await refresh();
        } catch (requestError) {
            setProcesses(null);
            setProcessMessage(requestError.message);
        } finally { setBusy(false); }
    };

    const changeProcesses = async action => {
        setBusy(true);
        setProcessMessage('');
        try {
            const starting = action === 'start';
            const { canceled, processes: remaining } = await (starting ? window.vasio.startSsl360Processes() : window.vasio.stopSsl360Processes());
            setProcesses(remaining);
            if (!canceled && !starting && remaining.length) setProcessMessage(`Still running: ${remaining.join(', ')}`);
            if (!canceled && starting && !remaining.length) setProcessMessage('SSL 360° did not report a running process. Check again before enabling direct control.');
            if (starting && !remaining.length) setProcesses(null);
        } catch (requestError) {
            setProcesses(null);
            setProcessMessage(requestError.message);
        } finally { setBusy(false); }
    };

    const controlsPending = snapshot?.pendingIoMode != null || snapshot?.pendingPreamp != null ||
        snapshot?.pendingMonitor != null || snapshot?.pendingHeadphoneBusMode != null || snapshot?.pendingMixerStrip != null || snapshot?.pendingMixerStripSend != null || snapshot?.pendingAnalogInputLevel != null || snapshot?.pendingAnalogInputSend != null || snapshot?.pendingBusMaster != null || snapshot?.pendingLoopbackSource != null || snapshot?.pendingUserButtonAssignment != null;

    const setModuleEnabled = async enabled => {
        if (!snapshot || busy || (enabled && (processes === null || ssl360Running))) return;
        snapshotGeneration.current++;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { enabled });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'SSL 12 module change failed');
            if (enabled) setProcesses(null);
        } finally {
            snapshotGeneration.current++;
            setBusy(false);
        }
    };

    const setIoMode = async () => {
        if (!snapshot?.available || typeof snapshot.ioMode !== 'boolean' || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { ioMode: !snapshot.ioMode });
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
            const response = await window.vasio.ssl12Request('PUT', { control, channel, value });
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
            const response = await window.vasio.ssl12Request('PUT', { control, value });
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
            const response = await window.vasio.ssl12Request('PUT', { bus, valueDb });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Bus level change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setHeadphoneBusMode = async (bus, mode, value) => {
        if (!snapshot?.available || busy || controlsPending) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { bus, mode, value });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Headphone bus mode change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setMixerStripSend = async (strip, bus, valueDb) => {
        if (!snapshot?.available || busy || controlsPending) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { strip, bus, valueDb });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Mixer send change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setMixerStrip = async (strip, patch) => {
        if (!snapshot?.available || busy || controlsPending) return;
        const current = snapshot.mixerStrips?.[strip - 1] || { faderDb: 0, pan: 0, mute: false, solo: false };
        const faderDb = patch.faderDb === undefined ? current.faderDb : patch.faderDb <= -85 ? null : patch.faderDb;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', {
                strip, pan: current.pan, mute: current.mute, solo: current.solo, ...patch, faderDb
            });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Mixer strip change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setDirectRoute = async (strip, enabled) => {
        if (!snapshot?.available || busy || controlsPending) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { directRoute: { strip, enabled } });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Direct routing change failed');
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
            const response = await window.vasio.ssl12Request('PUT', { loopbackSource });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'Loopback source change failed');
        } finally {
            setBusy(false);
            refresh();
        }
    };

    const setUserButtonAssignment = async (button, functionId) => {
        if (!snapshot?.available || busy || functionId == null) return;
        setBusy(true);
        setError('');
        try {
            const response = await window.vasio.ssl12Request('PUT', { button, function: functionId });
            if (response.status !== 202) throw new Error(response.body?.message || `HTTP ${response.status}`);
            setSnapshot(response.body);
        } catch (requestError) {
            setError(requestError.message || 'User button assignment failed');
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

    const inputSends = indexes => <section className="section ssl12-card" aria-label="Mixer auxiliary sends">
        <div className="section-heading"><div><h3>Mixer auxiliary sends</h3>
        <p>Auxiliary sends for all eight mixer strips. Monitor is the main mix. Values show the last level sent by Timox.</p></div></div>
        <div className="ssl12-preamp-grid">
        {mixerStripNames.map((stripLabel, index) => <article className="ssl12-preamp-channel" key={stripLabel}>
                <h4>{stripLabel}</h4>
                {indexes.map(busIndex => {
                    const [bus, label] = sendBuses[busIndex];
                    const desired = snapshot?.mixerStripSends?.[index]?.[busIndex];
                    const sent = snapshot?.mixerStripSendsLastSentDb?.[index]?.[busIndex];
                    const pending = snapshot?.pendingMixerStripSend?.strip === index + 1 && snapshot?.pendingMixerStripSend?.bus === bus;
                    return <div className="ssl12-send-fader" key={bus}>
                        <LevelFader orientation="horizontal" label={label} valueDb={desired ?? -85}
                            disabled={!snapshot?.available || busy || controlsPending} pending={pending}
                            onCommit={valueDb => setMixerStripSend(index + 1, bus, valueDb)} />
                        <small>{desired == null ? 'Muted' : `${desired} dB`}; last sent: {sent == null ? 'none' : `${sent} dB`}</small>
                    </div>;
                })}
            </article>)}
        </div>
    </section>;

    return <div className="ssl12-workspace">
        <section className="section ssl12-card" aria-label="SSL 12 Direct Control">
            <div className="section-heading"><div><h2>SSL 12 Direct Control</h2>
                <p role="status">{processMessage || (ssl360Running ? `Running: ${processes.join(', ')}` :
                    processes ? 'No SSL 360° processes are running.' : 'Check for SSL 360° processes first.')}</p>
                {directEnabled && <p>{snapshot.available ? 'SSL Control I/F connected.' : 'Looking for SSL Control I/F…'}</p>}
            </div>
                <div className="ssl360-actions">
                    <button type="button" disabled={busy} onClick={checkSsl360}>Check for SSL 360° processes</button>
                    {ssl360Running && <button type="button" disabled={busy} onClick={() => changeProcesses('stop')}>Stop SSL 360°…</button>}
                    {!directEnabled && !ssl360Running && processes && <button type="button" disabled={busy || !snapshot}
                        onClick={() => changeProcesses('start')}>Start SSL 360°</button>}
                    <button type="button" disabled={busy || !snapshot || (!directEnabled && (processes === null || ssl360Running))}
                        aria-pressed={directEnabled} onClick={() => setModuleEnabled(!directEnabled)}>
                        {directEnabled ? 'Disable SSL 12 Direct Control' : 'Enable SSL 12 Direct Control'}
                    </button>
                </div>
            </div>
            {error && <p className="ssl12-error" role="status">{error}</p>}
        </section>
        {directEnabled && <>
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
            {snapshot?.ioMode && <p className="ssl12-note">I/O Mode uses the SSL 12 fixed direct routing. Audio continues; matrix controls are sent by Timox but hardware application is not confirmed.</p>}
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
        <section className="section ssl12-card" aria-labelledby="ssl12-bus-master-title">
            <div className="section-heading"><div><h3 id="ssl12-bus-master-title">Outputs · meters and volume</h3>
                <p>Live SSL 12 output meters and the last master levels sent by Timox. Active Timox routes are listed for each physical output pair.</p></div></div>
            <div className="ssl12-output-overview">
                {sslOutputBuses.map(([bus, label, meterKey, firstChannel], index) => {
                    const channels = `${firstChannel}–${firstChannel + 1}`;
                    const sent = snapshot?.busMasterLevels?.find(level => level.bus === bus)?.lastSentDb;
                    const pending = snapshot?.pendingBusMaster?.bus === bus;
                    return <article className="ssl12-output-card" key={bus}>
                        <h4>{label} <small>Outputs {channels}</small></h4>
                        <div className="ssl12-output-meters">{(snapshot?.meters?.[meterKey] || [null, null]).map((value, channel) =>
                            <PeakMeter key={channel} label={channel === 0 ? 'L' : 'R'} value={value} />)}</div>
                        <LevelFader orientation="horizontal" label={`${label} master`} valueDb={sent ?? 0}
                            disabled={!snapshot?.available || busy || controlsPending} pending={pending}
                            onCommit={valueDb => setBusLevel(bus, valueDb)} />
                        <small className="ssl12-route-summary">{apiState
                            ? outputRoutes[index].length ? `Active Timox routes: ${outputRoutes[index].join('; ')}` : 'No active Timox route to this output pair'
                            : 'Timox route status unavailable'}</small>
                        <small>Last sent by Timox: {sent == null ? 'none' : `${sent} dB`}</small>
                    </article>;
                })}
            </div>
        </section>
        <SectionTabs id="ssl12-routing" label="SSL 12 sections" value={tab} onChange={setTab}
            tabs={[{id:'inputs',label:'Inputs'},{id:'outputs',label:'Outputs'},{id:'headphones',label:'Headphones A/B'}]} />
        {snapshot?.ioMode && <p className="ssl12-note" role="status">I/O Mode is active: fixed direct routing is in use. Timox continues to send matrix controls, but the SSL 12 does not confirm their application in this mode.</p>}
        <div className="ssl12-tab-panel" role="tabpanel" id="ssl12-routing-panel-inputs" aria-labelledby="ssl12-routing-tab-inputs" hidden={tab !== 'inputs'}>
        <section className="section ssl12-card" aria-labelledby="ssl12-preamps-title">
            <div className="section-heading"><div><h3 id="ssl12-preamps-title">Analog inputs</h3>
                <p>Switch phantom power, the 75 Hz high-pass filter and input polarity for each preamp. Inputs 3 and 4 also select the rear Line input. The analog preamp gain stays on the hardware knob; Input mix below is a separate digital level.</p></div></div>
            <div className="ssl12-preamp-grid">
                {(snapshot?.preamps || []).map(input => <article className="ssl12-preamp-channel" key={input.channel}>
                    <h4>Input {input.channel}</h4>
                    {preampControl(input.channel, 'phantom', '48 V', input.phantom)}
                    {preampControl(input.channel, 'highPass', 'High-pass', input.highPass)}
                    {preampControl(input.channel, 'polarity', 'Polarity Ø', input.polarity)}
                    {input.channel >= 3 && preampControl(input.channel, 'lineInstrument', 'Line input', input.lineInstrument)}
                    {(() => {
                        const strip = snapshot?.mixerStrips?.[input.channel - 1] || { faderDb: 0 };
                        const pending = snapshot?.pendingMixerStrip === input.channel;
                        return <>
                            <LevelFader label="Input mix" valueDb={strip.faderDb ?? -85}
                                disabled={!snapshot?.available || busy || controlsPending} pending={pending}
                                onCommit={faderDb => setMixerStrip(input.channel, { faderDb })} />
                            <p className="ssl12-note">Fader value: {strip.faderDb == null ? 'mute' : `${strip.faderDb} dB`}</p>
                        </>;
                    })()}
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
            </div>
        </section>
        </div>
        <div className="ssl12-tab-panel" role="tabpanel" id="ssl12-routing-panel-outputs" aria-labelledby="ssl12-routing-tab-outputs" hidden={tab !== 'outputs'}>
        <section className="section ssl12-card" aria-labelledby="ssl12-main-mixer-title">
            <div className="section-heading"><div><h3 id="ssl12-main-mixer-title">Main mixer</h3>
                <p>Eight SSL mixer strips. Fader, pan, mute and solo update the main stereo matrix; sends remain independent.</p></div></div>
            <div className="ssl12-preamp-grid">
                {mixerStripNames.map((label, index) => {
                    const strip = snapshot?.mixerStrips?.[index] || { faderDb: 0, pan: 0, mute: false, solo: false };
                    const pending = snapshot?.pendingMixerStrip === index + 1;
                    return <article className="ssl12-preamp-channel" key={label}>
                        <h4>{label}</h4>
                        <LevelFader orientation="horizontal" label="Main level" valueDb={strip.faderDb ?? -85}
                            disabled={!snapshot?.available || busy || controlsPending} pending={pending}
                            onCommit={faderDb => setMixerStrip(index + 1, { faderDb })} />
                        <PanControl label={label} value={strip.pan}
                            disabled={!snapshot?.available || busy || controlsPending}
                            onCommit={pan => setMixerStrip(index + 1, { pan })} />
                        <div className="ssl12-preamp-grid">
                            <button type="button" className="ssl12-preamp-toggle" aria-pressed={strip.mute}
                                disabled={!snapshot?.available || busy || controlsPending}
                                onClick={() => setMixerStrip(index + 1, { mute: !strip.mute })}>Mute</button>
                            <button type="button" className="ssl12-preamp-toggle" aria-pressed={strip.solo}
                                disabled={!snapshot?.available || busy || controlsPending}
                                onClick={() => setMixerStrip(index + 1, { solo: !strip.solo })}>Solo</button>
                            {index >= 4 && (() => {
                                const sendIndex = index - 5;
                                const routed = index === 4 ? strip.faderDb != null : snapshot?.mixerStripSends?.[index]?.[sendIndex] != null;
                                const target = ['Monitor', 'Line 3–4', 'Headphones A', 'Headphones B'][index - 4];
                                return <button type="button" className="ssl12-preamp-toggle" aria-pressed={routed}
                                    disabled={!snapshot?.available || busy || controlsPending}
                                    onClick={() => setDirectRoute(index + 1, !routed)}>Direct to {target}</button>;
                            })()}
                        </div>
                        {pending && <small role="status">Sending matrix…</small>}
                    </article>;
                })}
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
        <section className="section ssl12-card" aria-labelledby="ssl12-user-buttons-title">
            <div className="section-heading"><div><h3 id="ssl12-user-buttons-title">Physical button assignments</h3>
                <p>Assign functions to the physical CUT, ALT and TALK buttons, from left to right. The SSL 12 does not acknowledge these settings; Timox shows only the last value it sent.</p></div></div>
            <div className="ssl12-preamp-grid">
                {[1, 2, 3].map((button, index) => {
                    const sent = snapshot?.userButtonAssignmentsLastSent?.[index];
                    const pending = snapshot?.pendingUserButtonAssignment?.button === button;
                    return <label className="ssl12-level-input" key={button}>{physicalButtons[index]} button
                        <select aria-label={`${physicalButtons[index]} button assignment`} value={sent ?? ''}
                            disabled={!snapshot?.available || busy || controlsPending}
                            onChange={event => setUserButtonAssignment(button, Number(event.target.value))}>
                            <option value="">Choose an assignment</option>
                            {userButtonFunctions.map((name, functionId) => <option key={functionId} value={functionId}>{name}</option>)}
                        </select>
                        <small>{pending ? 'Sending…' : sent == null ? 'Not set by Timox' : `Last sent: ${userButtonFunctions[sent]}`}</small>
                    </label>;
                })}
            </div>
        </section>
        <section className="section ssl12-card" aria-labelledby="ssl12-loopback-title">
            <div className="section-heading"><div><h3 id="ssl12-loopback-title">Loopback source</h3>
                <p>Select a playback pair, output bus or headphone bus. The SSL 12 does not acknowledge this enum; Timox reports the last value sent.</p></div></div>
            <div className="ssl12-loopback-row">
                <label className="ssl12-level-input">Source to send
                    <select value={loopbackDraft ?? snapshot?.loopbackSourceLastSent ?? 0}
                        onChange={event => setLoopbackDraft(Number(event.target.value))}>
                        {['None', 'Playback 1–2', 'Playback 3–4', 'Playback 5–6', 'Playback 7–8',
                            'Monitor', 'Line 3–4', 'Headphones A', 'Headphones B'].map((label, source) =>
                            <option key={source} value={source}>{label}</option>)}
                    </select>
                </label>
                <button type="button" disabled={!snapshot?.available || busy || controlsPending}
                    onClick={() => setLoopbackSource(loopbackDraft ?? snapshot?.loopbackSourceLastSent ?? 0)}>
                    {snapshot?.pendingLoopbackSource != null ? 'Sending…' : 'Set source'}
                </button>
                <span>Last sent: {snapshot?.loopbackSourceLastSent == null ? 'none' : ['None', 'Playback 1–2', 'Playback 3–4', 'Playback 5–6', 'Playback 7–8', 'Monitor', 'Line 3–4', 'Headphones A', 'Headphones B'][snapshot.loopbackSourceLastSent]}</span>
            </div>
        </section>
        {inputSends([0, 1, 2])}
        </div>
        <div className="ssl12-tab-panel" role="tabpanel" id="ssl12-routing-panel-headphones" aria-labelledby="ssl12-routing-tab-headphones" hidden={tab !== 'headphones'}>
        <section className="section ssl12-card" aria-labelledby="ssl12-headphone-master-title">
            <div className="section-heading"><div><h3 id="ssl12-headphone-master-title">Headphone outputs</h3>
                <p>Independent master levels. These are the last values sent by Timox.</p></div></div>
            <div className="ssl12-channel-grid ssl12-output-grid">
                {[["headphoneA", "Headphones A"], ["headphoneB", "Headphones B"]].map(([bus, label]) => {
                    return <article className="ssl12-preamp-channel" key={bus}>
                        <h4>{label}</h4>
                        <div className="ssl12-preamp-grid" aria-label={`${label} modes`}>
                            {[['mono', 'Mono', 'monoLastSent'], ['cut', 'Cut', 'cutLastSent'], ['follow', 'Follow Mix 1–2', 'followMixLastSent']].map(([mode, modeLabel, stateKey]) => {
                                const modeSent = snapshot?.headphoneBusModes?.find(item => item.bus === bus)?.[stateKey];
                                const pendingMode = snapshot?.pendingHeadphoneBusMode?.bus === bus && snapshot?.pendingHeadphoneBusMode?.mode === mode;
                                return <button type="button" key={mode} className="ssl12-preamp-toggle"
                                    aria-pressed={modeSent === true} disabled={!snapshot?.available || busy || controlsPending || pendingMode}
                                    onClick={() => setHeadphoneBusMode(bus, mode, modeSent !== true)}>
                                    <span>{modeLabel}</span><strong>{pendingMode ? 'Sending…' : modeSent == null ? 'Not set' : modeSent ? 'On' : 'Off'}</strong>
                                </button>;
                            })}
                        </div>
                    </article>;
                })}
            </div>
        </section>
        </div>
        </>}
    </div>;
}
