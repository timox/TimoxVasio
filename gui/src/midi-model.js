// Pure helpers for the MIDI tab: graph model, edits of the engine MIDI
// configuration, BPM widget storage. The engine owns ports, routes and
// observations; this file only presents them.

export const BRIDGE_PREFIX = 'midi:bridge:';
export const MIDI_ROUTER_NODE = 'midi-router';
export const MIDI_DOMAIN_NODE = 'midi-synchronized-domain';
export const bridgeNodeId = id => `midi-alias:${id}`;
export const validMidiRoute = (source, destination) => source !== destination &&
    (source.startsWith(BRIDGE_PREFIX) ? destination.startsWith(BRIDGE_PREFIX)
        : destination.startsWith(BRIDGE_PREFIX) ? source === ENGINE_CLOCK_PORT : true);

export const VIRTUAL_PREFIX = 'midi:virtual:';
export const PORT_PREFIX = 'midi:port:';
export const ENGINE_CLOCK_PORT = 'midi:clock:engine';
export const LINK_BRIDGE_NODE = 'midi-link-bridge';
export const ENGINE_CLOCK_NODE = 'midi-engine-clock';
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
export const ACTIVITY_WINDOW_MS = 300;
const ENDPOINT_DISCOVERY_WINDOW_MS = 2000;
export const WIDGET_STORAGE_KEY = 'timox-vssc.midi.bpmWidgets';
export const LAYOUT_STORAGE_KEY = 'timox-vssc.midi.layout';

export const applicationNodeId = id => `midi-application:${id}`;
export const deviceNodeId = endpointId => `midi-device:${endpointId}`;
export const widgetNodeId = id => `bpm:${id}`;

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

export function activeMidiNodeIds(nodes, observations, now) {
    return nodes.filter(node => node.ports.some(({ portRef }) => {
        const observed = portObservation(portRef, observations);
        const recentTraffic = [observed.activity?.lastUnixMs, portRef.lastSentUnixMs, portRef.lastReceivedUnixMs]
            .some(at => Number.isFinite(at) && now >= at && now - at < ENDPOINT_DISCOVERY_WINDOW_MS);
        return observed.online !== false && (observed.clock?.running || recentTraffic);
    })).map(node => node.id);
}

export function formatBpm(clock) {
    if (!clock?.running) return '—';
    return typeof clock.bpm === 'number' ? clock.bpm.toFixed(1) : '…';
}

export function clockStateLabel(clock) {
    if (!clock || !clock.ticks) return 'No clock received';
    if (!clock.running) return 'Clock stopped';
    if (clock.echoSuspected) return 'Possible echo of the patchbay clock';
    return typeof clock.bpm === 'number' ? 'Clock running' : 'Measuring tempo';
}

// One node per Timox MIDI loopback and per MIDI 1.0 device endpoint.
export function buildMidiNodes(midi) {
    const nodes = [];
    const devices = new Map();
    for (const port of midi?.ports || []) {
        if (port.kind === 'engineClock') {
            nodes.push({ id: ENGINE_CLOCK_NODE, kind: 'engineClock', label: 'Engine clock', resourceId: 'engine',
                ports: [{ id: port.id, name: 'Clock out', side: 'source', portRef: port }] });
        } else if (port.kind === 'bridge') {
            nodes.push({ id: bridgeNodeId(port.id.slice(BRIDGE_PREFIX.length)), kind: 'bridge', label: port.name, offline: port.online !== true,
                ports: [
                    ...(port.destination ? [{ id: port.id, name: port.name, side: 'destination', portRef: port }] : []),
                    ...(port.source ? [{ id: port.id, name: port.name, side: 'source', portRef: port }] : []),
                    ...(!port.source && !port.destination ? [{ id: port.id, name: `${port.name} (unavailable)`, side: 'absent', portRef: port }] : [])
                ] });
        } else if (port.kind === 'virtual') {
            const id = port.id.slice(VIRTUAL_PREFIX.length);
            nodes.push({ id: applicationNodeId(id), kind: 'application', role: 'loopback', label: port.name || id, resourceId: id,
                ports: [
                    ...(port.source ? [{ id: port.id, name: `${port.name} In`, side: 'source', portRef: port }] : []),
                    ...(port.destination ? [{ id: port.id, name: `${port.name} Out`, side: 'destination', portRef: port }] : [])
                ] });
        } else if (port.kind === 'port') {
            const key = port.endpointId || port.id;
            if (!devices.has(key)) {
                const node = { id: deviceNodeId(key), kind: 'device', label: port.endpointName || port.name || key,
                    resourceId: key, ports: [] };
                devices.set(key, node);
                nodes.push(node);
            }
            const node = devices.get(key);
            if (!port.online) node.offline = true;
            const name = port.name || `Port ${port.group}`;
            if (port.source) node.ports.push({ id: port.id, name, side: 'source', portRef: port });
            if (port.destination) node.ports.push({ id: port.id, name, side: 'destination', portRef: port });
            if (!port.source && !port.destination)
                node.ports.push({ id: port.id, name: `${name} (absent)`, side: 'absent', portRef: port });
        }
    }
    for (const node of devices.values())
        if (node.ports.some(port => port.portRef.online)) node.offline = false;
    if (midi?.available && nodes.some(node => node.kind === 'engineClock'))
        nodes.push({ id: LINK_BRIDGE_NODE, kind: 'linkBridge', label: 'Ableton Link', ports: [] });
    return nodes;
}

