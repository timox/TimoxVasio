import React, { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';
import { describeEndpoint } from './audio-capabilities';
import './SignalQuality.css';

function exportReport(report) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.download = 'TimoxVasio-signal-' + Date.now() + '.json';
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const level = db => db <= -180 ? '≤ −180' : db.toFixed(2);
const points = values => values.map((value, i) =>
    (42 + i * 730 / (values.length - 1)) + ',' + (12 - 2 * Math.max(-60, Math.min(0, value)))).join(' ');

function Results({ report }) {
    const q = report.quality;
    const metrics = report.inject ? [
        ['Delay', q.delayMs?.toFixed(3), 'ms'], ['Gain change', q.gainDb?.toFixed(2), 'dB'],
        ['THD · H2–H5', q.thdPercent?.toPrecision(3), '%'], ['Noise · RMS', q.noiseDb == null ? null : level(q.noiseDb), 'dBFS']
    ] : [
        ['Source peak', level(Math.max(...q.sourceDb)), 'dBFS'],
        ['Destination peak', level(Math.max(...q.destinationDb)), 'dBFS'],
        ['Full-scale samples', q.clipped], ['Client output misses', q.missed]
    ];
    return <>
        <div className="sq-title"><h3>Test results · 10 s</h3>
            <strong role="status" className={q.issue ? 'sq-warning' : 'sq-ok'}>{q.issue || 'Capture complete'}</strong>
            <button type="button" onClick={() => exportReport(report)}>Export report</button>
        </div>
        <div className="sq-metrics">{metrics.map(([label, value, unit]) => <div key={label}>
            {label}<strong>{value == null ? '—' : value} <small>{value != null && unit}</small></strong></div>)}</div>
        <div className="sq-title"><strong>Signal level · dBFS</strong>
            <span className="sq-label">Source</span><span className="sq-label measured">Measured</span></div>
        <svg role="img" aria-label="Source and destination peaks over ten seconds" viewBox="0 0 800 164">
            {[0, 15, 30, 45, 60].map(db => <g key={db} transform={'translate(0 ' + (12 + 2 * db) + ')'}>
                <text x="32" y="4" textAnchor="end">{-db}</text><path d="M42 0H772" stroke="var(--border-subtle)" /></g>)}
            {[0, 2, 4, 6, 8, 10].map(s => <text key={s} x={42 + s * 73} y="154" textAnchor="middle">{s} s</text>)}
            <polyline fill="none" stroke="var(--line-subtle)" strokeWidth="4" points={points(q.sourceDb)} />
            <polyline fill="none" stroke="var(--accent)" strokeWidth="1.6" points={points(q.destinationDb)} />
        </svg>
        <p className="hint">{report.inject ? 'Delay covers the indicated points only. THD and noise require a valid reference.' :
            q.missed == null ? 'Client miss counters unavailable for this source.' :
                'Misses cover all outputs of the source application. Overruns · ' + q.overruns}</p>
    </>;
}

function cancel(task) {
    clearTimeout(task.timer);
    clearTimeout(task.timeout);
    return engineClient.signalQuality({ action: 'stop', session: task.session });
}

export default function SignalQuality({ state, endpoints }) {
    const [selected, setSelected] = useState('');
    const [input, setInput] = useState('');
    const [inject, setInject] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [elapsed, setElapsed] = useState(null);
    const [error, setError] = useState('');
    const [report, setReport] = useState(null);
    const current = useRef(null);
    const running = elapsed !== null;
    const routes = (state?.routes || []).filter(r => !r.mute);
    const key = r => JSON.stringify([r.id, r.sourceEndpointId, r.destinationEndpointId, r.gainDb]);
    const route = selected ? routes.find(r => key(r) === selected) : routes[0];
    const source = route?.sourceEndpointId;
    const destination = route?.destinationEndpointId;
    const name = id => describeEndpoint(id, endpoints).name || id;
    const physical = destination?.startsWith('physical:');
    const returns = [...new Set(routes.map(r => r.sourceEndpointId)
        .filter(id => id.startsWith('physical:') && id !== source))];
    const shared = routes.filter(r => r.destinationEndpointId === destination).length > 1;
    const blocked = state?.engine?.state !== 'running' ? 'Start the audio engine.' :
        !route ? 'Select an active, unmuted route.' :
        input && !returns.includes(input) ? 'Return disconnected. Select another input.' :
        inject && (shared || route.gainDb > 0) ? 'The reference requires one source and gain at or below 0 dB.' : '';
    const scope = input ? 'Physical return · Includes cable and converters' :
        physical ? 'Driver output · Speakers excluded' : 'Internal route · Before destination processing';

    useEffect(() => () => {
        const task = current.current;
        current.current = null;
        if (task) cancel(task).catch(() => {});
    }, []);

    function clear() { setError(''); setReport(null); setConfirm(false); }
    function stop(message) {
        const task = current.current;
        if (!task) return;
        current.current = null;
        setElapsed(null);
        setError(message);
        cancel(task).catch(e => { if (!current.current) setError(e.message); });
    }
    async function start() {
        if (current.current || blocked) return;
        clear();
        const task = { session: window.crypto.randomUUID(), time: Date.now() };
        current.current = task;
        setElapsed(0);
        const info = { route, sourceName: name(source), destinationName: name(destination), input, inject,
            scope, bufferFrames: state.engine.bufferFrames, started: new Date(task.time).toISOString() };
        const request = action => engineClient.signalQuality({ action, session: task.session,
            ...(action === 'start' ? { source, destination, input, inject } : {}) });
        async function send(action) {
            try {
                const reply = await request(action);
                if (current.current !== task) return;
                if (reply.quality) {
                    clearTimeout(task.timeout);
                    current.current = null;
                    setElapsed(null);
                    setReport({ ...info, quality: reply.quality });
                } else {
                    setElapsed(Math.min(10, (Date.now() - task.time) / 1000));
                    task.timer = setTimeout(() => send('read'), 500);
                }
            } catch (e) {
                if (current.current === task) stop(e.message);
            }
        }
        task.timeout = setTimeout(() => {
            if (current.current === task) stop('No complete capture received. Check the engine and route.');
        }, 18000);
        await send('start');
    }

    return <section className="section sq" role="tabpanel" id="analysis-panel-quality" aria-labelledby="analysis-tab-quality">
        <div className="sq-config">
            <label className="field">Audio route
                <select disabled={running || confirm} value={route ? key(route) : ''} onChange={e => {
                    setSelected(e.target.value); setInput(''); clear();
                }}>
                    {!route && <option value="">Select a route</option>}
                    {routes.map(r => <option key={key(r)} value={key(r)}>{name(r.sourceEndpointId)} → {name(r.destinationEndpointId)}</option>)}
                </select>
            </label>
            <label className="field">Signal
                <select disabled={running || confirm} value={inject ? 'tone' : 'live'} onChange={e => { setInject(e.target.value === 'tone'); clear(); }}>
                    <option value="live">Current audio · Listen only</option>
                    <option value="tone">Test signal · −30 dBFS</option>
                </select>
            </label>
            {running ? <button type="button" onClick={() => stop('Test stopped')}>Stop test</button> :
                <button type="button" className="sq-run" disabled={!!blocked || confirm}
                    onClick={() => { setSelected(key(route)); if (inject) setConfirm(true); else start(); }}>Run test · 10 s</button>}
        </div>
        {physical && <label className="field">Measure at
            <select disabled={running || confirm} value={input} onChange={e => { setInput(e.target.value); clear(); }}>
                <option value="">Driver output</option>
                {returns.map(id => <option key={id} value={id}>Cable return · {name(id)}</option>)}
            </select></label>}
        <p className="hint">{blocked || (inject ? 'Timing marker, 1 kHz tone and silence. Confirmation required.' :
            'Keep your audio playing. The test only observes this route.')}</p>
        {route && <div className="sq-path"><strong>{name(source)}</strong><span>→</span>
            <strong>{name(destination)}</strong>{input && <> → {name(input)}</>}<small>{scope}</small></div>}
        {physical && !input && <p className="hint">For a cable return, select an already routed input. Never send it back to this output.</p>}
        {shared && <p className="hint">The destination includes other sources.</p>}
        {confirm && <div className="sq-warning" role="alert">
            Lower monitors and headphones. Check for feedback. The test replaces this cable’s audio for 10 seconds.
            <div className="analysis-actions"><button type="button" onClick={() => setConfirm(false)}>Cancel</button>
                <button type="button" disabled={!!blocked} onClick={start}>Send test signal</button></div></div>}
        {running && <><p role="status">{elapsed >= 10 ? 'Analysing…' : 'Measuring · ' + Math.floor(elapsed) + ' / 10 s'}</p>
            <progress max="10" value={elapsed} /></>}
        {error && <p role="alert">{error}</p>}
        {report && <Results report={report} />}
    </section>;
}
