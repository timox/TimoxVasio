export const usesLink = mode => ['link', 'link-lead', 'mixxx-link', 'mixxx-sync'].includes(mode);

// A Link peer count is not an inventory. Never associate observed changes
// with an entry in the user's local role list or with a MIDI port name.
export function linkSnapshot(engine, link, stale) {
    if (stale) return { state: 'Unavailable' };
    const mode = engine?.mode;
    const joined = link?.standalone || link?.enabled;
    if (!joined && !usesLink(mode)) return { state: link ? 'Inactive' : 'Unavailable' };
    const peers = joined ? link.peers : engine.linkPeers;
    // In mixxx-sync, engineClock.bpm measures the input, not a session reading.
    const tempo = joined ? link.bpm : ['link', 'mixxx-link'].includes(mode) ? engine.bpm : null;
    const source = ['link-lead', 'mixxx-link', 'mixxx-sync'].includes(mode) ? engine.source : null;
    let role = peers === 0 ? 'Listening · no other peers' : 'Follows Link';
    if (link?.standalone) role = 'Standalone · shared tempo';
    if (link?.publisher) role = 'MIDI source · ' + link.publisher;
    if (mode === 'link-lead') role = engine.locked ? 'Publishing · Link Lead' : 'Link Lead · waiting for input';
    if (mode === 'mixxx-link') role = 'Publishes Mixxx events';
    if (mode === 'mixxx-sync') role = engine.locked ? 'Publishing · Mixxx beats' : 'Mixxx · waiting for beats';
    return { state: 'Joined', role, source, peers: Number.isInteger(peers) ? peers : null,
        bpm: Number.isFinite(tempo) && tempo > 0 ? Math.round(tempo * 100) / 100 : null };
}

export const emptyHistory = { last: null, changes: [], events: [] };

export function observeLink(history, next, time) {
    const { last } = history;
    const events = [];
    let changes = history.changes;
    const add = (kind, message) => events.push({ time, kind, message });
    const joined = next.state === 'Joined';
    const transition = next.state !== last?.state;
    if (transition) add('Session', next.state);
    const roleChanged = last?.role !== next.role || last?.source !== next.source;
    if (joined && roleChanged) add('Local role', next.role + (next.source ? ' · ' + next.source : ''));
    const peerChanged = last?.peers !== next.peers;
    if (joined && peerChanged) add('Other peers', (last?.peers != null ? last.peers + ' → ' : '') + (next.peers ?? 'Unknown'));
    if (transition || roleChanged || peerChanged || next.bpm == null) changes = [];
    if (joined && next.bpm !== last?.bpm) {
        const previous = last?.bpm;
        add('Tempo', (previous != null ? previous + ' → ' : '') +
            (next.bpm == null ? 'Unavailable' : next.bpm + ' BPM') + (previous != null && next.bpm != null ? ' · Origin unknown' : ''));
        if (previous != null && next.bpm != null && !roleChanged && !peerChanged) {
            const delta = next.bpm - previous;
            if (Math.abs(delta) >= 1) {
                changes = [...changes.filter(c => time >= c.time && time - c.time <= 5000), { time, delta }].slice(-3);
                if (changes.length === 3 && changes[0].delta * changes[1].delta < 0 && changes[1].delta * delta < 0) {
                    add('Check tempo', 'Rapid reversals · possible competing sources');
                    changes = [];
                }
            }
        }
    }
    if (!events.length) return history;
    return { last: next, changes, events: [...events.reverse(), ...history.events].slice(0, 100) };
}