export function midiEndpointBadge(node, roleOverride) {
    if (node.kind === 'bridge' || node.kind === 'router' || node.kind === 'linkBridge') return 'Bridge';
    if (node.kind === 'process') return 'App';
    if (node.role === 'loopback' || node.ports.some(({ portRef }) => portRef.transport === 'BLOOP')) return 'Loop';
    if (roleOverride === 'Passthru' || roleOverride === 'Device') return roleOverride;
    if (node.ports.some(({ portRef }) => /^SSL 12 MIDI$/i.test(portRef.name))) return 'Passthru';
    return 'Device';
}

const isEngineClient = client => /^timox(?:virtualasioengine|midimodule)(?:\.exe)?$/i.test((client.processName || '').split(/[\\/]/).pop());

export function midiPortUsageTags(port, midi, monitoredIds = []) {
    if (!['port', 'virtual'].includes(port.kind)) return [];
    const tags = new Map();
    const add = (id, label, title, side) => tags.set(id, { id, label, title, side });
    const configuration = midi?.configuration || {};
    const status = new Map((midi?.routes || []).map(route => [route.id, route.active]));
    if (monitoredIds.includes(port.id)) add('monitor', port.open ? 'Timox · Monitor' : 'Monitor requested',
        'Selected in the incoming MIDI monitor. This is observation, not a MIDI route.', 'source');
    for (const route of configuration.routes || []) {
        if (route.enabled === false) continue;
        const active = status.get(route.id) === true;
        if (route.source === port.id) add('source', active ? 'Timox · Route source' : 'Route source configured',
            'Source of an enabled MIDI route. Configured does not mean the route is currently active or carrying messages.', 'source');
        if (route.destination === port.id) {
            const clock = route.source === ENGINE_CLOCK_PORT;
            add(clock ? 'clock-output' : 'destination', active ? clock ? 'Timox · Clock route' : 'Timox · Route destination'
                : clock ? 'Clock route configured' : 'Route destination configured',
                clock ? 'Destination of a route from the engine MIDI clock. This describes the route, not clock activity.'
                    : 'Destination of an enabled MIDI route. Configured does not mean the route is currently active or carrying messages.', 'destination');
        }
    }
    if (configuration.bridge?.ports?.some(binding => binding.portId === port.id)) add('bridge', 'Bridge assigned',
        'This ordinary port has an internal representation in the MIDI bridge. Assignment alone does not mean the bridge is enabled or carrying messages.');
    const clock = midi?.engineClock || configuration.engineClock || {};
    if (clock.source === port.id && ['midi-clock', 'mixxx-link'].includes(clock.mode)) add('clock-input',
        clock.mode === 'mixxx-link' ? 'Timox · Link input' : 'Timox · Clock input', 'Selected external tempo and transport source for the engine.', 'source');
    if (clock.mode === 'midi-learn' && Object.values(clock.learnedSignals || configuration.engineClock?.learn || {}).some(signal => signal.port === port.id))
        add('learn', 'Timox · Learn input', 'Input used by the configured MIDI Learn transport bindings.', 'source');
    if (!tags.size && (port.open || port.clients?.some(isEngineClient))) add('open', 'Timox · Port open',
        'TimoxVasio has this endpoint open. A more precise purpose for this port is not exposed by the API; monitoring or routing is not assumed.');
    return [...tags.values()];
}

export function buildMidiAppNodes(endpoints) {
    const apps = new Map();
    for (const endpoint of endpoints) {
        for (const { portRef } of endpoint.ports) {
            for (const client of portRef.clients || []) {
                if (isEngineClient(client)) continue;
                const label = client.processName || client.sessionName || (client.processId && `PID ${client.processId}`);
                if (!label) continue;
                const id = `midi-process:${client.processId || `name:${label}`}`;
                if (!apps.has(id)) apps.set(id, { id, kind: 'process', label, ports: [], endpoints: new Map() });
                const executable = (client.processName || '').split(/[\\/]/).pop().toLowerCase();
                if (executable === 'renoise.exe' || /^traktor(?: pro(?: \d+)?)?\.exe$/.test(executable)) {
                    apps.get(id).capabilities = 'Supports MIDI input and output · Sends or follows MIDI clock';
                } else if (executable === 'mixxx.exe') {
                    apps.get(id).capabilities = 'Supports MIDI input and output · Can send MIDI clock via a controller mapping';
                } else if (executable === 'midiclock.exe' || executable === 'midi.exe') {
                    apps.get(id).capabilities = 'Windows MIDI Services · Can send MIDI beat clock';
                }
                apps.get(id).endpoints.set(endpoint.id, endpoint.label);
            }
        }
    }
    return [...apps.values()];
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
        parts.push(`channels ${channels.length === 1 ? channels[0] : `${channels[0]}–${channels[channels.length - 1]}`}`);
    }
    if (Number.isInteger(status.dominantChannel) && !status.dominantChannelTie)
        parts.push(`dominant channel ${status.dominantChannel}`);
    if (route?.reclock) parts.push('reclocking');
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

