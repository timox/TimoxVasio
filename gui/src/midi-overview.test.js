import { linkSnapshot } from './link-session';
import { overviewModel } from './midi-overview';
import { ENGINE_CLOCK_PORT, LINK_CLOCK_PORT, LINK_MIXXX_PORT } from './midi-model';

const link = { id: 'link', source: LINK_CLOCK_PORT, destination: 'synth', messages: ['clock'] };
function model(routes, overrides = {}) {
    const data = {
        configuration: { routes }, portById: new Map([['synth', { id: 'synth', online: true }]]),
        portLabel: id => id, statusById: Object.fromEntries(routes.map(r => [r.id, { active: true, forwarded: 34 }])),
        linkOut: { enabled: true, running: true, peers: 0 }, ...overrides
    };
    return overviewModel({ ...data, session: linkSnapshot(data.engineClock, data.linkOut, data.stale) });
}

test('Link checks aggregate all routes before reporting missing transport', () => {
    const transport = { id: 'play', source: 'keys', destination: 'synth', action: 'deny', messages: ['clock', 'stop'] };
    const { rows, peerCount } = model([link, transport]);
    expect(peerCount).toBe(0);
    expect(rows.filter(r => r.missing)).toMatchObject([{ label: 'Stop', issue: 'Filtered out', route: link }]);
    expect(model([link, { ...transport, messages: ['clock'] }]).rows.some(r => r.issue)).toBe(false);
    expect(model([link], { expected: { synth: [] } }).rows).toHaveLength(1);
});

test('missing endpoints, unavailable snapshots and disabled routes stay distinct', () => {
    expect(model([], { expected: { synth: ['noteOn'] }, linkOut: undefined }).rows[0]).toMatchObject({
        issue: 'No route', from: null, to: 'synth'
    });
    expect(model([link], { observations: { synth: { online: false } } }).rows[0].issue).toBe('Offline');
    expect(model([link], { stale: true }).rows[0].issue).toBe('Unknown');
    expect(model([{ ...link, enabled: false }]).rows[0].issue).toBe('Disabled');
});

test('audio bridge routes check the real output and report lost reference', () => {
    const configuration = { routes: [{ ...link, destination: 'midi:bridge:out' }],
        bridge: { enabled: true, ports: [{ id: 'out', portId: 'synth' }] } };
    expect(model([link], { configuration, referenceClock: { source: 'none' } }).rows[0])
        .toMatchObject({ sync: true, to: 'synth', issue: 'No audio reference' });
});

test('Link phase feedback is limited to CC on channel 16 and cannot supply transport', () => {
    const route = { ...link, source: LINK_MIXXX_PORT, messages: ['controlChange'] };
    expect(model([route]).rows).toMatchObject([{ label: 'CC 20–24 · BPM + phase', group: 'CC', issue: '' }]);
    expect(model([{ ...route, channels: [1] }]).rows[0].issue).toBe('Signal blocked');
    expect(model([{ ...route, outputChannel: 3 }]).rows[0].issue).toBe('Needs channel 16');
    expect(model([route], { expected: { synth: ['start'] } }).rows[1].issue).toBe('No route');
});

test('two available clock paths are flagged, idle generators remain distinct', () => {
    const routes = [link, { ...link, id: 'gen', source: ENGINE_CLOCK_PORT }];
    const clocks = running => model(routes, { engineClock: { running } }).rows.filter(r => r.group === 'Clock');
    expect(clocks(true).map(r => r.issue)).toEqual(['Multiple clocks', 'Multiple clocks']);
    expect(clocks(false).map(r => r.issue)).toEqual(['', 'Generator idle']);
});

test('Link to Mixxx evaluates a deny mask only on its generated channel 16', () => {
    const route = { ...link, source: LINK_MIXXX_PORT, messages: ['controlChange'], action: 'deny' };
    const check = channels => model([{ ...route, channels }], { expected: { synth: ['ordinaryControlChange'] } }).rows;
    expect(check([1])).toMatchObject([{ group: 'CC', issue: '', missing: false }]);
    for (const channels of [[16], undefined]) {
        expect(check(channels).map(row => row.issue)).toEqual(['Signal blocked', 'Filtered out']);
    }
});

test('scoped deny leaves other channels open but still blocks channel-less system events', () => {
    const route = { ...link, source: 'keys', channels: [1], action: 'deny', messages: ['notes', 'clock', 'start'] };
    const expected = { synth: ['noteOn', 'noteOff', 'clock', 'start'] };
    const { rows } = model([route], { expected });
    expect(rows.find(r => r.group === 'Notes').label).toBe('Notes · except 1');
    expect(rows.filter(r => r.missing).flatMap(r => r.types)).toEqual(['clock', 'start']);
    expect(model([{ ...route, channels: undefined }], { expected }).rows.find(r => r.group === 'Notes').missing).toBe(true);
});

test('only Link-driven Clock out gets a Link feed', () => {
    const route = { ...link, source: ENGINE_CLOCK_PORT };
    const engineClock = { running: true, mode: 'link', linkPeers: 1 };
    expect(model([route], { engineClock, linkOut: undefined }).feeds).toMatchObject([
        { from: LINK_CLOCK_PORT, to: ENGINE_CLOCK_PORT, group: 'Clock', issue: '' }
    ]);
    expect(model([], { engineClock }).feeds).toEqual([]);
    expect(model([route], { engineClock: { ...engineClock, mode: 'internal' } }).feeds).toEqual([]);
});

test('declaring direct Link suspends default transport checks and only warns for available clocks', () => {
    const directLink = ['synth'];
    const result = model([link], { directLink });
    expect(result.rows).toMatchObject([{ issue: 'Check Link + MIDI clock', missing: false }]);
    expect(result.requirements.get('synth')).toEqual({ native: true, signals: [], custom: false });
    expect(model([link], { directLink, stale: true }).rows[0].issue).toBe('Unknown');
    expect(model([{ ...link, enabled: false }], { directLink }).rows[0].issue).toBe('Disabled');
    expect(model([link], { directLink, expected: { synth: ['stop'] } }).rows[1])
        .toMatchObject({ label: 'Stop', missing: true });
    expect(model([], { directLink }).rows).toEqual([]);
});

test('delegated Mixxx needs the script even when other Link peers exist', () => {
    const peer = { ...link, source: LINK_MIXXX_PORT, messages: ['ordinaryControlChange'], mixxxPeer: true };
    const linkOut = { enabled: true, running: true, peers: 2 };
    expect(model([peer], { linkOut }).rows[0].issue).toBe('Waiting for Mixette Link Peer');
    expect(model([peer], { linkOut: { ...linkOut, mixxxDeck: 1 } }).rows[0]).toMatchObject({
        issue: '', group: 'CC', label: 'CC 20–25 → · ← 26–30'
    });
});
