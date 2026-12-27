export const BRIDGE_PREFIX = 'midi:bridge:';
export const MIDI_ROUTER_NODE = 'midi-router';
export const validMidiRoute = (source, destination) => source !== destination &&
    (source.startsWith(BRIDGE_PREFIX) ? destination.startsWith(BRIDGE_PREFIX)
        : destination.startsWith(BRIDGE_PREFIX) ? isGeneratedClock(source) : true);

export const isMixxxClock = mode => mode === 'mixxx' || mode === 'mixxx-sync';
export const ENGINE_CLOCK_PORT = 'midi:clock:engine';
export const LINK_CLOCK_PORT = 'midi:clock:link';
export const LINK_MIXXX_PORT = 'midi:clock:link-mixxx';
export const isGeneratedClock = id => id === LINK_MIXXX_PORT || id === ENGINE_CLOCK_PORT || id === LINK_CLOCK_PORT;
export const MIDI_CHANNELS = Array.from({ length: 16 }, (_, index) => index + 1);
export const MESSAGE_CATEGORIES = [
    ['noteOff', 'Note off'], ['noteOn', 'Note on'], ['polyPressure', 'Polyphonic pressure'],
    ['ordinaryControlChange', 'Control change'], ['programChange', 'Program change'],
    ['channelPressure', 'Channel pressure'], ['pitchBend', 'Pitch bend'], ['sysex', 'System exclusive'],
    ['quarterFrame', 'MTC quarter frame'], ['songPosition', 'Song position'], ['songSelect', 'Song select'],
    ['tuneRequest', 'Tune request'], ['clock', 'Clock'], ['start', 'Start'], ['continue', 'Continue'],
    ['stop', 'Stop'], ['activeSensing', 'Active sensing'], ['systemReset', 'System reset'],
    ['rpn', 'RPN'], ['nrpn', 'NRPN'],
];
const LEGACY_MESSAGE_CATEGORIES = {
    notes: ['noteOff', 'noteOn'],
    controlChange: ['ordinaryControlChange', 'rpn', 'nrpn'],
    systemCommon: ['quarterFrame', 'songPosition', 'songSelect', 'tuneRequest'],
    systemRealtime: ['clock', 'start', 'continue', 'stop', 'activeSensing', 'systemReset'],
};

export function selectedMidiMessages(messages) {
    return new Set(messages ? messages.flatMap(id => LEGACY_MESSAGE_CATEGORIES[id] || [id])
        : MESSAGE_CATEGORIES.map(([id]) => id));
}

export const passesClock = route => selectedMidiMessages(route.messages).has('clock') !== (route.action === 'deny');

const CLOCK_MESSAGES = ['clock', 'start', 'continue', 'stop', 'songPosition'];
export const NOT_CLOCK_MESSAGES = MESSAGE_CATEGORIES.map(([id]) => id).filter(id => !CLOCK_MESSAGES.includes(id));

const passes = (route, ids) => {
    const types = selectedMidiMessages(route.messages);
    return ids.some(id => types.has(id) !== (route.action === 'deny'));
};
// Notes, controllers and everything else that is not synchronization.
export const passesPerformance = route => passes(route, NOT_CLOCK_MESSAGES);

// An unfiltered route could carry a clock. Show it as a clock path only once
// its source sent ticks, or when its filter names them.
export const isClockRoute = (route, sourceClock) => passes(route, CLOCK_MESSAGES) &&
    (isGeneratedClock(route.source) || sourceClock?.running || sourceClock?.ticks > 0 || !passesPerformance(route) || !!route.reclock || !!route.restartTicks);

export function passesTransport(route) {
    const types = selectedMidiMessages(route.messages);
    return ['start', 'continue', 'stop'].every(id => types.has(id) !== (route.action === 'deny'));
}

