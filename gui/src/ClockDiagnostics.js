import React, { useEffect, useState } from 'react';
import { getMidiClient } from './engine-client';
import { physicalBlockPercent } from './audio-capabilities';
import { clockPaths, clockReader } from './clock-measurements';
import './ClockDiagnostics.css';

const seconds = ms => (ms / 1000).toFixed(1) + ' s';
const format = (n, unit) => Number.isFinite(n) ? n.toFixed(unit === 'events' ? 0 : 1) + ' ' + (unit === 'events' && n === 1 ? 'event' : unit) : '—';

const recordingMs = 120000;
const maxPoints = recordingMs / 200 + 1; // fastest shared tempo trace
const referenceKey = 'timox.clockReference.v1';

function loadReference() {
    try {
        const saved = JSON.parse(localStorage.getItem(referenceKey));
        if (typeof saved?.key === 'string' && typeof saved.name === 'string' && Number.isFinite(saved.date)
            && Array.isArray(saved.points) && saved.points.length && saved.points.length <= maxPoints
            && saved.points.every(p => Number.isFinite(p?.time) && typeof p.reference === 'string')) return saved;
    } catch { /* Local storage may be disabled. */ }
    return null;
}

function Track({ title, field, color, unit, points, reference, index, range, threshold }) {
    const values = points.concat(reference).map(p => p[field]).filter(Number.isFinite);
    const high = Math.ceil(Math.max(1, threshold || 0, range || 0, ...values));
    const low = Math.floor(Math.min(0, ...values));
    const y = v => 84 - 74 * (v - low) / (high - low);
    const duration = Math.max(1, points.at(-1).time, reference.at(-1)?.time || 0);
    const x = p => 68 + 718 * p.time / duration;
    const value = format(points[index]?.[field], unit);
    function series(data, saved) {
        const stroke = saved ? 'var(--text-secondary)' : color;
        let joined = false;
        const line = data.map(p => {
            if (!Number.isFinite(p[field])) { joined = false; return ''; }
            const command = joined && !p.gap ? 'L' : 'M';
            joined = true;
            return command + x(p) + ' ' + y(p[field]);
        }).join(' ');
        return <g>
            <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeDasharray={saved ? '6 4' : undefined} />
            {data.map((p, i) => Number.isFinite(p[field]) && <circle key={i} cx={x(p)} cy={y(p[field])}
                r={saved ? 3 : i === index ? 4 : 2} stroke={stroke} fill={saved ? 'none' : stroke}>
                <title>{saved ? 'Reference · ' : ''}{seconds(p.time)} · {format(p[field], unit)}</title></circle>)}
        </g>;
    }
    return <div className="analysis-chart clock-track">
        <div className="analysis-chart-heading"><h3>{title} · {unit}</h3><strong>{value}</strong></div>
        {values.length ? <svg viewBox="0 0 800 106" role="img" aria-label={title + ' over time, selected value ' + value}>
            <line x1="68" x2="786" y1={y(0)} y2={y(0)} className="analysis-grid" />
            <line x1="68" x2="786" y1="10" y2="10" className="analysis-grid" />
            {threshold && <line x1="68" x2="786" y1={y(threshold)} y2={y(threshold)} className="analysis-limit" />}
            <text x="0" y="13">{Math.ceil(high)}</text><text x="0" y="87">{Math.floor(low)}</text>
            <text x="68" y="103">0 s</text><text x="786" y="103" textAnchor="end">{seconds(duration)}</text>
            {reference.length > 0 && series(reference, true)}
            {series(points, false)}
            <line x1={x(points[index])} x2={x(points[index])} y1="6" y2="88" stroke="var(--text-secondary)" />
        </svg> : <p className="hint">No samples yet</p>}
    </div>;
}

