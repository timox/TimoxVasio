import React, { useState } from 'react';
import { LINK_CLOCK_PORT, LINK_MIXXX_PORT, TIMOX_PORT, formatBpm, ruleSummary } from './midi-model';
import { needs, overviewModel } from './midi-overview';
import './MidiOverview.css';

const link = LINK_CLOCK_PORT;
const groups = ['All', 'Clock', 'Transport', 'Notes', 'CC', 'Other', 'Link', 'Audio sync', 'Issues'];
export const nativeKey = 'timox.midi.direct-link.v1';
export function readDirectLink(storage) {
    try {
        const ids = JSON.parse(storage?.getItem(nativeKey) || '[]');
        return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
    } catch { return []; }
}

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
    // Keep conversion blocks separate from ports. They share the original
    // routes and counters and never add synthetic MIDI messages to the table.
    const session = hubs.find(h => h.id === link);
    const bridges = [
        { id: 'bridge-clock', source: link, name: 'MIDI clock', info: 'Link → MIDI', detail: '24 ticks per beat · transport' },
        { id: 'bridge-mixxx', source: LINK_MIXXX_PORT, name: 'Mixxx follow', info: 'Link → CC', detail: 'CC 20–24 · Channel 16' }
    ].filter(b => rows.some(r => r.route?.source === b.source));
    const middle = [...bridges, ...hubs.filter(h => h !== session)];
    const hubY = new Map(middle.map((hub, i) => [hub.id, 126 + i * 168]));
    const sessionY = 126;
    if (session) cards.push({ ...session, role: 'hub', x: 2, y: sessionY, height: 140 });
    for (const hub of middle) {
        cards.push({ ...hub, role: hub.source ? 'bridge' : 'hub', x: 36, y: hubY.get(hub.id), height: 140 });
    }
    let bottom = 54;
    for (const row of rows) {
        if (!targets.has(row.to)) targets.set(row.to, []);
        targets.get(row.to).push(row);
    }
    for (const [id, inputs] of targets) {
        const height = Math.max(122, inputs.length * 38 + 22);
        const y = bottom + height / 2;
        cards.push({ id, role: 'destination', x: 78, y, height });
        inputs.forEach((row, i) => {
            const end = y + (i - (inputs.length - 1) / 2) * 38;
            const via = bridges.find(b => b.source === row.route?.source)?.id;
            lines.push({ ...row, via, end, x: 68 });
        });
        bottom += height + 24;
    }
    let top = session ? 282 : 114;
    const publishing = feeds.filter(f => f.to === link);
    if (publishing.length) {
        // MIDI → Link travels up from the master port to the session.
        top = 286 + publishing.length * 36;
        publishing.forEach((f,i) => {
            const tip = 120 + (i - (publishing.length - 1) / 2) * 94;
            lines.push({ ...f, input: true, x: tip / 10, end: 196, tip, up: true,
                labelY: (top - 59 + 196) / 2, path: 'M' + tip + ' ' + (top - 59) + ' V196' });
        });
    }
    for (const feed of feeds.filter(f => f.to !== link)) {
        lines.push({ ...feed, input: true, x: 29, end: hubY.get(feed.to) });
    }
    if (session) sources.set(link, sessionY);
    const floor = middle.length ? 126 + (middle.length - 1) * 168 + 92 : 0;
    const outgoing = new Map();
    for (const edge of [...lines].sort((a,b) => Number(!!b.input) - Number(!!a.input))) {
        const id = edge.via || edge.from;
        if (id && !hubY.has(id) && !sources.has(id)) {
            const y = Math.max(top, edge.end, edge.input ? 0 : floor + 46);
            sources.set(id, y);
            cards.push({ id, role: 'sender', x: 2, y, height: 118 });
            top = y + 142;
        }
        if (edge.up) continue;
        if (!outgoing.has(id)) outgoing.set(id, []);
        outgoing.get(id).push(edge);
    }
    let lane = 0;
    for (const [id, edges] of outgoing) {
        const hub = hubY.has(id);
        for (const [i, edge] of edges.entries()) {
            const offset = (i - (edges.length - 1) / 2) * Math.min(34, 76 / edges.length);
            const y = (hubY.get(id) ?? sources.get(id) ?? edge.end) + offset;
            const x = edge.input ? 360 : 780;
            // Nested bends separate the outbound cables from a shared bridge.
            const turn = edge.input ? 240 : 609 - 4 * (lane++ % 10);
            const bypass = !hub && !edge.input && y < floor;
            const via = bypass ? floor + i * 4 : y;
            const start = hub ? 560 : 220;
            const bend = Math.sign(edge.end - via) * Math.min(7, Math.abs(edge.end - via) / 2);
            edge.path = !id ? 'M610 ' + edge.end + ' H780' :
                `M${start} ${y}` + (bypass ? ` H248 V${via}` : '') +
                ` H${turn - 7} Q${turn} ${via} ${turn} ${via + bend}` +
                ` V${edge.end - bend} Q${turn} ${edge.end} ${turn + 7} ${edge.end} H${x}`;
            edge.tip = x;
        }
    }
    const links = bridges.map((bridge, i) => {
        const y = sessionY + 36 * (i - (bridges.length - 1) / 2) + (feeds.some(f => f.from === link) ? 30 : 0);
        const end = hubY.get(bridge.id);
        return { id: bridge.id, end, path: 'M220 ' + y + ' C300 ' + y + ' 280 ' + end + ' 360 ' + end };
    });
    return { cards, lines, links, height: Math.max(bottom, top - 48, 48 + middle.length * 168, 220) };
}