export function ruleSummary(route) {
    const types = selectedMidiMessages(route.messages);
    if (types.size === MESSAGE_CATEGORIES.length) return 'All messages';
    if (types.size === NOT_CLOCK_MESSAGES.length && NOT_CLOCK_MESSAGES.every(id => types.has(id))) return 'All except clock';
    return MESSAGE_CATEGORIES.filter(([id]) => types.has(id)).map(([, name]) => name).join(', ');
}

export function clockTreatment(route, reference) {
    if (!passesClock(route)) return 'Blocked';
    if (isGeneratedClock(route.source)) return 'Generated';
    const synchronized = route.destination.startsWith(BRIDGE_PREFIX);
    if (!reference?.source || reference.source === 'none')
        return synchronized ? 'Waiting for audio' : 'Direct';
    return route.reclock ? 'Correction on' : synchronized ? 'Audio sync' : 'Direct';
}

export const ACTIVITY_WINDOW_MS = 300;
export const LAYOUT_STORAGE_KEY = 'timox-vssc.midi.layout';

export const deviceNodeId = endpointId => `midi-device:${endpointId}`;
// Live counters come from the supervision.observations event when present,
// otherwise from the last GET /api/v1/midi document.
export function portObservation(port, observations) {
    const live = observations?.[port.id];
    return {
        activity: live?.activity ?? port.activity ?? null,
        clock: live?.clock ?? port.clock ?? null,
        online: live?.online ?? port.online,
        open: live?.open ?? port.open,
        error: live?.error ?? port.error ?? null
    };
}

export function observationsByPort(midiObservations) {
    const result = {};
    for (const port of midiObservations?.ports || []) result[port.portId] = port;
    return result;
}

export const isActive = (lastUnixMs, now) =>
    typeof lastUnixMs === 'number' && now - lastUnixMs >= 0 && now - lastUnixMs <= ACTIVITY_WINDOW_MS;

export function formatBpm(clock) {
    if (!clock?.running) return '—';
    return typeof clock.bpm === 'number' ? clock.bpm.toFixed(1) : '…';
}

export function clockStateLabel(clock) {
    if (!clock || !clock.ticks) return 'No clock received';
    if (!clock.running) return clock.transport === 'stop' ? 'Transport stopped' : 'No recent F8';
    if (clock.echoSuspected) return 'Possible echo of the patchbay clock';
    return typeof clock.bpm === 'number' ? 'Clock running' : 'Measuring tempo';
}

export function midiEndpointBadge(node, roleOverride) {
    if (roleOverride === 'Passthru' || roleOverride === 'Device') return roleOverride;
    if (node.ports.some(({ portRef }) => /^SSL 12 MIDI$/i.test(portRef.name))) return 'Passthru';
    return 'Device';
}

const isEngineClient = client => /^timox(?:virtualasioengine|midimodule)(?:\.exe)?$/i.test((client.processName || '').split(/[\\/]/).pop());

// Windows reports sessions per endpoint. There is no sender PID in a MIDI packet.
export function midiClockApps(port, clock, shared = false) {
    const clients = port.clients || [];
    const apps = new Map();
    for (const client of clients) {
        const name = client.processName?.split(/[\\/]/).pop();
        if (isEngineClient(client) || (/^midisrv(?:\.exe)?$/i.test(name) &&
            client.sessionName === 'MIDI 2.0 Protocol Manager')) continue;
        const label = name || client.sessionName || 'Unknown app';
        apps.set(client.processId || label, { name, label, pid: client.processId });
    }
    const sessions = [...apps.values()];
    const names = sessions.map(({ label, pid }) => pid ? `${label} (PID ${pid})` : label).join(', ') || 'No external app reported';
    const only = sessions.length === 1 ? sessions[0] : null;
    const candidate = !shared && port.id === TIMOX_PORT && clock?.running && !clock.echoSuspected &&
        clients.length === port.activeClients && only?.pid > 0 && only.name && !/^midisrv(?:\.exe)?$/i.test(only.name)
        ? only.name.replace(/\.exe$/i, '') : null;
    return { names, candidate };
}

