import { midiClockApps, TIMOX_PORT, clockStateLabel, formatBpm, isActive, referenceClockLabel, slugify, validPortName, withRoute,
    formatRouteStatus, formatEndpointSummary, routeChannelClass, formatMidiWords, midiMap, midiPortUsageTags } from './midi-model';

const midi = {
    available: true,
    configuration: {
        virtualPorts: [{ id: 'bitwig', name: 'Bitwig', input: true, output: false }],
        routes: [{ id: 'r1', source: 'midi:virtual:bitwig', destination: 'midi:port:2:usb' }]
    },
    ports: [
        { id: 'midi:virtual:bitwig', name: 'Bitwig', kind: 'virtual', source: true, destination: false, online: true, open: true },
        { id: 'midi:port:1:usb', name: 'UM-ONE In', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 1,
            source: true, destination: false, online: true, open: true,
            clock: { ticks: 10, running: true, bpm: 98.5, echoSuspected: false } },
        { id: 'midi:port:2:usb', name: 'UM-ONE Out', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 2,
            source: false, destination: true, online: true, open: true },
        { id: 'midi:port:1:gone', name: '', kind: 'port', endpointId: 'gone', group: 1, source: false, destination: false, online: false }
    ],
    routes: [{ id: 'r1', active: true, forwarded: 3, filtered: 0 }]
};

test('formats route health and processing details for the graph', () => {
    expect(formatRouteStatus({ enabled: true, channels: [1, 2], messages: ['clock'], reclock: true },
        { active: true, forwarded: 1245, filtered: 12 })).toBe('Active · 1,245 messages · 12 filtered · channels 1–2 · reclocking');
    expect(formatRouteStatus({ enabled: false }, { active: false, forwarded: 0, filtered: 0 })).toBe('Disabled · 0 messages');
    expect(formatRouteStatus({ channels: [1, 2] }, { active: true, forwarded: 12, dominantChannel: 2 }))
        .toContain('dominant channel 2');
    expect(routeChannelClass({ channels: [4] }, { forwarded: 0 })).toBe('midi-channel-4');
    expect(routeChannelClass({ channels: [1, 2] }, { dominantChannel: 2 })).toBe('midi-channel-2');
    expect(routeChannelClass({ channels: [1, 2] }, { dominantChannel: 2, dominantChannelTie: true })).toBe('');
});

test('formats Windows MIDI Services endpoint capabilities without guessing missing values', () => {
    expect(formatEndpointSummary({ framework: 'windows-midi-services', transport: 'KS',
        manufacturer: 'ALLEN&HEATH LTD.', nativeDataFormat: 'MIDI 1.0 Byte Format',
        supportsMultiClient: true, activeClients: 5,
        clients: [{ processName: 'mixxx.exe', sessionName: 'Client WinMM' }] })).toBe(
        'Windows MIDI Services / Windows.Devices.Midi2 · KS · MIDI 1.0 Byte Format · multi-client · 5 clients · ALLEN&HEATH LTD.');
    expect(formatEndpointSummary({ framework: 'windows-midi-services', transport: null,
        supportsMultiClient: null, activeClients: null })).toBe('Windows MIDI Services / Windows.Devices.Midi2');
});

test('formats monitored MIDI UMP words as stable uppercase hexadecimal', () => {
    expect(formatMidiWords([0x20903C64, 0x10F8])).toBe('20903C64 000010F8');
});

test('only real online endpoints are grouped into blocks', () => {
    const nodes = midiMap(midi.ports);
    expect(nodes.map(node => node.id)).toEqual(['midi-router', 'midi-device:usb']);
    expect(nodes[1].ports.map(port => port.side)).toEqual(['source', 'destination']);
});

test('names and ids follow the engine limits', () => {
    expect(slugify('Ableton Live 12 Suite!', new Set())).toBe('ableton-live-12-suit');
    expect(slugify('Bitwig', new Set(['bitwig']))).toBe('bitwig-2');
    expect(slugify('Éditeur', new Set())).toBe('editeur');
    expect(validPortName('Bitwig')).toBe(true);
    expect(validPortName('Éditeur')).toBe(false);
    expect(validPortName(' Bitwig')).toBe(false);
    expect(validPortName('x'.repeat(25))).toBe(false);
});

test('clock display separates running, measuring, echo and stopped states', () => {
    expect(formatBpm({ running: true, bpm: 120 })).toBe('120.0');
    expect(formatBpm({ running: true, bpm: null })).toBe('…');
    expect(formatBpm({ running: false, bpm: 120 })).toBe('—');
    expect(clockStateLabel(null)).toBe('No clock received');
    expect(clockStateLabel({ ticks: 4, running: false })).toBe('Clock stopped');
    expect(clockStateLabel({ ticks: 4, running: true, echoSuspected: true })).toBe('Possible echo of the patchbay clock');
    expect(clockStateLabel({ ticks: 4, running: true, bpm: null })).toBe('Measuring tempo');
    expect(isActive(1000, 1200)).toBe(true);
    expect(isActive(1000, 1400)).toBe(false);
    expect(isActive(null, 1000)).toBe(false);
});

