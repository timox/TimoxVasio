import { clockPaths, clockReader, tempoResponseReader } from './clock-measurements';

const ports = ['in', 'out', 'midi:bridge:from', 'midi:bridge:to', 'midi:clock:engine'];
const base = { ports, cursor: 0, missed: 0, generation: 1, session: '1' };
const midi = {
    configuration: { bridge: { ports: [{ id: 'from', portId: 'in' }, { id: 'to', portId: 'out' }] }, routes: [
        { id: 'sync', source: ports[2], destination: ports[3], messages: ['clock'] },
        { id: 'off', source: 'in', destination: 'out', enabled: false },
        { id: 'blocked', source: 'in', destination: 'out', action: 'deny', messages: ['clock'] },
        { id: 'engine', source: ports[4], destination: 'out' }
    ] }, ports: [{ id: 'in', name: 'Keys' }, { id: 'out', name: 'SSL 12' }],
    engineClock: { mode: 'mixxx', source: 'in' }
};
const sample = (source, destination, ns, extra) => ({ source, destination, accepted: true, scheduled: false,
    routeId: source === 2 ? 'sync' : 'engine', beat: false, eventNs: String(ns), observedNs: String(ns), ...extra });

test('measures exact routed path, incoming and outgoing interval variation, shift and scheduling lead', () => {
    const paths = clockPaths(midi);
    expect(paths.map(p => p.name)).toEqual(['Keys → SSL 12', 'Mixxx · Keys → Clock out → SSL 12']);
    const read = clockReader(paths[0], base);
    const samples = [
        sample(0, 0, '9007199254740993000'), sample(0, 0, '9007199254760993000'), sample(0, 0, '9007199254780993001'),
        sample(2, 3, 1000000), sample(2, 3, 21000000),
        sample(2, 3, 41500000, { scheduled: true, observedNs: '41600000', originNs: '40000000' }),
        sample(2, 3, 61500000, { accepted: false, dispatchNs: 17000, sendDurationNs: 10000000 }), sample(4, 1, 200)
    ];
    expect(read({ clockTrace: { ...base, samples, cursor: samples.length } })).toMatchObject({
        input: (20000001 / 1000 - 20000), dispatch: 17, send: 10000, output: 500, shift: 1500, lead: -100, received: 3, sent: 3, immediate: 2, late: 1, failed: 1
    });
});

test('Mixxx counts beats only and separates callback contention, overflow and clock restarts', () => {
    const read = clockReader(clockPaths(midi)[1], base);
    const samples = [sample(0, 0, 1), sample(0, 0, 2, { beat: true }), sample(4, 1, 3)];
    expect(read({ clockTrace: { ...base, samples, cursor: 3 } })).toMatchObject({ received: 1, sent: 1 });
    expect(read({ clockTrace: { ...base, samples, cursor: 8, missed: 1 } })).toMatchObject({ missed: 3, gap: true, received: 1, sent: 1 });
    expect(read({ clockTrace: { ...base, samples, cursor: 11, generation: 2 } }).gap).toBe(true);
    expect(read({ clockTrace: { ...base, samples, cursor: 3, session: '2' } }).gap).toBe(true);
});

test('parallel routes with the same ports have separate counts and intervals', () => {
    const route = midi.configuration.routes[0];
    const paths = clockPaths({ ...midi, configuration: { ...midi.configuration, routes: [route, { ...route, id: 'copy' }] } });
    expect(paths[0].name).not.toEqual(paths[1].name);
    const samples = [1, 2, 3].flatMap(n => [sample(2, 3, n * 20000000), sample(2, 3, n * 20000000, { routeId: 'copy' })]);
    for (const path of paths) {
        expect(clockReader(path, base)({ clockTrace: { ...base, samples, cursor: 6 } })).toMatchObject({ sent: 3, output: 0 });
    }
});

test('120 to 128 BPM separates scheduled F8 from sixteenth-note audio and ignores duplicate probe windows', () => {
    const path = clockPaths({ ...midi, engineClock: { mode: 'midi-clock', source: 'in' } })[1];
    const read = tempoResponseReader(path, base);
    const samples = [], attacks = [];
    let time = 0;
    for (let i = 0; i < 96; i++) {
        time += 2500 / (i < 48 ? 120 : 128);
        samples.push(sample(0, 0, Math.round(time * 1e6)), sample(4, 1, Math.round((time + 9) * 1e6)));
        if (i % 6 === 5) attacks.push(String(Math.round((time + 17) * 1e6)));
    }
    const trace = { ...base, samples, cursor: samples.length, input1: { active: true, attacks: attacks.reverse() } };
    const point = read({ clockTrace: trace });
    expect(point.midiMs).toBeCloseTo(9);
    expect(point.audioMs).toBeCloseTo(17 + 5 * 2500 / 128);
    expect(point.target).toBeCloseTo(128);
    expect(read({ clockTrace: { ...trace, samples: [] } }).notes).toBe(16);
    const silent = tempoResponseReader(path, base)({ clockTrace: { ...trace, input1: { attacks: attacks.slice(0, 2) } } });
    expect(silent.audioMs).toBeNull();
    expect(() => read({ clockTrace: { ...trace, missed: 1 } })).toThrow(/interrupted/);
});
