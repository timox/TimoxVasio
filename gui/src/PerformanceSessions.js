import React, { useEffect, useRef, useState } from 'react';
import { LineChart } from './AnalysisTimeline';
import { physicalBlockPercent } from './audio-capabilities';
import { engineClient } from './engine-client';

const storageKey = 'timoxvasio.performance.sessions.v1';
const slots = ['A', 'B'];
const metrics = {
    load: ['Slowest callback / block', '%', 'var(--chart-physical)'],
    delayed: ['Delayed starts', '', 'var(--chart-cpu)'],
    overruns: ['Processing overruns', '', 'var(--chart-callback)'],
    read: ['Client read · worst', ' µs', 'var(--chart-callback)'],
    routing: ['Routing · worst', ' µs', 'var(--chart-callback)'],
    copy: ['Output copy · worst', ' µs', 'var(--chart-callback)']
};

function loadSessions() {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        return Object.fromEntries(slots.filter(id => Number.isFinite(saved?.[id]?.start) &&
            typeof saved[id].format === 'string' && Array.isArray(saved[id].samples) &&
            saved[id].samples.length <= 1800 && saved[id].samples.every(s => Number.isFinite(s?.time))).map(id => [id, saved[id]]));
    } catch { return {}; }
}

// The engine sends both windows whenever either changes, without sequence IDs.
function windowKeys(state) {
    return [JSON.stringify(state?.bufferHealth), JSON.stringify(state?.performanceMeasurements)];
}

function sample(payload, previous, [healthKey, stageKey]) {
    const point = {};
    if (healthKey !== previous[0] && payload.bufferHealth?.callbackCount) {
        const health = payload.bufferHealth;
        point.load = physicalBlockPercent(health);
        point.delayed = health.delayedStartCount;
        point.overruns = health.processingOverrunCount;
    }
    const stages = payload.performanceMeasurements;
    if (stageKey !== previous[1] && stages?.enabled && stages.window?.clients?.length) {
        const physical = stages.window.physical;
        const micros = value => value?.samples > 0 && Number.isFinite(value.worstNs) ? value.worstNs / 1000 : null;
        point.read = micros(physical?.clientRead);
        point.routing = micros(physical?.routing);
        point.copy = micros(physical?.outputCopy);
    }
    return point;
}

// Subscribe only while recording. A state refresh is not a new measurement window.
export function usePerformanceSessions(running, format, initialState) {
    const previous = useRef();
    const [saved, setSaved] = useState(loadSessions);
    const [active, setActive] = useState(null);
    const [notice, setNotice] = useState('');
    const id = active?.id;
    const stop = reason => {
        setActive(null);
        if (!active.samples.length) {
            setNotice('No measurement received. Existing sessions were kept.');
            return;
        }
        const next = { ...saved, [id]: active };
        setSaved(next);
        try {
            localStorage.setItem(storageKey, JSON.stringify(next));
            setNotice(reason || `Session ${id} saved on this computer.`);
        } catch { setNotice('Storage unavailable. This comparison is available only until you close the window.'); }
    };
    useEffect(() => {
        if (!id) return;
        return engineClient.subscribeEvents(({ event, payload }) => {
            if (event !== 'audio.performance' || !payload) return;
            const keys = windowKeys(payload);
            const point = sample(payload, previous.current, keys);
            previous.current = keys;
            if (!Object.values(point).some(Number.isFinite)) return;
            const now = Date.now();
            setActive(current => {
                if (current?.id !== id || current.samples.length >= 1800) return current;
                return { ...current, samples: [...current.samples, { time: now - current.start, ...point }] };
            });
        });
    }, [id]);
    useEffect(() => {
        if (active && (!running || format !== active.format || active.samples.length >= 1800))
            stop('Recording ended because the engine stopped, the audio format changed or the sample limit was reached.');
    });
    const start = slot => {
        previous.current = windowKeys(initialState);
        setNotice('');
        setActive({ id: slot, start: Date.now(), format, samples: [] });
    };
    return { saved, active, notice, start, stop, running };
}

