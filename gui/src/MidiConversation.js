import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Handle, Position } from '@xyflow/react';
import { midiMonitorRows } from './midi-monitor-messages';
import { formatMidiWords } from './midi-model';
import { filterMidi } from './midi-filter';
import { TraceActions, traceLines } from './MidiTraceTools';

const chronological = (a, b) => a.latest - b.latest ||
    String(a.eventNs ?? 0).padStart(20, '0').localeCompare(String(b.eventNs ?? 0).padStart(20, '0'));
const direction = port => port.sent ? 'SEND' : 'IN';

export function TraceFilter({ label, query, change, count, total, error }) {
    return <>
        <div className="trace-filter">
            <input type="search" aria-label={'Display filter · ' + label} spellCheck={false}
                placeholder="all" value={query} onChange={event => change(event.target.value)} />
            <small>{count} / {total}</small>
            <details><summary>Filters</summary>
                <p>Display only. Combine terms with spaces. Data = first byte, valeur = second byte.</p>
                {['all', 'message=cc', 'message=note', 'message!=clock', 'data=74', 'code=0xF8',
                    'canal=1', 'message=cc valeur=96', 'sens=send'].map(term =>
                    <button type="button" key={term} onClick={() => change(term)}>{term}</button>)}
            </details>
        </div>
        {error && <p className="midi-dialog-error" role="alert">{error}</p>}
    </>;
}

// Feed only new ungrouped packets into the writer, independently of display filters.
export function newTraceRows(ports, before, after) {
    const rows = [];
    let missed = 0;
    for (const port of ports) {
        const old = before.get(port);
        const next = after.get(port);
        if (!next || next === old) continue;
        const reset = next.cursor < (old?.cursor ?? port.baseline);
        const added = next.received - (reset ? 0 : old?.received || 0);
        missed += next.missed - (reset ? 0 : old?.missed || 0) + Math.max(0, added - next.packets.length);
        if (added > 0) rows.push(...midiMonitorRows(next.packets.slice(-added), 0, false).reverse()
            .map(row => ({ ...row, port })));
    }
    return { rows: rows.sort(chronological), missed };
}

export function useConversation(api, monitors) {
    const [excluded, setExcluded] = useState([]);
    const [file, setFile] = useState(null);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const [missed, setMissed] = useState(0);
    const recording = useRef(null);
    const [fixed, setFixed] = useState(null);
    const ports = useMemo(() => fixed || monitors.filter(port => !excluded.includes(port.key)), [fixed, monitors, excluded]);
    const feed = useCallback((before, after) => {
        const session = recording.current;
        if (!session) return;
        const { rows, missed: gaps } = newTraceRows(session.ports, before, after);
        if (gaps) setMissed(n => n + gaps);
        if (!rows.length) return;
        const lines = traceLines(null, rows, true).slice(1);
        api.recordMidi('append', session.id, lines).then(status => {
            if (recording.current !== session) return;
            if (!status.running) { recording.current = null; setFixed(null); }
            setFile(status);
        }).catch(reason => {
            if (recording.current !== session) return;
            recording.current = null;
            setFile(null);
            setFixed(null);
            setError(reason.message);
        });
    }, [api]);
    const run = async action => {
        setPending(true);
        setError('');
        recording.current = null;
        if (action === 'start') setFixed(ports);
        try {
            const status = await api.recordMidi(action, file?.id, action === 'start' ? traceLines(null, [], true) : undefined);
            if (!status || action === 'finish' || status.full) setFixed(null);
            if (action === 'finish') { setFile(null); setMissed(0); }
            else if (status) {
                if (action === 'start') setMissed(0);
                setFile(status);
                if (status.running) recording.current = { id: status.id, ports };
            }
        } catch (reason) { setError(reason.message); setFile(null); setFixed(null); }
        finally { setPending(false); }
    };
    return { ports, file, pending, error, missed, feed, run, locked: pending || (!!file && !file.full),
        toggle: key => setExcluded(old => old.includes(key) ? old.filter(k => k !== key) : [...old, key]) };
}