export function midiPortUsageTags(port, midi, monitoredIds = []) {
    if (port.kind !== 'port') return [];
    const tags = new Map();
    const add = (id, label, title, side) => tags.set(id, { id, label, title, side });
    const configuration = midi?.configuration || {};
    const status = new Map((midi?.routes || []).map(route => [route.id, route.active]));
    if (monitoredIds.includes('sent:' + port.id)) add('sent-monitor', 'Monitor sent',
        'Shows messages accepted for this destination.', 'destination');
    if (monitoredIds.includes(port.id)) add('monitor', port.open ? 'Timox · Monitor' : 'Monitor requested',
        'Selected in the incoming MIDI monitor. This is observation, not a MIDI route.', 'source');
    for (const route of configuration.routes || []) {
        if (route.enabled === false) continue;
        const active = status.get(route.id) === true;
        if (route.source === port.id) add('source', active ? 'Timox · Route source' : 'Route source configured',
            'Source of an enabled MIDI route. Configured does not mean the route is currently active or carrying messages.', 'source');
        if (route.destination === port.id) {
            const clock = isGeneratedClock(route.source);
            add(clock ? 'clock-output' : 'destination', active ? clock ? 'Timox · Clock route' : 'Timox · Route destination'
                : clock ? 'Clock route configured' : 'Route destination configured',
                clock ? 'Destination of a route from a TimoxVasio MIDI clock. This describes the route, not clock activity.'
                    : 'Destination of an enabled MIDI route. Configured does not mean the route is currently active or carrying messages.', 'destination');
        }
    }
    const clock = midi?.engineClock || configuration.engineClock || {};
    if (clock.source === port.id && (isMixxxClock(clock.mode) || ['midi-clock', 'link-lead', 'mixxx-link'].includes(clock.mode))) add('clock-input',
        clock.mode === 'link-lead' ? 'Link Lead' : clock.mode !== 'midi-clock' ? 'Mixxx beats' : 'Feeds Clock in',
        isMixxxClock(clock.mode) ? 'Mixxx MIDI for light note 50 drives Clock out using ASIO.'
        : clock.mode === 'mixxx-link' ? 'Expects Mixxx MIDI for light notes 50 and 52. MIDI Clock ticks are ignored by Link.'
            : 'Selected external tempo and transport source for the engine.', 'source');
    if (clock.mode === 'midi-learn' && Object.values(clock.learnedSignals || configuration.engineClock?.learn || {}).some(signal => signal.port === port.id))
        add('learn', 'Timox · Learn input', 'Input used by the configured MIDI Learn transport bindings.', 'source');
    if (!tags.size && (port.open || port.clients?.some(isEngineClient))) add('open', 'Timox · Port open',
        'TimoxVasio has this endpoint open. A more precise purpose for this port is not exposed by the API; monitoring or routing is not assumed.');
    return [...tags.values()];
}

export function routeStatusById(midi) {
    return Object.fromEntries((midi?.routes || []).map(route => [route.id, route]));
}

export function formatRouteStatus(route, status = {}) {
    const parts = [route?.enabled === false ? 'Disabled' : status.active === false ? 'Inactive' : 'Active'];
    const forwarded = Number(status.forwarded) || 0;
    const filtered = Number(status.filtered) || 0;
    parts.push(`${forwarded.toLocaleString('en-US')} message${forwarded === 1 ? '' : 's'}`);
    if (filtered) parts.push(`${filtered.toLocaleString('en-US')} filtered`);
    if (route?.channels?.length) {
        const channels = [...route.channels].sort((a, b) => a - b);
        const contiguous = channels.at(-1) - channels[0] + 1 === channels.length;
        parts.push(`channels ${contiguous && channels.length > 1 ? `${channels[0]}–${channels.at(-1)}` : channels.join(', ')}`);
    }
    if (Number.isInteger(status.dominantChannel) && !status.dominantChannelTie)
        parts.push(`dominant channel ${status.dominantChannel}`);
    if (route?.reclock && passesClock(route)) parts.push('reclocking');
    return parts.join(' · ');
}

