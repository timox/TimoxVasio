// PROTOTYPE tests. They check the scenarios of
//   docs/plans/2026-12-10-choix-entre-profils.md (S1-S12) and the edge cases of
//   docs/plans/2026-12-10-conditions-application-automatique-profils.md (cases 1-5, revised 2026-12-10),
// on the feat/profile-graphs model: clients are (pid, processStart), profiles are graphs.
import { ANCHOR, anchorLevel, choose, decide, evaluateProfile, journalLine, mergeEdges, overlap } from './graph-profile-policy.prototype';

const REAPER = 'C:\\Program Files\\REAPER (x64)\\reaper.exe';
const MIXXX = 'C:\\Program Files\\Mixxx\\mixxx.exe';
const COCKOS = 'Cockos Incorporated';
const MIXXX_PUB = 'Mixxx Development Team';
const HEADSET = '{0.0.0.00000000}.{headset-usb}';

const client = (pid, processName, imagePath, extra = {}) => ({ pid, processStart: `${pid}000`, processName, imagePath,
    announcedInputChannels: 8, announcedOutputChannels: 8, buffersOpen: false, ...extra });
const reaper = (pid = 100, extra = {}) => client(pid, 'reaper.exe', REAPER, { publisher: COCKOS, ...extra });
const mixxx = (pid = 200) => client(pid, 'mixxx.exe', MIXXX, { publisher: MIXXX_PUB });

const reaperNode = (extra = {}) => ({ id: 'reaper', type: 'asio-client', targetApplication: 'reaper.exe', inputChannels: 8,
    outputChannels: 8, match: { imagePath: REAPER, publisher: COCKOS }, ...extra });
const mixxxNode = (extra = {}) => ({ id: 'mixxx', type: 'asio-client', targetApplication: 'mixxx.exe', inputChannels: 8,
    outputChannels: 8, match: { imagePath: MIXXX, publisher: MIXXX_PUB }, ...extra });
const physicalOut = (physicalDriverId, outputChannels = 2) => ({ id: `out-${physicalDriverId}`, type: 'physical-output',
    targetApplication: '', inputChannels: 0, outputChannels, physicalDriverId });
const wire = (sourceNodeId, destinationNodeId, channel = 1) => ({ sourceNodeId, sourceChannel: channel, destinationNodeId,
    destinationChannel: channel, gainDb: 0, mute: false });
const profile = (id, nodes, extra = {}) => ({ id, name: id, revision: 1, automatic: true, priority: 0, anchorNodeId: 'reaper',
    format: null, nodes: [reaperNode(), ...nodes], connections: nodes.filter(n => n.type === 'physical-output' || n.type === 'asio-client')
        .map(n => wire('reaper', n.id)), ...extra });

const concert = profile('concert', [physicalOut('ssl12', 2), mixxxNode()], { format: { sampleRate: 48000, bufferFrames: 256 } });
const studio = profile('studio', [physicalOut('babyface', 8)], { format: { sampleRate: 96000, bufferFrames: 128 } });
const nomade = profile('nomade', [mixxxNode()]);

const ssl12At48k = { state: 'running', clockSource: 'asio', physicalDriverId: 'ssl12', physicalInputs: 12, physicalOutputs: 12, sampleRate: 48000, bufferFrames: 256 };
const babyfaceAt96k = { state: 'running', clockSource: 'asio', physicalDriverId: 'babyface', physicalInputs: 12, physicalOutputs: 12, sampleRate: 96000, bufferFrames: 128 };
const softwareClock = { state: 'running', clockSource: 'software', physicalDriverId: null, physicalInputs: 0, physicalOutputs: 0, sampleRate: 48000, bufferFrames: 256 };
const situation = (engine, clients, extra = {}) => ({ engine, clients, wasapiDevices: [], routes: [], served: [], pendingProfileApplications: [], hardwareTransfer: false, ...extra });