function Recorder({ trace }) {
    const { file, pending, error, ports, missed, run } = trace;
    return <div className="trace-recorder nodrag nopan">
        <strong>{file?.name || 'CSV · New file'}</strong>
        <progress value={file?.bytes || 0} max={5000000} />
        <small>{file?.full ? 'Limit reached' : file?.running ? 'Recording' : file ? 'Paused' : 'Ready'}
            {' · '}{((file?.bytes || 0) / 1000000).toFixed(3)} / 5 MB</small>
        <div className="patchbay-toolbar-actions">
            {!file?.full && <button type="button" disabled={pending || !ports.length}
                onClick={() => run(!file ? 'start' : file.running ? 'pause' : 'resume')}>
                {!file ? 'Record CSV…' : file.running ? 'Pause' : 'Resume'}</button>}
            {file && <button type="button" disabled={pending} onClick={() => run('finish')}>{file.full ? 'New trace' : 'Stop'}</button>}
        </div>
        {missed > 0 && <small role="alert">{missed} missing from monitored streams</small>}
        {error && <small role="alert">{error}</small>}
    </div>;
}

export function Conversation({ trace, monitors, captures, visible }) {
    const [query, change] = useState('all');
    const all = useMemo(() => visible ? trace.ports.flatMap(port =>
        midiMonitorRows(captures.get(port)?.packets || [], 0, false).reverse().map(row => ({ ...row, port })))
        .sort(chronological) : [], [captures, trace.ports, visible]);
    const { rows, error } = filterMidi(all, query);
    const [expanded, setExpanded] = useState(false);
    if (!visible) return null;
    const displayed = expanded ? rows : rows.slice(-128);
    return <>
        <Recorder trace={trace} />
        <p className="hint">Recording stops at 5 MB. Stop to change streams. Filters only affect the display and copy.</p>
        <div className="patchbay-toolbar-actions">{monitors.map(port =>
            <label key={port.key} className="checkbox"><input type="checkbox" checked={trace.ports.includes(port)}
                disabled={trace.locked} onChange={() => trace.toggle(port.key)} />{port.name} · {direction(port)}</label>)}</div>
        <TraceFilter label="Conversation" {...{ query, change, error }} count={rows.length} total={all.length} />
        <TraceActions conversation={all} rows={displayed} />
        {rows.length > 128 && <button type="button" onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Latest 128' : 'All retained rows'}</button>}
        <p className="hint">Retained messages · Oldest first · CSV export includes hidden packets.</p>
        <div className="midi-monitor"><table className="midi-monitor-table" aria-label="MIDI conversation">
            <thead><tr>{['Time', 'Stream', 'Message', 'Ch.', 'Data', 'Raw UMP'].map(t => <th key={t}>{t}</th>)}</tr></thead>
            <tbody>{displayed.map(row => <tr key={row.port.key + '/' + row.sequence}>
                <td>{new Date(row.latest).toLocaleTimeString(undefined, { hour12: false, hour: '2-digit',
                    minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 })}</td>
                <td>{direction(row.port)} · {row.port.name}</td><th scope="row">{row.type}</th>
                <td>{row.channel ?? '—'}</td><td>{row.detail}</td><td>{formatMidiWords(row.words)}</td>
            </tr>)}</tbody>
        </table></div>
    </>;
}

export const TRACE_NODE = 'midi-conversation';
export function addTraceBlock(nodes, edges, owners, layout, trace, open) {
    const sources = nodes.filter(node => trace.ports.some(port => owners.get(port.id)?.id === node.id));
    const x = sources.length ? sources.reduce((sum, node) => sum + node.position.x, 0) / sources.length : 400;
    const position = layout[TRACE_NODE] || { x, y: Math.max(0, ...nodes.map(node => node.position.y)) + 300 };
    nodes.push({ id: TRACE_NODE, type: 'midi', position, ariaLabel: 'MIDI trace', data: { render: () =>
        <div className="trace-node">
            {['send', 'in'].map((side, index) => <Handle key={side} type="target" position={Position.Top}
                style={{ left: index ? '68%' : '32%', background: 'var(--warning)', pointerEvents: 'none' }}
                isConnectable={false} id={'trace-' + side} />)}
            <div className="midi-monitor-heading"><strong>Trace · {trace.ports.length} streams</strong>
                <button className="nodrag nopan" type="button" onClick={open}>Open →</button></div>
            <Recorder trace={trace} />
        </div> } });
    for (const port of trace.ports) {
        const owner = owners.get(port.id);
        if (!owner) continue;
        edges.push({ id: 'trace/' + port.key, source: owner.id, target: TRACE_NODE,
            sourceHandle: (port.sent ? 'tap:destination:' : 'tap:source:') + port.id,
            targetHandle: port.sent ? 'trace-send' : 'trace-in',
            type: 'smoothstep', selectable: false, focusable: false, ariaLabel: direction(port) + ' · ' + port.name,
            style: { stroke: 'var(--warning)', strokeDasharray: '6 5' } });
    }
}