test('the reference clock label names the sound card or software clock frequency and drift', () => {
    expect(referenceClockLabel({ source: 'wasapi', nominalSampleRate: 48000, driftPpm: null }))
        .toBe('Reference clock: WASAPI playback 48000 Hz, measuring…');
    expect(referenceClockLabel({ source: 'none' })).toBe('Reference clock: not running (start audio)');
    expect(referenceClockLabel({ source: 'asio', nominalSampleRate: 48000, driftPpm: null })).toBe('Reference clock: sound card 48000 Hz, measuring…');
    expect(referenceClockLabel({ source: 'asio', measuredSampleRate: 47999.04, driftPpm: -20 }))
        .toBe('Reference clock: sound card 47999.04 Hz (−20.0 ppm vs Windows counter)');
    expect(referenceClockLabel({ source: 'software', measuredSampleRate: 48000, driftPpm: 0 }))
        .toBe('Reference clock: software clock 48000.00 Hz (+0.0 ppm vs Windows counter)');
    const nodes = midiMap([{ id: 'midi:clock:engine', kind: 'engineClock', source: true }]);
    expect(nodes[0].id).toBe('midi-router');
    expect(nodes[0].ports[0].side).toBe('source');
});


test('configuration edits preserve the optional router and refuse cross-domain routes', () => {
    const bridge = { enabled: true, ports: [{ id: 'one', name: 'One', portId: 'midi:port:1:usb' }] };
    const configuration = { virtualPorts: [], routes: [], bridge };
    expect(withRoute(configuration, 'midi:port:1:usb', 'midi:bridge:one')).toBe(configuration);
    expect(withRoute(configuration, 'midi:bridge:one', 'midi:port:1:usb')).toBe(configuration);
    expect(withRoute(configuration, 'midi:clock:engine', 'midi:bridge:one').bridge).toBe(bridge);
    expect(withRoute(configuration, 'midi:bridge:one', 'midi:bridge:two').routes).toHaveLength(1);
});

test('engine endpoint clients are usage tags rather than process nodes', () => {
    const port = { ...midi.ports[1], clients: [
        { processName: 'C:\\Program Files\\TimoxVasio\\TimoxVirtualAsioEngine.EXE', processId: 10 },
        { processName: 'TimoxMidiModule.exe', processId: 11 },
        { processName: 'Renoise.exe', processId: 20 }
    ] };
    expect(midiMap([port]).map(node => node.id)).toEqual(['midi-router', 'midi-device:usb']);
});

test('usage tags distinguish clock routing, monitoring without assignments', () => {
    const port = midi.ports[2];
    const state = { configuration: { routes: [{ id: 'clock', source: 'midi:clock:engine', destination: port.id }],
        bridge: { enabled: false, ports: [{ id: 'synth', name: 'Synth', portId: port.id }] } },
        routes: [{ id: 'clock', active: true }] };
    expect(midiPortUsageTags(port, state, [port.id]).map(tag => tag.label)).toEqual([
        'Timox · Monitor', 'Timox · Clock route'
    ]);
    expect(midiPortUsageTags(port, { configuration: { routes: [] } }, []).map(tag => tag.label)).toEqual(['Timox · Port open']);
    expect(midiPortUsageTags({ ...port, open: false, clients: [] }, { configuration: { routes: [] } }, [])).toEqual([]);
    expect(midiPortUsageTags({ ...port, kind: 'bridge' }, state, [port.id])).toEqual([]);
});

test('disabled routes do not explain an open port and inactive routes are not presented active', () => {
    const port = midi.ports[1];
    const configuration = { routes: [{ id: 'r', source: port.id, destination: 'midi:port:1:other', enabled: false }] };
    expect(midiPortUsageTags(port, { configuration, routes: [{ id: 'r', active: false }] }, []).map(tag => tag.label)).toEqual(['Timox · Port open']);
    configuration.routes[0].enabled = true;
    expect(midiPortUsageTags(port, { configuration, routes: [{ id: 'r', active: false }] }, []).map(tag => tag.label)).toEqual(['Route source configured']);
});

test('a sole WinMM app is only a candidate on the published TimoxVasio input', () => {
    const service = { processName: 'MidiSrv.exe', processId: 10, sessionName: 'MIDI 2.0 Protocol Manager' };
    const app = { processName: 'Traktor Pro 4.exe', processId: 20, sessionName: 'Client WinMM' };
    const port = { id: TIMOX_PORT, clients: [service, app], activeClients: 2 };
    const clock = { running: true };
    expect(midiClockApps(port, clock)).toEqual({ candidate: 'Traktor Pro 4', names: 'Traktor Pro 4.exe (PID 20)' });
    expect(midiClockApps({ ...port, id: 'midi:port:1:usb' }, clock).candidate).toBeNull();
    expect(midiClockApps(port, { ...clock, echoSuspected: true }).candidate).toBeNull();
    expect(midiClockApps({ ...port, activeClients: 3 }, clock).candidate).toBeNull();
    expect(midiClockApps({ ...port, clients: [service], activeClients: 1 }, clock).candidate).toBeNull();
    expect(midiClockApps({ ...port, clients: [app, { ...app, processId: 21 }] }, clock).candidate).toBeNull();
});
