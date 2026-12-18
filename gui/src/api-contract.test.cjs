const test = require('node:test');
const assert = require('node:assert/strict');
const { configurationFromState, applyCommand, endpointLabel } = require('./api-contract.js');

test('the checked-in GUI contract matches the release projection of the root contract', () => {
    const rootOpenApi = structuredClone(require('../../api/openapi-v1.json'));
    const rootSchema = structuredClone(require('../../api/schemas/api-v1.json'));
    const { windowsMidiServices } = require('../artifacts.lock.json').release.engine;
    // Keep this projection aligned with scripts/build-unified-preview.ps1 until contract generation is shared.
    if (!windowsMidiServices) {
        for (const route of ['/api/v1/midi', '/api/v1/midi/configuration', '/api/v1/midi/clock', '/api/v1/midi/clock/learn', '/api/v1/midi/module/restart'])
            delete rootOpenApi.paths[route];
        for (const name of ['MidiPatchbay', 'MidiConfiguration']) delete rootOpenApi.components.schemas[name];
        rootSchema.oneOf = rootSchema.oneOf.filter(entry => !entry.$ref?.startsWith('#/definitions/midi'));
        for (const name of Object.keys(rootSchema.definitions).filter(name => name.startsWith('midi')))
            delete rootSchema.definitions[name];
    }
    assert.deepEqual(require('../api/openapi-v1.json'), rootOpenApi, 'GUI OpenAPI differs from the release projection');
    assert.deepEqual(require('../api/schemas/api-v1.json'), rootSchema, 'GUI JSON Schema differs from the release projection');
});

test('software clock configuration survives state decoding without runtime capabilities', () => {
    const decoded = configurationFromState({ ...state,
        engine: { ...state.engine, physicalDriverId: null, sampleRate: 48000, bufferFrames: 256,
            clockSource: { kind: 'software' }, clockCapabilities: { inputChannels: 0 } } });
    assert.deepEqual(decoded.clockSource, { kind: 'software' });
    assert.equal('clockCapabilities' in decoded, false);
});

const state = {
    apiVersion: '2.0',
    engine: { state: 'stopped', physicalDriverId: null, sampleRate: null, bufferFrames: null, lastError: null },
    physicalDrivers: [{
        id: 'device-1', name: 'Interface', inputEndpoints: [], outputEndpoints: [],
        sampleRates: [44100, 48000], bufferSizes: null, capabilitiesKnown: false
    }],
    virtualDrivers: [{ id: 'TimoxVasio', channelsPerDirection: 256, sampleRate: null, bufferFrames: null,
        clients: [], inputEndpoints: [], outputEndpoints: [] }],
    routes: [{ id: 'r1', sourceEndpointId: 'out', destinationEndpointId: 'in', gainDb: -3, mute: false }]
};

test('API 2.0 copies desired bridges and the default client channels, never runtime state', () => {
    const bridge = { id: 'mic', kind: 'capture', defaultRole: 'communications', enabled: true, bufferDuration100ns: 0 };
    const decoded = configurationFromState({ ...state, configuredWasapiBridges: [bridge], wasapiBridges: [{ id: 'mic', state: 'failed' }],
        defaultClientChannels: { inputs: 8, outputs: 4 } });
    assert.deepEqual(decoded.wasapiBridges, [bridge]);
    assert.notEqual(decoded.wasapiBridges[0], bridge);
    assert.deepEqual(decoded.defaultClientChannels, { inputs: 8, outputs: 4 });
    assert.deepEqual(configurationFromState({ ...state, configuredWasapiBridges: [] }).wasapiBridges, []);
    for (const apiVersion of ['1.0', '1.1']) assert.throws(() => configurationFromState({ ...state, apiVersion }), /invalide/);
});

test('configuration is derived solely from the documented API state', () => {
    assert.deepEqual(configurationFromState(state), {
        physicalDriverId: null,
        sampleRate: null,
        bufferFrames: null,
        routes: state.routes
    });
});

test('a disconnected application keeps its configured route in the editor', () => {
    const pending = { id: 'pending', sourceEndpointId: 'virtual:TimoxVasio:916@1234:output:1',
        destinationEndpointId: 'physical:device-1:output:1', gainDb: 0, mute: false };
    const draft = configurationFromState({ ...state, routes: [], configuredRoutes: [pending] });
    assert.deepEqual(draft.routes, [pending]);
});

test('an active PID never replaces the saved pid@processStart endpoint in the draft', () => {
    const saved = { id: 'r1', sourceEndpointId: 'virtual:TimoxVasio:916@1234:output:1',
        destinationEndpointId: 'physical:device-1:output:1', gainDb: 0, mute: false };
    const active = { ...saved, sourceEndpointId: 'virtual:TimoxVasio:916:output:1' };
    assert.deepEqual(configurationFromState({ ...state, configuredRoutes: [saved], routes: [active] }).routes,
        [saved]);
});

test('configuration.apply has the documented command envelope and no legacy route fields', () => {
    const command = applyCommand(configurationFromState(state), 'gui-1');
    assert.deepEqual(command, { id: 'gui-1', command: 'configuration.apply', payload: configurationFromState(state) });
    assert.equal('name' in command.payload.routes[0], false);
    assert.equal('sourceDriver' in command.payload.routes[0], false);
});

test('endpoint labels use names and stable API endpoint identifiers', () => {
    assert.equal(endpointLabel({ id: 'physical:device-1:output:2', name: 'Interface Out 2', direction: 'output', channel: 2 }),
        'Interface Out 2 (physical:device-1:output:2)');
});
