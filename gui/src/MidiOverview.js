import React, { useState } from 'react';
import { LINK_CLOCK_PORT, TIMOX_PORT, formatBpm, ruleSummary } from './midi-model';
import { needs, overviewModel } from './midi-overview';
import './MidiOverview.css';

const link = LINK_CLOCK_PORT;
const groups = ['All', 'Clock', 'Transport', 'Notes', 'CC', 'Other', 'Link', 'Audio sync', 'Issues'];
const key = 'timox.midi.expected.v1';
export function readExpectations(storage) {
    try {
        const entries = JSON.parse(storage?.getItem(key) || '{}');
        return Object.fromEntries(Object.entries(entries).filter(([, values]) =>
            Array.isArray(values) && values.every(value => Object.hasOwn(needs, value))));
    } catch { return {}; }
}

// Reserve a lane for each signal family before filtering. Every destination stays
// at the same position while the user inspects one source, signal or problem.
function layout({ rows, feeds, hubs }) {
    const cards = [], lines = [];
    const sources = new Map(), targets = new Map();
    const hubY = new Map(hubs.map((hub, i) => [hub.id, 126 + i * 168]));
    let bottom = 54;
    for (const row of rows) {
        if (!targets.has(row.to)) targets.set(row.to, []);
        targets.get(row.to).push(row);
    }
    for (const [id, inputs] of targets) {
        const height = Math.max(100, inputs.length * 38 + 22);
        const y = bottom + height / 2;
        cards.push({ id, role: 'destination', x: 78, y, inputs, height });
        inputs.forEach((row, i) => {
            const end = y + (i - (inputs.length - 1) / 2) * 38;
            lines.push({ ...row, end, x: 68 });
        });
        bottom += height + 24;
    }
    for (const hub of hubs) {
        cards.push({ ...hub, role: 'hub', x: 36, y: hubY.get(hub.id), height: 140 });
        const incoming = feeds.filter(f => f.to === hub.id);
        incoming.forEach((f, i) => lines.push({ ...f, x: 29, input: true,
            end: hubY.get(hub.id) + (i - (incoming.length - 1) / 2) * 38 }));
    }
    let top = 114;
    for (const edge of [...lines].sort((a,b) => Number(!!b.input) - Number(!!a.input))) {
        if (!edge.from || hubY.has(edge.from) || sources.has(edge.from)) continue;
        // Direct connections skirt the bottom of the processing blocks.
        if (!edge.input && hubs.length) top = Math.max(top, 126 + (hubs.length - 1) * 168 + 116);
        const y = Math.max(top, edge.end);
        sources.set(edge.from, y);
        cards.push({ id: edge.from, role: 'sender', x: 2, y, height: 118 });
        top = y + 142;
    }
    const outgoing = new Map();
    for (const line of lines) {
        if (!outgoing.has(line.from)) outgoing.set(line.from, []);
        outgoing.get(line.from).push(line);
    }
    for (const [id, edges] of outgoing) {
        const hub = hubY.has(id);
        edges.forEach((edge,i) => {
            // Link and Clock out share a column. Route their feed around the left
            // side so it never crosses the cards or the outgoing hardware paths.
            if (hub && edge.input) {
                edge.path = 'M360 ' + hubY.get(id) + ' H230 V' + edge.end + ' H360';
                edge.tip = 360;
                return;
            }
            const offset = (i - (edges.length - 1) / 2) * Math.min(34, 76 / edges.length);
            const y = (hubY.get(id) ?? sources.get(id) ?? edge.end) + offset;
            const x = edge.input ? 360 : 780;
            const turn = edge.input ? 232 : 571 + 16 * (i % 3);
            // A master can also send performance messages directly to hardware.
            const bypass = !hub && !edge.input && hubs.length && y < 126 + (hubs.length - 1) * 168 + 92;
            const via = bypass ? 126 + (hubs.length - 1) * 168 + 92 + i * 4 : y;
            // Coordinates use a 1000-unit horizontal scale with fixed row heights.
            const start = !id ? 610 : hub ? 560 : 220;
            edge.path = !id ? 'M610 ' + edge.end + ' H780' :
                'M' + start + ' ' + y + (bypass ? ' H248 V' + via : '') + ' H' + turn + ' C' + (turn + 14) + ' ' + via + ' ' +
                turn + ' ' + edge.end + ' ' + (turn + 19) + ' ' + edge.end + ' H' + x;
            edge.tip = x;
        });
    }
    return { cards, lines, height: Math.max(bottom, top - 48, 48 + hubs.length * 168) };
}

