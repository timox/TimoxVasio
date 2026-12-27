import { usesLink } from './link-session';
import { actualPort, BRIDGE_PREFIX, ENGINE_CLOCK_PORT, LINK_CLOCK_PORT, LINK_MIXXX_PORT,
    MESSAGE_CATEGORIES, MIDI_CHANNELS, portObservation, selectedMidiMessages, TIMOX_PORT } from './midi-model';

export const needs = { clock: 'Clock', start: 'Start', stop: 'Stop', continue: 'Continue',
    noteOn: 'Note on', noteOff: 'Note off', ordinaryControlChange: 'CC' };
const families = {
    Clock: ['clock'], Transport: ['start', 'continue', 'stop', 'songPosition'],
    Notes: ['noteOn', 'noteOff'], CC: ['ordinaryControlChange', 'rpn', 'nrpn']
};
const labels = { ...Object.fromEntries(MESSAGE_CATEGORIES), ...needs };
const family = id => Object.keys(families).find(key => families[key].includes(id)) || 'Other';
export const hardware = ['clock', 'start', 'stop'];
const linkSources = [LINK_CLOCK_PORT, LINK_MIXXX_PORT];
const engine = ENGINE_CLOCK_PORT;
const link = LINK_CLOCK_PORT;

const channelVoice = new Set([...families.Notes, ...families.CC, 'polyPressure', 'programChange',
    'channelPressure', 'pitchBend']);

// MidiRoutingGraph::Process applies the message mask on selected channels.
// A deny rule passes every category on the remaining channels.
function passingChannels(route, mask, key) {
    const selected = route.channels || MIDI_CHANNELS;
    if (route.action !== 'deny') return mask.has(key) ? selected : [];
    return mask.has(key) ? MIDI_CHANNELS.filter(ch => !selected.includes(ch)) : MIDI_CHANNELS;
}

function routeTypes(route, mode) {
    const mask = selectedMidiMessages(route.messages);
    // System events have no channel, so their mask always applies.
    const allowed = key => channelVoice.has(key) ? passingChannels(route, mask, key).length > 0
        : mask.has(key) !== (route.action === 'deny');
    if (route.source === LINK_MIXXX_PORT)
        return passingChannels(route, mask, 'ordinaryControlChange').includes(16) ? ['ordinaryControlChange'] : [];
    if (route.source === link || (route.source === engine && ['link','mixxx','mixxx-sync'].includes(mode)))
        return hardware.filter(allowed);
    if (route.source === engine) return [...hardware, 'continue', 'songPosition'].filter(allowed);
    return MESSAGE_CATEGORIES.map(([key]) => key).filter(allowed);
}

function signalLabel(group, types, route) {
    if (route?.mixxxPeer) return 'CC 20–25 → · ← 26–30';
    if (route?.source === LINK_MIXXX_PORT) return 'CC 20–24 · BPM + phase';
    if (group === 'Clock') return 'Clock · F8';
    if (group === 'Notes' || group === 'CC') {
        const name = group === 'Notes' && types.length === 2 ? 'Notes'
            : types.length === 1 ? labels[types[0]] : 'CC / RPN';
        const mask = selectedMidiMessages(route.messages);
        const channels = passingChannels(route, mask, types[0]);
        const mixed = types.some(key => passingChannels(route, mask, key).length !== channels.length);
        const ch = mixed ? 'varies' : channels.length === 1 ? channels[0] : channels.length === 16 ? 'all'
            : route.action === 'deny' && route.channels?.length === 1 ? 'except ' + route.channels[0] : 'multi';
        return name + (ch === 'all' && !route.outputChannel ? '' : ' · ' + ch) +
            (route.outputChannel ? ' → ' + route.outputChannel : '');
    }
    if (group === 'Other' && types.length > 1) return 'Other (' + types.length + ')';
    return types.map(t => labels[t]).join(' / ');
}