describe('scenarios of the choice between profiles', () => {
    test('S1 concert: SSL 12 running at 48 kHz and Mixxx anchored -> apply concert, Mixxx bound', () => {
        const live = [reaper(), mixxx()];
        const decision = decide({ client: live[0], profiles: [concert, studio], situation: situation(ssl12At48k, live) });
        expect(decision).toMatchObject({ action: 'apply', profileId: 'concert', unbound: [] });
        expect(decision.bindings).toEqual(expect.arrayContaining([{ nodeId: 'mixxx', pid: 200, processStart: '200000' },
            { nodeId: 'out-ssl12', physicalDriverId: 'ssl12' }]));
        expect(decision.explanation.find(item => item.profileId === 'studio').eliminated).toBe('format-differs');
    });

    test('S2 studio: Babyface running at 96 kHz, no Mixxx -> apply studio; concert eliminated by its hardware', () => {
        const live = [reaper()];
        const decision = decide({ client: live[0], profiles: [concert, studio], situation: situation(babyfaceAt96k, live) });
        expect(decision).toMatchObject({ action: 'apply', profileId: 'studio' });
        expect(decision.explanation.find(item => item.profileId === 'concert').eliminated).toBe('format-differs');
        expect(evaluateProfile({ ...concert, format: null }, live[0], situation(babyfaceAt96k, live)).eliminated).toBe('hardware-absent');
    });

    test('S3 near tie: two profiles on the same card, nothing else differs -> propose both', () => {
        const mixA = profile('mix-a', [physicalOut('ssl12', 2)]);
        const mixB = profile('mix-b', [physicalOut('ssl12', 2)], { connections: [wire('reaper', 'out-ssl12', 2)] });
        const live = [reaper()];
        const routes = [{ sourceEndpointId: 'virtual:TimoxVasio:100@100000:output:1', destinationEndpointId: 'physical:ssl12:output:1' }];
        const decision = decide({ client: live[0], profiles: [mixA, mixB], situation: situation(ssl12At48k, live, { routes }) });
        expect(decision).toMatchObject({ action: 'propose', reason: 'several-profiles', profileIds: ['mix-a', 'mix-b'] });
        // An explicit user priority decides only if Q3 adopts it.
        const ranked = decide({ client: live[0], profiles: [mixA, { ...mixB, priority: 5 }], situation: situation(ssl12At48k, live),
            options: { usePriority: true } });
        expect(ranked).toMatchObject({ action: 'apply', profileId: 'mix-b' });
    });

    test('S4 card unplugged: SSL 12 absent, engine on its software clock -> apply nomade, never concert or studio', () => {
        const live = [reaper(), mixxx()];
        const decision = decide({ client: live[0], profiles: [concert, studio, nomade], situation: situation(softwareClock, live) });
        expect(decision).toMatchObject({ action: 'apply', profileId: 'nomade' });
        expect(decision.explanation.find(item => item.profileId === 'concert').eliminated).toBe('hardware-absent');
        // Without nomade nothing is eligible: nothing is applied and the journal says why.
        const none = decide({ client: live[0], profiles: [{ ...concert, format: null }], situation: situation(softwareClock, live) });
        expect(none).toMatchObject({ action: 'ignore', reason: 'no-eligible-profile' });
    });

    test('S5 Windows device arriving after the application: wait, then apply on the device event', () => {
        const streaming = profile('streaming', [{ id: 'headset', type: 'wasapi-render', targetApplication: '', inputChannels: 0,
            outputChannels: 2, endpointId: HEADSET }]);
        const live = [reaper()];
        expect(decide({ client: live[0], profiles: [streaming], situation: situation(ssl12At48k, live) }))
            .toMatchObject({ action: 'wait', reason: 'context-incomplete' });
        expect(decide({ client: live[0], profiles: [streaming], situation: situation(ssl12At48k, live,
            { wasapiDevices: [{ id: HEADSET, active: true }] }) })).toMatchObject({ action: 'apply', profileId: 'streaming' });
    });

    test('S6 launch order: Reaper before or after Mixxx ends with the same decision while nothing is applied', () => {
        const rehearsal = profile('rehearsal', [physicalOut('ssl12', 2)]);
        const concertNoFormat = { ...concert, format: null };
        const alone = [reaper()];
        expect(decide({ client: alone[0], profiles: [concertNoFormat, rehearsal], situation: situation(ssl12At48k, alone) }))
            .toMatchObject({ action: 'propose', reason: 'several-profiles' });
        const both = [reaper(), mixxx()];
        const reversed = [mixxx(), reaper()];
        for (const live of [both, reversed])
            expect(decide({ client: live.find(item => item.processName === 'reaper.exe'), profiles: [concertNoFormat, rehearsal],
                situation: situation(ssl12At48k, live) })).toMatchObject({ action: 'apply', profileId: 'concert' });
    });

    test('S7 a better profile after application is proposed, never substituted', () => {
        const live = [reaper(), mixxx()];
        const served = [{ profileId: 'nomade', profileRevision: 1, pid: 100, processStart: '100000' }];
        expect(decide({ client: live[0], profiles: [concert, nomade], situation: situation(ssl12At48k, live, { served }) }))
            .toMatchObject({ action: 'propose', reason: 'better-profile-available', profileId: 'concert' });
        expect(decide({ client: live[0], profiles: [concert, nomade], situation: situation(softwareClock, live, { served }) }))
            .toMatchObject({ action: 'ignore', reason: 'already-applied', profileId: 'nomade' });
    });

    test('S8 the name alone never anchors: moved application or unknown file -> propose', () => {
        const moved = reaper(100, { imagePath: 'D:\\Portable\\REAPER\\reaper.exe' });
        expect(decide({ client: moved, profiles: [studio], situation: situation(babyfaceAt96k, [moved]) }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain', detail: 'path-changed' });
        const unsigned = reaper(100, { publisher: undefined });
        expect(decide({ client: unsigned, profiles: [studio], situation: situation(babyfaceAt96k, [unsigned]) }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain', detail: 'file-unknown' });
        const nameOnly = client(100, 'reaper.exe', 'E:\\other\\reaper.exe');
        expect(anchorLevel(nameOnly, reaperNode(), [nameOnly])).toEqual({ level: ANCHOR.NAME_ONLY, detail: 'name-only' });
    });

    test('S9 two instances from the same path: propose while both live, apply once one has left', () => {
        const first = reaper(100);
        const second = reaper(101);
        expect(decide({ client: second, profiles: [studio], situation: situation(babyfaceAt96k, [first, second]) }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain', detail: 'several-instances' });
        expect(decide({ client: second, profiles: [studio], situation: situation(babyfaceAt96k, [second]) }))
            .toMatchObject({ action: 'apply', profileId: 'studio' });
    });

    test('S10 the only candidate requires another format -> propose, the engine format is never changed', () => {
        const engine = { ...babyfaceAt96k, sampleRate: 48000, bufferFrames: 256 };
        const decision = decide({ client: reaper(), profiles: [studio], situation: situation(engine, [reaper()]) });
        expect(decision).toMatchObject({ action: 'propose', reason: 'format-differs', profileIds: ['studio'] });
        expect(engine).toMatchObject({ sampleRate: 48000, bufferFrames: 256 });
    });

    test('S11 a generic executable requires a launch name (step 2) -> propose', () => {
        const synth = client(300, 'python.exe', 'C:\\Python312\\python.exe', { publisher: 'Python Software Foundation' });
        const generic = { ...profile('synth', []), anchorNodeId: 'py', nodes: [{ id: 'py', type: 'asio-client', targetApplication: 'python.exe',
            inputChannels: 8, outputChannels: 8, match: { imagePath: 'C:\\Python312\\python.exe', publisher: 'Python Software Foundation', requireExplicit: true } }] };
        expect(decide({ client: synth, profiles: [generic], situation: situation(softwareClock, [synth]) }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain', detail: 'generic-executable' });
        const named = { ...generic, nodes: [{ ...generic.nodes[0], match: { launchName: 'Synth' } }] };
        expect(decide({ client: { ...synth, launchName: 'Synth' }, profiles: [named], situation: situation(softwareClock, [synth]) }))
            .toMatchObject({ action: 'apply', profileId: 'synth' });
    });

    test('S12 reconfiguration, hardware transfer or a pending application of this process -> wait', () => {
        const live = [reaper()];
        for (const extra of [{ engine: { ...babyfaceAt96k, state: 'reconfiguring' } }, { hardwareTransfer: true },
            { pendingProfileApplications: [{ pid: 100, processStart: '100000' }] }])
            expect(decide({ client: live[0], profiles: [studio], situation: { ...situation(babyfaceAt96k, live), ...extra } }))
                .toMatchObject({ action: 'wait', reason: 'graph-busy' });
    });
});

describe('rule properties', () => {
    test('a weak tier never outweighs a strong one: hardware beats any number of applications', () => {
        const hardwareOnly = { profile: { id: 'h' }, hardware: 1, applications: 0 };
        const applicationsOnly = { profile: { id: 'a' }, hardware: 0, applications: 5 };
        expect(choose([applicationsOnly, hardwareOnly]).winner.profile.id).toBe('h');
    });
    test('the current graph overlap and history are reported, never decisive', () => {
        const live = [reaper()];
        const mixA = profile('mix-a', [physicalOut('ssl12', 2)]);
        const routes = [{ sourceEndpointId: 'virtual:TimoxVasio:100@100000:output:1', destinationEndpointId: 'physical:ssl12:output:1' }];
        expect(overlap(evaluateProfile(mixA, live[0], situation(ssl12At48k, live)), routes)).toBe(1);
    });
    test('a manual profile is never applied automatically', () => {
        expect(decide({ client: reaper(), profiles: [{ ...studio, automatic: false }], situation: situation(babyfaceAt96k, [reaper()]) }))
            .toMatchObject({ action: 'ignore', reason: 'manual-only' });
    });
    test('channels are imposed without reset only before the host opened its buffers', () => {
        const wide = { ...studio, nodes: [reaperNode({ inputChannels: 16, outputChannels: 16 }), physicalOut('babyface', 8)] };
        expect(decide({ client: reaper(), profiles: [wide], situation: situation(babyfaceAt96k, [reaper()]) }))
            .toMatchObject({ action: 'apply', announceChannels: true });
        const open = reaper(100, { buffersOpen: true });
        expect(decide({ client: open, profiles: [wide], situation: situation(babyfaceAt96k, [open]) }))
            .toMatchObject({ action: 'propose', reason: 'adaptation-required' });
    });
    test('every decision gives one journal line with the reason of each candidate', () => {
        const live = [reaper(), mixxx()];
        const decision = decide({ client: live[0], profiles: [concert, studio], situation: situation(ssl12At48k, live) });
        expect(journalLine(live[0], decision)).toBe('Profile apply concert for reaper.exe pid 100@100000: chosen [concert=h1a1, studio=format-differs]');
    });
});

describe('edge cases of the previous study, on this branch', () => {
    test('case 1: two instances started in another order: a launch name (step 2) follows each one, otherwise propose', () => {
        const live = [reaper(20, { launchName: 'Live' }), reaper(10, { launchName: 'Mix' })];
        const byLaunch = name => ({ ...studio, id: name.toLowerCase(), nodes: [reaperNode({ match: { launchName: name } }), physicalOut('babyface', 8)] });
        expect(decide({ client: live[0], profiles: [byLaunch('Mix'), byLaunch('Live')], situation: situation(babyfaceAt96k, live) }))
            .toMatchObject({ action: 'apply', profileId: 'live' });
        expect(decide({ client: live[1], profiles: [byLaunch('Mix'), byLaunch('Live')], situation: situation(babyfaceAt96k, live) }))
            .toMatchObject({ action: 'apply', profileId: 'mix' });
        const anonymous = live.map(({ launchName, ...rest }) => rest);
        expect(decide({ client: anonymous[0], profiles: [studio], situation: situation(babyfaceAt96k, anonymous) }))
            .toMatchObject({ action: 'propose', reason: 'identity-uncertain', detail: 'several-instances' });
    });
    test('case 2: two programs with the same executable name are told apart by path and file', () => {
        const live = [client(1, 'python.exe', 'C:\\Synth\\python.exe', { sha256: 'aa' }), client(2, 'python.exe', 'C:\\Tools\\python.exe', { sha256: 'bb' })];
        const node = { id: 'p', type: 'asio-client', targetApplication: 'python.exe', match: { imagePath: 'C:\\Synth\\python.exe', sha256: 'aa' } };
        expect(anchorLevel(live[0], node, live).level).toBe(ANCHOR.STRONG);
        expect(anchorLevel(live[1], node, live).level).toBe(ANCHOR.NAME_ONLY);
    });
    test('case 3: a moved or updated application is no longer applied on its name: propose (revised decision 1)', () => {
        const updated = reaper(100, { publisher: undefined, sha256: 'new' });
        const node = reaperNode({ match: { imagePath: REAPER, sha256: 'old' } });
        expect(anchorLevel(updated, node, [updated])).toEqual({ level: ANCHOR.PARTIAL, detail: 'file-changed' });
    });
    test('case 4: an audio engine process is matched by its own executable, not by its parent', () => {
        const engineProcess = client(4, 'BitwigAudioEngine-X64.exe', 'C:\\Bitwig\\bin\\BitwigAudioEngine-X64.exe', { parentName: 'Bitwig Studio.exe' });
        expect(anchorLevel(engineProcess, { targetApplication: 'Bitwig Studio.exe' }, [engineProcess]).level).toBe(ANCHOR.NONE);
        expect(anchorLevel(engineProcess, { targetApplication: 'bitwigaudioengine-x64.exe' }, [engineProcess]).level).toBe(ANCHOR.NAME_ONLY);
    });
    test('case 5: a relaunch waits for the previous instance to end, then applies (no instance number on this branch)', () => {
        const old = reaper(5);
        const relaunched = reaper(6);
        expect(decide({ client: relaunched, profiles: [studio], situation: situation(babyfaceAt96k, [old, relaunched]) }))
            .toMatchObject({ action: 'propose', detail: 'several-instances' });
        expect(decide({ client: relaunched, profiles: [studio], situation: situation(babyfaceAt96k, [relaunched]) }))
            .toMatchObject({ action: 'apply' });
    });
    test('the same process instance is not served twice; a new instance is', () => {
        const served = [{ profileId: 'studio', profileRevision: 1, pid: 100, processStart: '100000' }];
        expect(decide({ client: reaper(), profiles: [studio], situation: situation(babyfaceAt96k, [reaper()], { served }) }))
            .toMatchObject({ action: 'ignore', reason: 'already-applied' });
        expect(decide({ client: reaper(101), profiles: [studio], situation: situation(babyfaceAt96k, [reaper(101)], { served }) }))
            .toMatchObject({ action: 'apply' });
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