export const sourcePorts = midi => (midi?.ports || []).filter(port => port.source);

// Port that should be offered first for a BPM display: a running clock source
// that is not an echo, then any port that ever received clock.
export function suggestedClockPort(midi, observations) {
    const ports = sourcePorts(midi);
    const clockOf = port => portObservation(port, observations).clock;
    return ports.find(port => clockOf(port)?.running && !clockOf(port)?.echoSuspected)?.id
        || ports.find(port => clockOf(port)?.ticks)?.id || ports[0]?.id || '';
}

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

export const withoutRoute = (configuration, routeId) =>
    ({ ...configuration, routes: configuration.routes.filter(route => route.id !== routeId) });

export const withUpdatedRoute = (configuration, route) =>
    ({ ...configuration, routes: configuration.routes.map(item => item.id === route.id ? route : item) });

export function withApplicationPort(configuration, port) {
    const current = configuration || emptyConfiguration();
    const exists = current.virtualPorts.some(item => item.id === port.id);
    return { ...current, virtualPorts: exists
        ? current.virtualPorts.map(item => item.id === port.id ? port : item)
        : [...current.virtualPorts, port] };
}

export function loopbackInUse(configuration, port, monitored, widgets) {
    const id = port.id;
    const binding = configuration.bridge?.ports?.find(item => item.portId === id);
    const matches = value => value === id || (binding && value === BRIDGE_PREFIX + binding.id);
    if (configuration.routes.some(route => matches(route.source) || matches(route.destination)))
        return 'Disconnect the MIDI route before removing this port.';
    const clock = configuration.engineClock;
    if (matches(clock?.source) || Object.values(clock?.learn || {}).some(signal => matches(signal?.port)))
        return 'Change the clock source or MIDI Learn assignment before removing this port.';
    if (monitored.some(item => matches(item.id)) || widgets.some(item => matches(item.portId)))
        return 'Remove the monitor or BPM display using this port first.';
    if (port.clock?.running) return 'Stop the incoming MIDI clock before removing this port.';
    if (port.clients?.some(client => !isEngineClient(client)))
        return 'Close the MIDI port in the connected application first.';
    return '';
}

export function withoutApplicationPort(configuration, id) {
    const portId = VIRTUAL_PREFIX + id;
    const bridge = configuration.bridge;
    const binding = bridge?.ports?.find(item => item.portId === portId);
    if (binding && configuration.routes.some(route => route.source === BRIDGE_PREFIX + binding.id ||
        route.destination === BRIDGE_PREFIX + binding.id)) return configuration;
    return { ...configuration, virtualPorts: configuration.virtualPorts.filter(port => port.id !== id),
        ...(binding && { bridge: { ...bridge, ports: bridge.ports.filter(item => item !== binding) } }),
        routes: configuration.routes.filter(route => route.source !== portId && route.destination !== portId) };
}

// BPM widgets are presentation only: kept in browser storage, never sent to the engine.
export function loadWidgets(storage) {
    try {
        const value = JSON.parse(storage?.getItem(WIDGET_STORAGE_KEY) || '[]');
        return Array.isArray(value) ? value.filter(widget => widget && typeof widget.id === 'string') : [];
    } catch { return []; }
}

export function saveWidgets(storage, widgets) {
    try { storage?.setItem(WIDGET_STORAGE_KEY, JSON.stringify(widgets)); } catch { /* storage full or disabled */ }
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

// Default positions: devices that send on the left, applications in the
// middle, devices that only receive on the right, widgets above.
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

export function defaultPosition(node, index) {
    if (node.kind === 'router') return { x: 400, y: -400 };
    if (node.kind === 'bridge') return {
        x: node.ports.some(port => port.side === 'source') ? 400 : 800,
        y: index * 180 + 80
    };
    if (node.kind === 'linkBridge') return { x: -340, y: -170 };
    if (node.kind === 'process') return { x: -340, y: 20 + index * 110 };
    if (node.kind === 'widget') return { x: 400 + index * 360, y: -170 };
    if (node.kind === 'engineClock') return { x: 440, y: 300 };
    const column = node.kind === 'application' ? 1
        : node.ports.some(port => port.side === 'source') ? 0 : 2;
    return { x: 40 + column * 360, y: 20 + index * 150 };
}