export function routeChannelClass(route, status = {}) {
    const channel = Number.isInteger(status.dominantChannel) && !status.dominantChannelTie
        ? status.dominantChannel
        : route?.channels?.length === 1 ? route.channels[0] : null;
    return Number.isInteger(channel) && channel >= 1 && channel <= 16 ? `midi-channel-${channel}` : '';
}

export function formatEndpointSummary(port) {
    const parts = ['Windows MIDI Services / Windows.Devices.Midi2'];
    if (port?.transport) parts.push(port.transport);
    if (port?.nativeDataFormat) parts.push(port.nativeDataFormat);
    if (port?.supportsMultiClient === true) parts.push('multi-client');
    if (Number.isInteger(port?.activeClients)) parts.push(`${port.activeClients} client${port.activeClients === 1 ? '' : 's'}`);
    if (port?.manufacturer) parts.push(port.manufacturer);
    return parts.join(' · ');
}

export const formatMidiWords = words => (words || []).map(word => Number(word).toString(16).toUpperCase().padStart(8, '0')).join(' ');

export function slugify(name, taken) {
    const base = name.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'app';
    let id = base, index = 2;
    while (taken.has(id)) id = `${base.slice(0, 20)}-${index++}`;
    return id;
}

export const validPortName = name => /^[ -~]{1,24}$/.test(name) && name.trim() === name;

export function newRouteId(configuration, now = Date.now()) {
    const taken = new Set((configuration?.routes || []).map(route => route.id));
    let id = `midi-${now.toString(36)}`, index = 2;
    while (taken.has(id)) id = `midi-${now.toString(36)}-${index++}`;
    return id;
}

// Configuration edits. Each returns a new configuration document for
// PUT /api/v1/midi/configuration.
export const emptyConfiguration = () => ({ virtualPorts: [], routes: [] });

export function withRoute(configuration, source, destination, now) {
    const current = configuration || emptyConfiguration();
    if (!validMidiRoute(source, destination)) return current;
    if (current.routes.some(route => route.source === source && route.destination === destination)) return current;
    return { ...current, routes: [...current.routes, { id: newRouteId(current, now), source, destination, enabled: true }] };
}

function usedBindings(bridge, routes) {
    const ids = new Set(routes.flatMap(route => [route.source, route.destination]));
    return bridge.ports.filter(port => ids.has(BRIDGE_PREFIX + port.id));
}

export function withoutRoute(configuration, routeId) {
    const routes = configuration.routes.filter(route => route.id !== routeId);
    const { bridge } = configuration;
    if (!bridge) return { ...configuration, routes };
    return { ...configuration, routes, bridge: { ...bridge, ports: usedBindings(bridge, routes) } };
}

export function withUpdatedRoute(configuration, route) {
    const { bridge } = configuration;
    // The Mixxx script receives CC on 16. Its return channel is owned by the engine.
    const updated = route.mixxxPeer && route.source === LINK_MIXXX_PORT
        ? { id: route.id, source: route.source, destination: actualPort(bridge, route.destination),
            enabled: route.enabled !== false, mixxxPeer: true, channels: [16], messages: ['ordinaryControlChange'] }
        : route;
    const routes = configuration.routes.map(item => item.id === route.id ? updated : item);
    if (bridge && updated.destination !== route.destination)
        return { ...configuration, routes, bridge: { ...bridge, ports: usedBindings(bridge, routes) } };
    return { ...configuration, routes };
}

export function loadLayout(storage) {
    try {
        const value = JSON.parse(storage?.getItem(LAYOUT_STORAGE_KEY) || '{}');
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
}

export function saveLayout(storage, layout) {
    try { storage?.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout)); } catch { /* storage full or disabled */ }
}

