// Checks the edge cases of docs/plans/2026-12-10-conditions-application-automatique-profils.md.
import { IDENTITY, decide, identityLevel, mergeEdges } from './graph-profile-policy.prototype';

const engine = { sampleRate: 48000, bufferFrames: 256 };
const idle = { locked: false, hardwareTransfer: null };
const client = (pid, exeName, imagePath, extra = {}) => ({ pid, creationTime: `${pid}00`, exeName, imagePath, ...extra });
const profile = (id, anchor, extra = {}) => ({ id, revision: 1, automatic: true, anchor, ...extra });

describe('case 1: two instances of one executable started in another order', () => {
    const live = [client(20, 'reaper.exe', 'C:\\REAPER\\reaper.exe', { launchName: 'Live' }),
        client(10, 'reaper.exe', 'C:\\REAPER\\reaper.exe', { launchName: 'Mix' })];
    const profiles = [profile('mix', { exeName: 'reaper.exe', launchName: 'Mix' }),
        profile('live', { exeName: 'reaper.exe', launchName: 'Live' })];

    test('an explicit launch name follows each instance whatever the order', () => {
        expect(decide({ client: live[0], liveClients: live, profiles, engine, graph: idle }))
            .toMatchObject({ action: 'apply', profileId: 'live', level: IDENTITY.EXPLICIT });
        expect(decide({ client: live[1], liveClients: live, profiles, engine, graph: idle }))
            .toMatchObject({ action: 'apply', profileId: 'mix' });
    });

    test('without an explicit name nothing is applied automatically', () => {
        const anonymous = live.map(({ launchName, ...rest }) => rest);
        const byName = [profile('reaper', { exeName: 'reaper.exe' })];
        expect(decide({ client: anonymous[0], liveClients: anonymous, profiles: byName, engine, graph: idle }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain' });
    });
});

test('case 2: two programs with the same executable name are told apart by their path', () => {
    const live = [client(1, 'python.exe', 'C:\\Synth\\python.exe'), client(2, 'python.exe', 'C:\\Tools\\python.exe')];
    const profiles = [profile('synth', { exeName: 'python.exe', imagePath: 'C:\\Synth\\python.exe' })];
    expect(decide({ client: live[0], liveClients: live, profiles, engine, graph: idle }))
        .toMatchObject({ action: 'apply', profileId: 'synth', level: IDENTITY.PATH });
    expect(decide({ client: live[1], liveClients: live, profiles, engine, graph: idle }))
        .toMatchObject({ action: 'propose', reason: 'identity-uncertain' });
    const generic = [profile('synth', { exeName: 'python.exe', requireExplicit: true })];
    expect(decide({ client: live[0], liveClients: [live[0]], profiles: generic, engine, graph: idle }))
        .toMatchObject({ action: 'propose', reason: 'identity-uncertain' });
});

test('case 3: a moved or updated application still matches by name, and the change is reported', () => {
    const moved = client(3, 'renoise.exe', 'D:\\Apps\\Renoise 3.5\\renoise.exe');
    const profiles = [profile('renoise', { exeName: 'renoise.exe', imagePath: 'C:\\Renoise 3.4\\renoise.exe' })];
    expect(decide({ client: moved, liveClients: [moved], profiles, engine, graph: idle }))
        .toMatchObject({ action: 'apply', reason: 'path-changed', level: IDENTITY.NAME });
});

test('case 4: an audio engine process is matched by its own executable, not by its parent', () => {
    const engineProcess = client(4, 'bitwigaudioengine-x64.exe', 'C:\\Bitwig\\bin\\BitwigAudioEngine-X64.exe',
        { parentExeName: 'bitwig studio.exe' });
    expect(identityLevel(engineProcess, { exeName: 'bitwig studio.exe' }, [engineProcess])).toBe(IDENTITY.NONE);
    expect(identityLevel(engineProcess, { exeName: 'BitwigAudioEngine-X64.exe' }, [engineProcess])).toBe(IDENTITY.NAME);
});

test('case 5: a relaunch waits for the previous instance to leave, then applies', () => {
    const old = client(5, 'mixxx.exe', 'C:\\Mixxx\\mixxx.exe');
    const relaunched = client(6, 'mixxx.exe', 'C:\\Mixxx\\mixxx.exe');
    const profiles = [profile('mixxx', { exeName: 'mixxx.exe', imagePath: 'C:\\Mixxx\\mixxx.exe' })];
    expect(decide({ client: relaunched, liveClients: [old, relaunched], profiles, engine, graph: idle }))
        .toMatchObject({ action: 'propose', reason: 'identity-uncertain' });
    expect(decide({ client: relaunched, liveClients: [relaunched], profiles, engine, graph: idle }))
        .toMatchObject({ action: 'apply', profileId: 'mixxx', level: IDENTITY.PATH });
});

describe('conditions', () => {
    const live = [client(7, 'renoise.exe', 'C:\\Renoise\\renoise.exe')];
    const auto = profile('renoise', { exeName: 'renoise.exe' });

    test('a manual profile is never applied automatically', () => {
        expect(decide({ client: live[0], liveClients: live, profiles: [{ ...auto, automatic: false }], engine, graph: idle }))
            .toMatchObject({ action: 'ignore', reason: 'manual-only' });
    });
    test('two candidate profiles are proposed, not chosen', () => {
        expect(decide({ client: live[0], liveClients: live, profiles: [auto, { ...auto, id: 'other' }], engine, graph: idle }))
            .toMatchObject({ action: 'propose', reason: 'several-profiles' });
    });
    test('a reconfiguration or a hardware transfer makes it wait', () => {
        for (const graph of [{ ...idle, locked: true }, { ...idle, hardwareTransfer: {} }])
            expect(decide({ client: live[0], liveClients: live, profiles: [auto], engine, graph }))
                .toMatchObject({ action: 'wait', reason: 'graph-busy' });
    });
    test('a profile that requires another format is proposed and never changes the engine', () => {
        expect(decide({ client: live[0], liveClients: live, profiles: [{ ...auto, format: { sampleRate: 44100, bufferFrames: 256 } }],
            engine, graph: idle })).toMatchObject({ action: 'propose', reason: 'format-differs' });
    });
    test('the same process instance is not served twice', () => {
        const applied = [{ profileId: 'renoise', profileRevision: 1, pid: 7, creationTime: '700' }];
        expect(decide({ client: live[0], liveClients: live, profiles: [auto], engine, graph: idle, applied }))
            .toMatchObject({ action: 'ignore', reason: 'already-applied' });
        expect(decide({ client: client(8, 'renoise.exe', 'C:\\Renoise\\renoise.exe'), liveClients: [client(8, 'renoise.exe', '')],
            profiles: [auto], engine, graph: idle, applied })).toMatchObject({ action: 'apply' });
    });
});

test('applying only adds connections and keeps the user gain and mute', () => {
    const current = [{ id: 'a', sourceEndpointId: 'S', destinationEndpointId: 'D', gainDb: -6, mute: false }];
    const edges = [{ sourceEndpointId: 's', destinationEndpointId: 'd', gainDb: 0, mute: false },
        { sourceEndpointId: 'S', destinationEndpointId: 'E', gainDb: 0, mute: false }];
    const result = mergeEdges(current, edges);
    expect(result).toMatchObject({ added: 1, keptUserSettings: 1 });
    expect(result.routes).toHaveLength(2);
    expect(mergeEdges(result.routes, edges).added).toBe(0);
});
