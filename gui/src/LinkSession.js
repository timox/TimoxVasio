import React, { useEffect, useState } from 'react';
import { emptyHistory, linkSnapshot, observeLink } from './link-session';
import './LinkSession.css';

const roleKey = 'timox.link.roles.v1';
const notesKey = 'timox.midi.link-notes.v1';
const kinds = ['Application', 'Hardware', 'Computer', 'Mobile device', 'Bridge', 'Other'];
const roles = ['Shared tempo', 'Tempo source', 'Follower', 'Bridge', 'Unknown'];

function readRoster(storage) {
    try {
        const entries = JSON.parse(storage?.getItem(roleKey) || '[]');
        return Array.isArray(entries) ? entries.filter(e => typeof e?.name === 'string' &&
            kinds.includes(e.kind) && roles.includes(e.role)) : [];
    } catch { return []; }
}

export function useLinkSession(engine, link, stale, active, now) {
    const snapshot = linkSnapshot(engine, link, stale || !active);
    const [history, setHistory] = useState(emptyHistory);
    const { state, source, role, peers, bpm } = snapshot;
    useEffect(() => {
        if (!active) { setHistory(emptyHistory); return; }
        const time = now ?? Date.now();
        setHistory(previous => observeLink(previous, { state, source, role, peers, bpm }, time));
    }, [active, state, source, role, peers, bpm, now]);
    const peer = !stale && active && link?.mixxxPeer;
    const deck = !stale && active && (peer ? peer.connected && peer.deck : link?.mixxxDeck);
    return { snapshot, deck, peer, providers: !stale && active ? link?.channelProviders : undefined, events: history.events, clear: () => setHistory(h => ({ ...emptyHistory, last: h.last })) };
}

function RoleEditor({ entries, onSave }) {
    const [draft, setDraft] = useState(entries);
    const update = (index, key, value) => setDraft(list => list.map((e,i) => i === index ? { ...e, [key]: value } : e));
    return <form onSubmit={event => {
        event.preventDefault();
        onSave(draft.map(e => ({ ...e, name: e.name.trim() })));
    }}>
        <p className="hint">These roles describe your intended setup. Link allows any peer to change tempo.</p>
        {draft.map((e,i) => <fieldset className="ls-entry" key={i}>
            <legend>Participant {i+1}</legend>
            <label>Name<input required maxLength={100} value={e.name} onChange={event => update(i, 'name', event.target.value)} /></label>
            <label>Type<select value={e.kind} onChange={event => update(i, 'kind', event.target.value)}>
                {kinds.map(k => <option key={k}>{k}</option>)}</select></label>
            <label>Intended role<select value={e.role} onChange={event => update(i, 'role', event.target.value)}>
                {roles.map(r => <option key={r}>{r}</option>)}</select></label>
            <button type="button" onClick={() => setDraft(list => list.filter((_, n) => n !== i))}>Remove</button>
        </fieldset>)}
        <div className="ls-actions">
            <button type="button" onClick={() => setDraft([...draft, { name: '', kind: kinds[0], role: 'Unknown' }])}>Add participant</button>
            <button type="submit" disabled={draft.some(e => !e.name.trim())}>Save roles</button>
        </div>
    </form>;
}

const pauseReasons = {
    noFrame: 'No tempo received from Link', paused: 'Start playback in Mixxx',
    sync: 'Turn off SYNC in Mixxx', scratch: 'Scratching · follow suspended',
    noGrid: 'Check the beatgrid and pitch controls', range: 'Increase the pitch range in Mixxx',
    rateRejected: 'Mixxx did not apply the pitch setting',
    rangeRejected: 'Mixxx requires ±50% pitch range. Reconnect Mixette Link Peer.'
};

function MixxxTempo({ report, bpm }) {
    if (!report) return <p>Tempo unverified · waiting for a measurement from Mixette Link Peer.</p>;
    const { target, measured, state, phaseErrorMs } = report;
    const current = target && bpm && Math.abs(target - bpm) <= 0.01;
    const status = pauseReasons[state] || (!measured ? 'Deck BPM unavailable'
        : !current ? 'Waiting for the current Link tempo'
        : Math.abs(measured - target) <= 0.1 ? 'Following tempo' : 'Tempo mismatch');
    const phase = state === 'tracking' && current && Number.isFinite(phaseErrorMs)
        ? Math.round(phaseErrorMs * 10) / 10 : null;
    return <p>{status}<br />Received {target || '—'} BPM · Mixxx {measured || '—'} BPM
        <br /><span title="Beat grid at frame receipt. Audio output latency is not measured.">
            Deck phase · {phase === null ? 'unavailable' : phase === 0 ? '0.0 ms'
                : (phase > 0 ? '+' : '') + phase.toFixed(1) + ' ms ' + (phase > 0 ? 'late' : 'early')}
        </span></p>;
}