export default function ClockDiagnostics({ api = getMidiClient() }) {
    const [paths, setPaths] = useState([]);
    const [key, setKey] = useState('');
    const [active, setActive] = useState(null);
    const [points, setPoints] = useState([]);
    const [selected, setSelected] = useState(null);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(loadReference);
    const [storageError, setStorageError] = useState('');
    const path = paths.find(p => p.key === key);
    useEffect(() => {
        let closed = false;
        if (!api) return undefined;
        api.observeMidi().then(midi => {
            if (closed) return;
            const choices = clockPaths(midi);
            setPaths(choices);
            setKey(choices[0]?.key || '');
        }).catch(e => { if (!closed) setError(e.message); });
        return () => { closed = true; };
    }, [api]);
    useEffect(() => {
        if (!active) return undefined;
        let read, start, audio, lastWindow;
        const unsubscribe = api.subscribeEvents(({ event, payload }) => {
            const health = payload?.bufferHealth;
            if (event !== 'audio.performance' || !health?.callbackCount || health.windowEndMs === lastWindow) return;
            lastWindow = health.windowEndMs;
            audio = health;
        });
        const fail = e => { setError(e.message); setActive(null); };
        const deadline = setTimeout(() => {
            if (!read) fail(new Error('No MIDI trace received. Check Diagnostic.'));
            else setActive(null);
        }, recordingMs);
        const stopTrace = api.watchMidi('trace', false, midi => {
            try {
                if (midi.available === false) throw new Error(midi.error || 'MIDI unavailable');
                if (!midi.clockTrace) throw new Error('Update the MIDI module to measure clock timing.');
                if (!clockPaths(midi).some(p => p.key === active.key)) throw new Error('Clock path changed. Reopen this tab to refresh routes.');
                if (!read) {
                    read = clockReader(active, midi.clockTrace);
                    start = performance.now();
                    audio = undefined;
                } else {
                    const point = read(midi);
                    point.time = performance.now() - start;
                    if (audio) {
                        point.load = physicalBlockPercent(audio);
                        point.overruns = audio.processingOverrunCount;
                        point.delayed = audio.delayedStartCount;
                        point.incidents = (point.delayed || 0) + (point.overruns || 0);
                        audio = undefined;
                    }
                    setPoints(previous => [...previous, point]);
                    if (point.time >= recordingMs) { setActive(null); return; }
                }
            } catch (e) { fail(e); }
        }, fail);
        return () => { clearTimeout(deadline); stopTrace(); unsubscribe(); };
    }, [active, api]);

    function saveReference(next) {
        try {
            if (next) localStorage.setItem(referenceKey, JSON.stringify(next));
            else localStorage.removeItem(referenceKey);
            setSaved(next);
            setStorageError('');
        } catch { setStorageError('Cannot update the local reference. Check available storage.'); }
    }

    const reference = saved?.key === key && saved.points !== points ? saved.points : [];
    const index = selected ?? points.length - 1;
    const current = points[index];
    const total = field => points.reduce((n, p) => n + (p[field] || 0), 0);
    const shared = path?.beat ? undefined : Math.max(1, ...points.concat(reference).flatMap(p => [p.input || 0, p.output || 0]));
    const track = (field, title, unit, color, range, threshold) => <Track {...{ field, title, unit, color, points, reference, index, range, threshold }} />;
    return <section className="section clock-diagnostics" id="performance-panel-clocks" role="tabpanel" aria-labelledby="performance-tab-clocks">
        <h2>Audio &amp; MIDI clocks</h2>
        <p className="hint">Measure for up to two minutes. Leaving this tab ends the session. Output shows timestamps requested for accepted sends, or submission times for immediate sends. Physical delivery requires an independent capture.</p>
        <div className="analysis-toolbar">
            <label>Clock path<select value={key} disabled={!!active} onChange={e => { setKey(e.target.value); setPoints([]); setSelected(null); }}>
                {paths.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
            </select></label>
            {active ? <button type="button" onClick={() => setActive(null)}>Stop measurement</button>
                : <button type="button" className="save-profiles" disabled={!path} onClick={() => {
                    setPoints([]); setSelected(null); setError(''); setActive(path);
                }}>Start measurement</button>}
        </div>
        {(saved || (!active && current)) && <div className="clock-readout">
            {saved && <span>Reference · {saved.name} · {new Date(saved.date).toLocaleString()} · {seconds(saved.points.at(-1).time)}</span>}
            {saved && saved.key !== key && <span>Select the same clock path to compare.</span>}
            {reference.length > 0 && <span>{current ? 'Dashed line and open circles show the reference. Solid line shows this run.' : 'Start a measurement to compare with this reference.'}</span>}
            {!active && current && saved?.points !== points && <button type="button" onClick={() =>
                saveReference({ key, name: path.name, date: Date.now(), points })}>{saved ? 'Replace local reference' : 'Save local reference'}</button>}
            {saved && <button type="button" onClick={() => saveReference(null)}>Remove reference</button>}
        </div>}
        {storageError && <p role="alert">{storageError}</p>}
        {error && <p role="alert">{error}</p>}
        {!paths.length && !error && <p>Enable a route that passes MIDI Clock in the MIDI routing table.</p>}
        {active && !current && <p role="status">Waiting for the first reading…</p>}
        {current && <>
            <div className="clock-readout">
                <strong>{current.reference.toUpperCase()} · {seconds(current.time)}</strong>
                <span>{path.input && <>{total('received')} {path.beat ? 'beats' : 'incoming F8'} · </>}{total('sent')} accepted F8 · {total('immediate')} immediate</span>
                <span>{total('late')} late submissions · {total('failed')} rejected</span>
                {(total('missed') > 0 || points.some(p => p.gap)) && <span role="status">Trace interrupted · {total('missed')} diagnostic samples missed</span>}
            </div>
            <div className="clock-cursor">Inspect all charts
                <input type="range" aria-label="Inspect all charts" min="0" max={points.length - 1} value={index} aria-valuetext={seconds(current.time)}
                    onChange={e => setSelected(Number(e.target.value))} />
                <button type="button" onClick={() => setSelected(null)}>Latest</button>
            </div>
            <p className="hint">Variation is the largest change between consecutive intervals per reading. Tempo changes also affect it. Audio windows appear when reported. Gaps mean no measurement.</p>
            <div className="analysis-chart-grid">
                {path.input && track('input', path.beat ? 'Mixxx beat variation' : 'Incoming F8 variation', 'µs', 'var(--chart-cpu)', shared)}
                {track('output', 'Output F8 variation', 'µs', 'var(--chart-physical)', shared)}
                {!path.generated && track('shift', 'Largest output shift vs input', 'µs', 'var(--chart-physical)')}
                {track('lead', 'Minimum scheduling lead', 'µs', 'var(--chart-callback)')}
                {track('dispatch', 'Longest time to output worker', 'µs', 'var(--chart-cpu)')}
                {track('send', 'Slowest MIDI send call', 'µs', 'var(--chart-callback)')}
                {track('drift', 'Audio drift vs Windows', 'ppm', 'var(--chart-physical)')}
                {track('incidents', 'Delayed starts + overruns', 'events', 'var(--chart-callback)')}
                {track('load', 'Slowest audio callback / block', '%', 'var(--chart-cpu)', 100, 100)}
            </div>
            <p className="hint">Audio windows · {total('delayed')} delayed starts · {total('overruns')} overruns. Time to worker includes routing and thread wake-up. Send duration includes rejected Windows calls. Local refusals have no send duration. Negative lead indicates a deadline already past at submission.</p>
        </>}
    </section>;
}
