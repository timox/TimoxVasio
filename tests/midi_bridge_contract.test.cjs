const { test } = require('node:test');
const assert = require('node:assert/strict');
const Ajv = require('../gui/node_modules/ajv');
const schema = require('../api/schemas/api-v1.json');
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addSchema(schema);
const validate = ajv.compile({ $ref: `${schema.$id}#/definitions/midiConfiguration` });
const configuration = () => ({ virtualPorts: [], routes: [], bridge: { enabled: true,
    ports: [{ id: 'keys', name: 'Keys', portId: 'midi:port:1:usb-keys' },
        { id: 'synth', name: 'Synth', portId: 'midi:port:1:usb-synth' }] } });

test('MIDI contract accepts assigned internal routes and existing direct routes', () => {
    const config = configuration();
    config.routes = [{ id: 'internal', source: 'midi:bridge:keys', destination: 'midi:bridge:synth' },
        { id: 'clock', source: 'midi:clock:engine', destination: 'midi:bridge:synth' },
        { id: 'direct', source: 'midi:port:1:usb-keys', destination: 'midi:port:1:usb-synth' }];
    assert.equal(validate(config), true, JSON.stringify(validate.errors));
    assert.equal(validate({ virtualPorts: [], routes: [] }), true);
});

test('MIDI contract rejects nested bindings, malformed module settings and cross-domain cables', () => {
    for (const change of [
        config => { config.bridge.ports[0].portId = 'midi:bridge:synth'; },
        config => { config.bridge.ports[0].portId = 'midi:clock:engine'; },
        config => { config.bridge.enabled = 'yes'; },
        config => { config.bridge.extra = true; },
        config => { config.bridge.ports[0].name = ''; },
        config => { config.routes = [{ id: 'cross', source: 'midi:bridge:keys', destination: 'midi:port:1:usb-synth' }]; },
        config => { config.routes = [{ id: 'cross', source: 'midi:port:1:usb-keys', destination: 'midi:bridge:synth' }]; }
    ]) {
        const config = configuration();
        change(config);
        assert.equal(validate(config), false, JSON.stringify(config));
    }
});

test('TimoxVasio is a single bidirectional endpoint and loopback creation is disabled', () => {
    const config = configuration();
    const app = 'midi:port:1:timox-bridge';
    config.routes = [{ id: 'to-apps', source: 'midi:port:1:usb-keys', destination: app },
        { id: 'from-apps', source: app, destination: 'midi:port:1:usb-synth' }];
    assert.equal(validate(config), true);
    assert.equal(validate({ ...config, virtualPorts: [{ id: 'proof', name: 'Proof' }] }), false);
    config.routes[0].destination = 'midi:virtual:proof';
    assert.equal(validate(config), false);
});

test('route filters accept only explicit allow or deny actions', () => {
    const config = configuration();
    config.routes = [{ id: 'to-live', source: 'midi:port:1:usb-keys', destination: 'midi:port:1:timox-bridge',
        channels: [4], messages: ['controlChange'] }];
    for (const action of ['allow', 'deny', 'unknown', 0, null]) {
        config.routes[0].action = action;
        assert.equal(validate(config), action === 'allow' || action === 'deny');
    }
});

test('Mixxx clock configuration supports ASIO alone or ASIO with Link', () => {
    for (const mode of ['mixxx', 'mixxx-sync', 'mixxx-link']) {
        const config = configuration();
        config.engineClock = { mode, source: 'midi:port:1:timox-bridge', bpm: 120 };
        assert.equal(validate(config), true, JSON.stringify(validate.errors));
    }
});

test('restart interval on one MIDI cable is an optional positive integer', () => {
    const route = { id: 'pattern', source: 'midi:port:1:usb-keys', destination: 'midi:port:1:usb-synth',
        messages: ['clock', 'start', 'stop'], startOnly: true, startOnFirstTick: true };
    for (const ticks of [1, 8, 96, 65535, 0, 0.1, 65536, '8']) {
        const valid = validate({ virtualPorts: [], routes: [{ ...route, restartTicks: ticks }] });
        assert.equal(valid, Number.isInteger(ticks) && ticks > 0 && ticks <= 65535);
    }
});