function signalText(row) {
    return [row.label, row.linkDriven && 'From Link', row.sync && 'Audio sync', row.route?.reclock && 'Reclock',
        row.route?.restartTicks && 'Restart every ' + row.route.restartTicks + ' ticks'].filter(Boolean).join(' · ');
}

const peerKey = 'timox.midi.link-notes.v1';
function readPeerNotes(storage) {
    try { return storage?.getItem(peerKey) || ''; } catch { return ''; }
}

export default function MidiOverview({ storage, data, busy, onMenu, onClock, onRoutes, onNeeds, onMap }) {
    const [filter, setFilter] = useState('All');
    const [focus, setFocus] = useState(null);
    const [participants, setParticipants] = useState(false);
    const [notes, setNotes] = useState(() => readPeerNotes(storage));
    const [unsaved, setUnsaved] = useState(false);
    const model = overviewModel(data);
    const { feeds, name, seen, localLink, peerCount, hasLink } = model;
    const { cards, lines, links, height } = layout(model);
    const selected = cards.some(c => c.id === focus) ? focus : null;
    const issues = lines.filter(l => l.issue && l.issue !== 'Unknown').length;
    const applies = edge => filter === 'All' || edge.group === filter ||
        (filter === 'Issues' && edge.issue && edge.issue !== 'Unknown') ||
        (filter === 'Audio sync' && edge.sync) || (filter === 'Link' && ([edge.from, edge.to].includes(link) ||
            (edge.linkDriven)));
    const relevant = edge => !selected || [edge.from, edge.to, edge.via].includes(selected) ||
        (edge.input ? lines.some(r => (r.to === selected || r.via === selected) && r.from === edge.to)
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
            <span>Link reports the number of remote peers. To identify an app, toggle Link in it and watch the count.</span>
            <label>Possible peers · unverified
                <input type="text" value={notes} placeholder="Names from your setup" maxLength={240}
                    onChange={event => {
                        const value = event.target.value;
                        setNotes(value);
                        try {
                            storage.setItem(peerKey, value);
                            setUnsaved(false);
                        } catch { setUnsaved(true); }
                    }} />
            </label>
            <span>{unsaved ? 'Local storage unavailable. Notes are temporary.' : 'Local notes stay unchanged when peers join or leave.'}</span>
            <span>Direct Link · marked manually · {(data.directLink || []).map(name).join(', ') || 'None'}</span>
        </div>}
        <div className="mo-scroll" tabIndex={0} role="region" aria-label="Signal graph">
            <div className="mo-board" style={{ height }}>
                {[hasLink ? 'Link session & inputs' : 'MIDI inputs', 'Bridges & clock', 'MIDI destinations'].map((title,i) =>
                    <span className="mo-column" key={title} style={{ left: [2,36,78][i] + '%' }}>0{i+1} · {title}</span>)}
                <svg width="100%" height={height} viewBox={'0 0 1000 ' + height} preserveAspectRatio="none" aria-hidden="true">
                    {links.map(wire => <g key={wire.id} className={'mo-Link' +
                        (lines.some(l => l.via === wire.id && shown(l)) ? '' : ' faint')}>
                        <path d={wire.path} stroke="currentColor" strokeWidth="2" fill="none" />
                        <path transform={'translate(358 ' + wire.end + ')'} d="M-8 -5L0 0L-8 5Z" fill="currentColor" />
                    </g>)}
                    {lines.map(l => <g key={l.id} className={'mo-' + l.group + (l.issue ? ' problem' : '') + (!shown(l) ? ' faint' : '')}>
                        <path d={l.path} stroke="currentColor" strokeDasharray={l.issue ? '6 4' : undefined} strokeWidth="2" fill="none" />
                        <path transform={l.up ? 'translate(' + l.tip + ' 198) rotate(-90)' : 'translate(' + (l.tip - 2) + ' ' + l.end + ')'} d="M-8 -5L0 0L-8 5Z" fill="currentColor" />
                    </g>)}
                </svg>
                {cards.map(card => {
                    const { id, role } = card;
                    const hub = role === 'hub' || role === 'bridge', sender = role === 'sender';
                    const port = seen(id);
                    const requirement = model.requirements.get(id);
                    const check = role === 'destination' && requirement;
                    const summary = check && [check.native && 'Direct Link (manual)',
                        check.signals.length ? (check.custom ? 'Needs ' : 'Default · ') + check.signals.map(t => needs[t]).join(', ')
                            : !check.native && (check.custom ? 'No signals required' : 'Needs unspecified')].filter(Boolean).join(' · ');
                    const related = lines.filter(l => hub ? [l.from,l.to,l.via].includes(id) : sender ? l.from === id : l.to === id);
                    const problems = related.filter(l => (!hub || l.input) && l.issue && l.issue !== 'Unknown');
                    const label = card.name || endpoint(id, sender);
                    const clock = hub ? card.clock : sender && port.clock;
                    const detail = hub ? card.detail : data.stale ? 'Last known state' : port.online === false ? 'Offline'
                        : related.some(l => l.issue === 'Unknown') ? 'Unknown'
                        : problems.length ? problems[0].issue + (problems.length > 1 ? ' +' + (problems.length-1) : '')
                        : sender ? port.activity?.messages != null ? port.activity.messages + ' messages' : 'Source port' : 'Route enabled';
                    return <button type="button" key={role + id} title={[label,detail,summary].filter(Boolean).join(' · ')} aria-pressed={selected === id}
                        className={'mo-card ' + role + (problems.length ? ' alert' : '') +
                            ((filter !== 'All' || selected) && !related.some(shown) && selected !== id ? ' faint' : '')}
                        style={{ left: card.x + '%', top: card.y-card.height/2, height: card.height }} onClick={() => choose(id)}>
                        <small>{hub ? card.info : sender ? 'Sends' : 'Receives'}</small>
                        <strong>{label}</strong>
                        {clock?.running && !data.stale && <b>{formatBpm(clock)} BPM</b>}
                        <span>{detail}</span>
                        {summary && <small className="mo-check">{summary}</small>}
                    </button>;
                })}
                {lines.map(l => <button key={l.id} type="button" title={[endpoint(l.from,true),signalText(l),endpoint(l.to,false),l.issue].filter(Boolean).join(' → ')}
                    aria-label={endpoint(l.from,true) + ' → ' + l.label + ' → ' + endpoint(l.to,false) + (l.issue ? ' · ' + l.issue : '')}
                    className={'mo-label ' + (l.input ? 'feed ' : '') + 'mo-' + l.group + (l.issue ? ' problem' : '') + (!shown(l) ? ' faint' : '')}
                    style={{ left:l.x + '%', top:l.labelY ?? l.end }} disabled={busy} onClick={event => handle(event,l)}
                    onContextMenu={event => { event.preventDefault(); if (!busy) handle(event,l); }}>
                    {l.issue && '⚠ '}{l.label}</button>)}
                {!lines.length && <div className="mo-empty" style={{ left: hasLink ? '36%' : '2%' }}>No routes yet. <button type="button" onClick={onMap}>Open map</button></div>}
            </div>
        </div>
        <div className="mo-summary">
            <span aria-live="polite">{selected ? (cards.find(c => c.id === selected).name || name(selected)) + ' · ' : ''}{filtered.length} of {lines.length} paths highlighted</span>
            <span>{hasLink && 'Link shares tempo and phase. '}MIDI arrows show configured messages. Select a block to isolate its paths.</span>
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