// Text for the reference clock: the clock that paces the audio graph (ASIO
// card, WASAPI playback or software clock). MIDI timing follows it, never Windows timers. It
// is not a MIDI clock master/slave role.
export function referenceClockLabel(referenceClock) {
    if (!referenceClock) return '';
    if (referenceClock.source === 'none' || !referenceClock.source) return 'Reference clock: not running (start audio)';
    const clock = referenceClock.source === 'software' ? 'software clock'
        : referenceClock.source === 'wasapi' ? 'WASAPI playback' : 'sound card';
    if (typeof referenceClock.driftPpm !== 'number') return `Reference clock: ${clock} ${referenceClock.nominalSampleRate} Hz, measuring…`;
    const sign = referenceClock.driftPpm >= 0 ? '+' : '−';
    return `Reference clock: ${clock} ${referenceClock.measuredSampleRate.toFixed(2)} Hz (${sign}${Math.abs(referenceClock.driftPpm).toFixed(1)} ppm vs Windows counter)`;
}

export const TIMOX_PORT = 'midi:port:1:timox-bridge';
export const liveMidiPort = port => port.kind === 'port' && port.online && port.transport !== 'BLOOP';

export const isTimoxPort = port => port.id === TIMOX_PORT || port.endpointId === 'timox-bridge';

export function midiMap(ports) {
    const apps = ports.filter(port => isTimoxPort(port) && liveMidiPort(port)).sort((a, b) => a.group - b.group);
    const clock = ports.find(port => port.id === ENGINE_CLOCK_PORT);
    const router = { id: MIDI_ROUTER_NODE, kind: 'router', label: 'TimoxVasio', online: apps.some(app => app.id === TIMOX_PORT), ports: [] };
    const groups = [router];
    for (const app of apps) {
        const primary = app.id === TIMOX_PORT;
        const name = primary ? 'TimoxVasio' : app.name.replace(/^TimoxVasio /, '');
        const node = primary ? router : { id: 'midi-group:' + app.id, kind: 'router', online: true, ports: [] };
        if (!primary) groups.push(node);
        node.shared = apps.length > 1;
        node.label = node.shared || !primary ? name + ' · Group ' + app.group : name;
        if (app.destination) node.ports.push({ id: app.id, name: 'To apps', side: 'destination', portRef: app });
        if (app.source) node.ports.push({ id: app.id, name: 'From apps', side: 'source', portRef: app });
    }
    if (clock) router.ports.push({ id: clock.id, name: 'Clock out', side: 'source', portRef: clock });
    const devices = new Map();
    for (const port of ports) {
        if (!liveMidiPort(port) || isTimoxPort(port) || (!port.source && !port.destination)) continue;
        const key = port.endpointId || port.id;
        if (!devices.has(key)) devices.set(key, { id: deviceNodeId(key), kind: 'device',
            label: port.endpointName || port.name || key, resourceId: key, ports: [] });
        const node = devices.get(key);
        const name = port.name || `Port ${port.group}`;
        if (port.source) node.ports.push({ id: port.id, name, side: 'source', portRef: port });
        if (port.destination) node.ports.push({ id: port.id, name, side: 'destination', portRef: port });
    }
    return [...groups, ...devices.values()];
}

export const actualPort = (bridge, id) => bridge?.ports?.find(port => BRIDGE_PREFIX + port.id === id)?.portId || id;

export function connectEndpoints(config, source, destination, ports) {
    const bridge = config.bridge;
    if (config.routes.some(route => actualPort(bridge, route.source) === source &&
        actualPort(bridge, route.destination) === destination)) return config;
    if (!bridge?.enabled) return withRoute(config, source, destination);
    const bindings = usedBindings(bridge, config.routes);
    const bind = portId => {
        if (isGeneratedClock(portId)) return portId;
        const existing = bindings.find(binding => binding.portId === portId);
        if (existing) return BRIDGE_PREFIX + existing.id;
        const id = slugify('port', new Set(bindings.map(binding => binding.id)));
        const name = ports.get(portId)?.name?.replace(/[^ -~]/g, '').slice(0, 24).trim() || id;
        bindings.push({ id, name, portId });
        return BRIDGE_PREFIX + id;
    };
    return withRoute({ ...config, bridge: { ...bridge, ports: bindings } }, bind(source), bind(destination));
}