export function PerformanceSessions({ sessions, stagesEnabled }) {
    const { saved, active, notice, start, stop, running } = sessions;
    const [metric, setMetric] = useState('load');
    const [replace, setReplace] = useState(null);
    const [title, unit, color] = metrics[metric];
    const records = slots.map(id => active?.id === id ? active : saved[id]);
    const duration = Math.max(0, ...records.map(record => record?.samples.at(-1)?.time || 0));
    const series = records.map(record => (record?.samples || []).filter(s => s[metric] !== undefined).map((s, i, samples) => ({
        time: s.time, value: s[metric], breakLine: i > 0 && s.time - samples[i - 1].time > 7500
    })));
    const ceiling = Math.ceil(Math.max(1, ...series.flatMap(points => points.map(p => Number.isFinite(p.value) ? p.value : 0))));
    return <section className="section" id="performance-panel-sessions" role="tabpanel" aria-labelledby="performance-tab-sessions">
        <h2>Compare performance sessions</h2>
        <p className="hint">Record the same workload twice. Stop to save up to 1,800 observations per session on this computer. No audio is recorded.</p>
        <div className="analysis-toolbar">
            <label>Measurement<select value={metric} onChange={event => setMetric(event.target.value)}>
                {Object.entries(metrics).map(([key, [label, suffix]]) =>
                    <option key={key} value={key}>{label}{suffix && ` (${suffix.trim()})`}</option>)}
            </select></label>
            {active ? <button className="save-profiles" onClick={() => stop()}>Stop recording {active.id}</button> :
                slots.map(id => <button key={id} disabled={!running || !!replace} onClick={() => saved[id] ? setReplace(id) : start(id)}>
                    Record {id}</button>)}
        </div>
        {replace && !active && <div className="analysis-actions">
            <span>Replace session {replace} when the new recording is saved?</span>
            <button onClick={() => setReplace(null)}>Cancel</button>
            <button disabled={!running} onClick={() => { start(replace); setReplace(null); }}>Replace {replace}</button>
        </div>}
        <p role="status">{active ? `Recording ${active.id} · ${active.samples.length} observations` : notice}</p>
        {!running && <p className="hint">Start the audio engine to record a session.</p>}
        {unit === ' µs' && !stagesEnabled && <p className="hint">Enable Measure stages in Stage measurements before recording an active application path.</p>}
        <div className="analysis-chart-grid">{slots.map((id, i) => {
            const record = records[i];
            const values = series[i].map(p => p.value).filter(Number.isFinite);
            return <div key={id}>
                <h3>Session {id}</h3>
                {record ? <>
                    <p className="hint">{new Date(record.start).toLocaleString()} · {record.format}</p>
                    <LineChart title={title} points={series[i]} unit={unit} color={color} precision={unit ? 1 : 0}
                        limit={metric === 'load' ? 100 : null} duration={duration} ceiling={ceiling}
                        emptyMessage="No observations for this measurement." />
                    {!!values.length && <p className="hint">Peak {Math.max(...values).toFixed(unit ? 1 : 0)}{unit} · {values.length} observations</p>}
                </> : <p className="hint">Choose Record {id} to begin.</p>}
            </div>;
        })}</div>
        <p className="hint">Both charts use the same scales. Time starts at Record. Gaps indicate missing updates. Incident counts are per window.</p>
    </section>;
}

export function CallbackCharts({ history }) {
    const recent = history.slice(-60);
    const points = recent.map(({ time, bufferHealth }, index) => ({
        time, value: bufferHealth?.callbackCount ? physicalBlockPercent(bufferHealth) : null,
        breakLine: index > 0 && time - recent[index - 1].time > 7500
    }));
    const max = Math.max(1, ...recent.flatMap(({ bufferHealth: h }) => [h?.delayedStartCount || 0, h?.processingOverrunCount || 0]));
    return <div className="analysis-chart-grid">
        <LineChart title="Slowest callback / block" points={points} />
        <div className="analysis-chart">
            <div className="analysis-chart-heading"><h3>Timing incidents per window</h3><strong>0–{max}</strong></div>
            <div className="incident-timeline" role="img" aria-label="Delayed starts and processing overruns by observation">
                {recent.map(({ time, bufferHealth: h }, i) => <div key={i} className="incident-bin"
                    title={new Date(time).toLocaleTimeString() + (h ? ` · Delayed starts: ${h.delayedStartCount} · Processing overruns: ${h.processingOverrunCount}` : ' · No sample')}>
                    {h && <>
                        <span className="incident-underrun" style={{ height: `${h.delayedStartCount * 100 / max}%` }} />
                        <span className="incident-overrun" style={{ height: `${h.processingOverrunCount * 100 / max}%` }} />
                    </>}
                </div>)}
            </div>
            <div className="incident-legend"><span>■ Delayed starts</span><span>■ Processing overruns</span></div>
        </div>
    </div>;
}