function signalText(row) {
    return [row.label, row.linkDriven && 'From Link', row.sync && 'Audio sync', row.route?.reclock && 'Reclock',
        row.route?.restartTicks && 'Restart every ' + row.route.restartTicks + ' ticks'].filter(Boolean).join(' · ');
}

export default function MidiOverview({ data, busy, onMenu, onClock, onRoutes, onNeeds, onMap }) {
    const [filter, setFilter] = useState('All');
    const [focus, setFocus] = useState(null);
    const [participants, setParticipants] = useState(false);
    const model = overviewModel(data);
    const { feeds, rows, name, seen, localLink, peerCount, hasLink } = model;
    const { cards, lines, height } = layout(model);
    const selected = cards.some(c => c.id === focus) ? focus : null;
    const issues = lines.filter(l => l.issue && l.issue !== 'Unknown').length;
    const applies = edge => filter === 'All' || edge.group === filter ||
        (filter === 'Issues' && edge.issue && edge.issue !== 'Unknown') ||
        (filter === 'Audio sync' && edge.sync) || (filter === 'Link' && ([edge.from, edge.to].includes(link) ||
            (edge.linkDriven)));
    const relevant = edge => !selected || [edge.from, edge.to].includes(selected) ||
        (edge.input ? rows.some(r => r.to === selected && r.from === edge.to)
            : feeds.some(f => f.from === selected && f.to === edge.from));
    const shown = edge => applies(edge) && relevant(edge);
    const endpoint = (id, source) => !id ? 'No source' : id === TIMOX_PORT ? (source ? 'From apps' : 'To apps') : name(id);
    const handle = (event, edge) => edge.input ? onClock(event) : edge.route ? onMenu(event, edge.route) : onRoutes();
    const action = edge => edge.input ? 'Clock source' : edge.route ? 'Route options' : 'Add route';
    const choose = id => { setFocus(selected === id ? null : id); setFilter('All'); };
    const filtered = lines.filter(shown);
    const toggleFilter = value => { setFilter(value); setFocus(null); };
    const peers = data.stale ? 'Last known state' : !localLink ? 'Inactive' :
        peerCount == null ? 'Peers unknown' : peerCount + (peerCount === 1 ? ' peer' : ' peers');
    return <section className="midi-overview" aria-label="Unified MIDI routing">
        <div className="mo-tools" role="group" aria-label="Filter MIDI signals">
            {groups.map(g => <button type="button" className={'mo-' + g.split(' ')[0]} key={g} aria-pressed={g === filter}
                onClick={() => toggleFilter(g)}>{g}{g === 'Issues' && ' (' + issues + ')'}</button>)}
            {hasLink && <button className="mo-peers" type="button" aria-expanded={participants}
                onClick={() => setParticipants(!participants)}>Link · {peers} {participants ? '−' : '+'}</button>}
        </div>
        {participants && hasLink && <div className="mo-panel">
            <strong>Ableton Link · {peers}</strong>
            <span>{localLink ? 'TimoxVasio · local participant' : 'No local session'}</span>
            <span>Link reports the number of remote peers, not their names.</span>
            <span>MIDI destinations · {[...new Set(rows.filter(r => r.from === link || r.linkDriven).map(r => name(r.to)))].join(', ') || 'None'}</span>
        </div>}
        <div className="mo-scroll" tabIndex={0} role="region" aria-label="Signal graph">
            <div className="mo-board" style={{ height }}>
                {['Senders', 'Synchronization', 'Destinations'].map((title,i) =>
                    <span className="mo-column" key={title} style={{ left: [2,36,78][i] + '%' }}>0{i+1} · {title}</span>)}
                <svg width="100%" height={height} viewBox={'0 0 1000 ' + height} preserveAspectRatio="none" aria-hidden="true">
                    {lines.map(l => <g key={l.id} className={'mo-' + l.group + (l.issue ? ' problem' : '') + (!shown(l) ? ' faint' : '')}>
                        <path d={l.path} stroke="currentColor" strokeDasharray={l.issue ? '6 4' : undefined} strokeWidth="2" fill="none" />
                        <path transform={'translate(' + (l.tip - 2) + ' ' + l.end + ')'} d="M-8 -5L0 0L-8 5Z" fill="currentColor" />
                    </g>)}
                </svg>
                {cards.map(card => {
                    const { id, role } = card;
                    const hub = role === 'hub', sender = role === 'sender';
                    const port = seen(id);
                    const related = lines.filter(l => hub ? [l.from,l.to].includes(id) : sender ? l.from === id : l.to === id);
                    const problems = related.filter(l => (!hub || l.input) && l.issue && l.issue !== 'Unknown');
                    const label = endpoint(id, sender);
                    const clock = hub ? card.clock : sender && port.clock;
                    const detail = hub ? card.detail : data.stale ? 'Last known state' : port.online === false ? 'Offline'
                        : related.some(l => l.issue === 'Unknown') ? 'Unknown'
                        : problems.length ? problems[0].issue + (problems.length > 1 ? ' +' + (problems.length-1) : '')
                        : sender ? port.activity?.messages != null ? port.activity.messages + ' messages' : 'Source port' : 'Route enabled';
                    return <button type="button" key={role + id} title={label + ' · ' + detail} aria-pressed={selected === id}
                        className={'mo-card ' + role + (problems.length ? ' alert' : '') +
                            ((filter !== 'All' || selected) && !related.some(shown) && selected !== id ? ' faint' : '')}
                        style={{ left: card.x + '%', top: card.y-card.height/2, height: card.height }} onClick={() => choose(id)}>
                        <small>{hub ? card.info : sender ? 'Sends' : 'Receives'}</small>
                        <strong>{label}</strong>
                        {clock?.running && !data.stale && <b>{formatBpm(clock)} BPM</b>}
                        <span>{detail}</span>
                    </button>;
                })}
                {lines.map(l => <button key={l.id} type="button" title={[endpoint(l.from,true),signalText(l),endpoint(l.to,false),l.issue].filter(Boolean).join(' → ')}
                    aria-label={endpoint(l.from,true) + ' → ' + l.label + ' → ' + endpoint(l.to,false) + (l.issue ? ' · ' + l.issue : '')}
                    className={'mo-label ' + (l.input ? 'feed ' : '') + 'mo-' + l.group + (l.issue ? ' problem' : '') + (!shown(l) ? ' faint' : '')}
                    style={{ left:l.x + '%', top:l.end }} disabled={busy} onClick={event => handle(event,l)}
                    onContextMenu={event => { event.preventDefault(); if (!busy) handle(event,l); }}>
                    {l.issue && '⚠ '}{l.label}</button>)}
                {!lines.length && <div className="mo-empty">No routes yet. <button type="button" onClick={onMap}>Open map</button></div>}
            </div>
        </div>
        <div className="mo-summary">
            <span aria-live="polite">{selected ? name(selected) + ' · ' : ''}{filtered.length} of {lines.length} paths highlighted</span>
            <span>Paths show configured signals. Select a block to isolate its paths.</span>
            {(selected || filter !== 'All') && <button type="button" onClick={() => toggleFilter('All')}>Clear focus</button>}
        </div>
        <div className="mo-summary"><strong>Destination checks</strong>
            <span>Counts cover the entire route. Delivery to hardware is unverified.</span>
            <button type="button" onClick={onNeeds}>Expected signals…</button>
        </div>
        <div className="mo-table"><table aria-label="Destination checks">
            <thead><tr>{['Destination','Sender','Signal','Route state','Forwarded','Actions'].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{filtered.map(row => <tr key={row.id}>
                <td>{endpoint(row.to,false)}</td><td>{endpoint(row.from,true)}</td>
                <td className={'mo-' + row.group}>{signalText(row)}
                    {row.route && <small>{row.route.action === 'deny' ? 'Block' : 'Allow'} · {ruleSummary(row.route)}
                        {row.route.channels && ' · Ch ' + row.route.channels.join(', ')}
                        {row.route.outputChannel && ' → Ch ' + row.route.outputChannel}
                        {!!row.route.transpose && ' · Transpose ' + row.route.transpose}</small>}</td>
                <td className={row.issue ? 'problem' : ''}>{row.issue || (row.input ? 'Selected source' : 'Allowed')}</td>
                <td>{row.input || row.missing || data.stale ? '—' : row.status?.forwarded ?? '—'}</td>
                <td><button type="button" disabled={busy} onClick={event => handle(event,row)}>{action(row)}…</button></td>
            </tr>)}</tbody>
        </table></div>
        {!filtered.length && <p className="hint">No matching paths.</p>}
    </section>;
}