// Keep filter permissions, route readiness and traffic evidence separate.
// Counters are per route, never evidence of a particular type or of physical receipt.
export function overviewModel({ configuration, portById, portLabel, statusById, observations, engineClock,
    linkOut, session, masterPortId, referenceClock, stale, directLink = [], expected = {} }) {
    const mode = engineClock?.mode;
    const lead = mode === 'link-lead';
    const linked = usesLink(mode);
    const peerCount = session.peers;
    const localLink = session.state === 'Joined';
    const name = id => {
        if (id === link) return 'Ableton Link';
        if (id === engine) return 'Clock out';
        if (id === TIMOX_PORT) return 'TimoxVasio';
        return portById.has(id) ? portLabel(id) : id;
    };
    const seen = id => portById.has(id) ? portObservation(portById.get(id), observations) : {};
    const rows = [];
    const requirements = new Map();
    const destinations = new Map();
    const routes = configuration.routes.map(route => {
        const from = actualPort(configuration.bridge, route.source);
        const to = actualPort(configuration.bridge, route.destination);
        const status = statusById[route.id];
        const sync = route.destination.startsWith(BRIDGE_PREFIX);
        const isLink = linkSources.includes(from);
        const sender = isLink ? link : from;
        const clock = isLink ? linkOut : from === engine ? engineClock : seen(from).clock;
        const types = routeTypes(route, mode);
        if (!destinations.has(to)) destinations.set(to, []);
        const issue = route.enabled === false ? 'Disabled'
            : stale || !status ? 'Unknown'
            : seen(to).online === false || seen(from).online === false ? 'Offline'
            : sync && !configuration.bridge?.enabled ? 'Audio sync off'
            : sync && referenceClock?.source === 'none' ? 'No audio reference'
            : !status.active ? 'Inactive'
            : from === engine && engineClock?.waitingForReferenceClock ? 'Waiting for audio'
            : from === engine && mode === 'mixxx-link' ? 'Generator off'
            : route.mixxxPeer && !linkOut?.mixxxDeck ? 'Waiting for Mixette Link Peer'
            : isLink && !clock?.running ? 'Waiting for Link'
            : from === engine && !clock?.running ? 'Generator idle' : '';
        const item = { route, from: sender, to, status, sync, types, issue, clock, linkDriven: from === engine && mode === 'link' };
        destinations.get(to).push(item);
        return item;
    });
    for (const id of Object.keys(expected)) if (expected[id]?.length && !destinations.has(id)) destinations.set(id, []);
    const rank = item => item.from === link ? 0 : item.from === engine ? 1 : 2;
    const add = (item, group, types, issue, label, missing = false) => rows.push({
        ...item, group, types, issue, label, missing, id: JSON.stringify([item.route?.id, item.to, group, missing])
    });
    const ordered = [...destinations].sort((a,b) => Math.min(...a[1].map(rank)) - Math.min(...b[1].map(rank)));
    for (const [to, inputs] of ordered) {
        const native = directLink.includes(to);
        const checks = Object.hasOwn(expected, to) ? expected[to] :
            !native && inputs.some(item => item.route.source === link) ? hardware : [];
        requirements.set(to, { native, signals: checks,
            custom: Object.hasOwn(expected, to) });
        const clocks = inputs.filter(item => !item.issue && item.types.includes('clock') &&
            (item.from === engine || item.from === link || item.clock?.running));
        for (const input of inputs.sort((a,b) => rank(a) - rank(b))) {
            const { route, types, clock } = input;
            const groups = [...new Set(types.map(family))];
            if (!groups.length) add(input, route.source === LINK_MIXXX_PORT ? 'CC' : 'Other', [], input.issue || 'Signal blocked', 'Blocked');
            for (const group of groups) {
                const keys = types.filter(t => family(t) === group);
                const issue = input.issue || (group === 'Clock' && native && clocks.includes(input) ? 'Check Link + MIDI clock'
                    : group === 'Clock' && clocks.length > 1 && clocks.includes(input) ? 'Multiple clocks'
                    : group === 'Clock' && clock?.running === false && (checks.includes('clock') || types.length === 1) ? 'No recent F8'
                    : route.source === LINK_MIXXX_PORT && route.outputChannel && route.outputChannel !== 16 ? 'Needs channel 16' : '');
                add(input, group, keys, issue, signalLabel(group, keys, route));
            }
        }
        // Check all cables to a destination, including split transport and clock routes.
        const missing = checks.filter(t => needs[t] && !inputs.some(i => i.types.includes(t)));
        for (const group of new Set(missing.map(family))) {
            const keys = missing.filter(t => family(t) === group);
            const candidates = inputs.filter(i => {
                const capabilities = routeTypes({ source: i.route.source }, mode);
                return keys.every(t => capabilities.includes(t));
            });
            const choice = candidates.find(i => i.from === link && keys.every(t => hardware.includes(t))) ||
                (candidates.length === 1 ? candidates[0] : null);
            add(choice || { from: null, to }, group, keys, choice ? 'Filtered out' : 'No route',
                keys.map(t => labels[t]).join(' / '), true);
        }
    }
    const hubs = [];
    const feeds = [];
    const hasEngine = routes.some(r => r.from === engine);
    const hasLink = !!linkOut || linked || routes.some(r => r.from === link);
    if (hasLink) hubs.push({ id: link, name: name(link), sessionBpm: session.bpm,
        info: stale ? 'Last known state' : localLink ? 'TimoxVasio · local' : 'Session inactive',
        detail: stale || peerCount == null ? 'Network peers unknown' : peerCount + ' network peer' + (peerCount === 1 ? '' : 's') });
    if (hasEngine) hubs.push({ id: engine, name: name(engine), clock: engineClock, info: mode === 'link' ? 'From Ableton Link' : mode || 'Unknown',
        detail: engineClock?.waitingForReferenceClock ? 'Waiting for audio' : engineClock?.running ? 'Running' : 'Idle' });
    if (hasEngine && mode === 'link') {
        feeds.push({ id: 'link-engine', from: link, to: engine, group: 'Clock', label: 'Tempo + phase',
            issue: stale ? 'Unknown' : peerCount === 0 ? 'Waiting for Link' : '' });
    }
    if (masterPortId && mode !== 'link' && (linked || hasEngine)) {
        const from = actualPort(configuration.bridge, masterPortId);
        const to = lead || mode === 'mixxx-link' || mode === 'mixxx-sync' ? link : engine;
        const f8 = lead || mode === 'midi-clock';
        const info = stale ? 'Unknown' : seen(from).online === false ? 'Offline' :
            lead && !engineClock.locked ? 'Waiting for Start + F8' : f8 && !seen(from).clock?.running ? 'No recent F8' : '';
        const feed = { id: 'input', from, to, group: f8 ? 'Clock' : 'Notes', label: f8 ? 'Clock · F8' :
            mode === 'midi-learn' ? 'MIDI Learn' : mode === 'mixxx-link' ? 'Beat + BPM' : 'Beat', issue: info };
        feeds.push(feed);
        if (lead) feeds.push({ ...feed, id: 'transport', group: 'Transport', label: 'Start / Stop', issue: stale ? 'Unknown' : '' });
        if (hasEngine && to === link && mode !== 'mixxx-link') feeds.push({ ...feed, id: 'generator', to: engine });
    }
    return { rows, feeds, hubs, requirements, name, seen, localLink, peerCount, hasLink };
}