export default function LinkSession({ children, traktorClients, session, storage, Modal, portLabel, onOverview }) {
    const { snapshot, deck, peer, providers, events, clear } = session;
    const unavailable = snapshot.state === 'Unavailable';
    const [editing, setEditing] = useState(false);
    const [entries, setEntries] = useState(() => readRoster(storage));
    const [notes, setNotes] = useState(() => {
        try { return storage?.getItem(notesKey) || ''; } catch { return ''; }
    });
    const [unsaved, setUnsaved] = useState(false);
    const save = (key, value) => {
        try { storage.setItem(key, value); } catch { setUnsaved(true); }
    };
    return <section className="link-session" aria-label="Ableton Link session">
        <h3>Link connections</h3>
        <div className="ls-stats" data-joined={snapshot.state === 'Joined'}>
            <div><small>TimoxVasio</small><strong>{snapshot.state}{snapshot.bpm != null && ' · ' + snapshot.bpm + ' BPM'}</strong>
                <span>{snapshot.role}{snapshot.source && ' · ' + portLabel(snapshot.source)}</span></div>
            <div data-offline={!deck}><small>Mixxx via TimoxVasio</small>
                <strong>{unavailable ? 'Unknown' : deck ? 'Connected · Deck ' + deck : 'Not connected'}</strong>
                {deck ? <MixxxTempo report={peer?.report} bpm={snapshot.bpm} /> :
                    <span role={peer ? 'alert' : undefined}>{unavailable ? 'Link status unavailable' :
                        peer?.deck ? 'Script detected. No Link peer detected.' :
                        peer ? 'No signal from Mixette Link Peer on ' + peer.port : 'No active Mixxx Link Peer connection'}</span>}
                {deck > 0 && peer && <p>{peer.transport ? 'Start/Stop shared' : 'Manual playback · Enable Share Start/Stop in Mixette Link Peer to launch from Link'}</p>}
                {children}</div>
            <div data-offline={!snapshot.peers}><small>Link network</small>
                <strong>{snapshot.peers ?? '—'} other {snapshot.peers === 1 ? 'peer' : 'peers'}</strong>
                {providers && Object.entries(providers).map(([id, provider]) =>
                    <p key={id}><b>{provider.peerName || id}</b> · {provider.channels.join(', ')}</p>)}
                {providers && !Object.keys(providers).length && <p>No published Link Audio channels.</p>}
                <span>Names come from published channels. Tempo-only peers count even without a name.</span>
            </div>
        </div>
        <div className="ls-actions"><span>Any participant can change tempo. No audio is sent or received here.</span>
            {onOverview && <button type="button" onClick={onOverview}>View bridges and MIDI outputs →</button>}</div>
        <details><summary>History and manual notes</summary>
        {traktorClients?.length > 0 && <p>Traktor · Link unverified · ASIO only · {traktorClients.map(client =>
            client.processName + ' · ASIO PID ' + client.pid).join(', ')}</p>}
        <div className="ls-columns">
            <section>
                <div className="ls-actions"><h3>Session history</h3><button type="button" onClick={clear} disabled={!events.length}>Clear history</button></div>
                <p>Last 100 changes sampled while this view is open. Link does not identify who changed the tempo.</p>
                <div className="ls-log"><table aria-label="Link events">
                    <thead><tr><th>Local time</th><th>Event</th><th>Observation</th></tr></thead>
                    <tbody>{events.map((event,i) => <tr key={i} className={event.kind === 'Check tempo' ? 'ls-warning' : ''}>
                        <td><time>{new Date(event.time).toLocaleTimeString(undefined, { hour12: false, hour: '2-digit',
                            minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 })}</time></td>
                        <td>{event.kind}</td><td>{event.message}</td>
                    </tr>)}</tbody>
                </table></div>
                {!events.length && <p>Waiting for a change…</p>}
                <p>Three alternating jumps of at least 1 BPM in five seconds flag a possible conflict. No tempo is forced by this monitor.</p>
            </section>
            <section>
                <div className="ls-actions"><h3>Planned roles · manual</h3>
                    <button type="button" onClick={() => setEditing(true)}>Edit roles…</button></div>
                <p>Manual notes cannot identify remote peers or enforce a role.</p>
                {entries.length ? <table aria-label="Planned roles"><thead><tr><th>Name</th><th>Type</th><th>Role</th></tr></thead>
                    <tbody>{entries.map((e,i) => <tr key={i}><td>{e.name}</td><td>{e.kind}</td><td>{e.role}</td></tr>)}</tbody></table>
                    : <p>No roles recorded. Add the applications and devices you expect to join Link.</p>}
                <label>Possible peers · unverified
                    <input type="text" maxLength={240} value={notes} placeholder="Local notes" onChange={event => {
                        setNotes(event.target.value);
                        save(notesKey, event.target.value);
                    }} /></label>
                {unsaved && <p role="alert">Storage unavailable. Changes are temporary.</p>}
            </section>
        </div>
        </details>
        {editing && <Modal label="Edit Link roles" onClose={() => setEditing(false)}>
            <RoleEditor entries={entries} onSave={next => {
                setEntries(next);
                save(roleKey, JSON.stringify(next));
                setEditing(false);
            }} />
        </Modal>}
    </section>;
}
