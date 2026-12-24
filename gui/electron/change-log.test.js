const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChangeLog, describeRouting, describeMidi, settings } = require('./change-log');

const output = (channel, pid = 7) => `virtual:TimoxVasio:${pid}@70:output:${channel}`;
const route = (id, source, destination, gainDb = 0, mute = false) => ({ id, sourceEndpointId: source, destinationEndpointId: destination, gainDb, mute });
const state = { engine: { physicalDriverId: 'ssl', sampleRate: 48000, bufferFrames: 256, clockSource: { kind: 'asio' } },
    physicalDrivers: [{ id: 'ssl', name: 'SSL 12', outputEndpoints: [{ id: 'physical:ssl:output:1', name: 'Mon L' }] }],
    virtualDrivers: [{ clients: [{ pid: 7, processName: 'Renoise.exe' }, { pid: 8, processName: 'scsynth.exe' }] }],
    configuredRoutes: [route('a', output(1), 'physical:ssl:output:1')] };
const input = channel => `virtual:TimoxVasio:8:input:${channel}`;

test('routing changes name their ports, with neighbouring channels together', () => {
    const next = { physicalDriverId: 'ssl', sampleRate: 48000, bufferFrames: 128, clockSource: { kind: 'asio' }, routes: [
        route('a', output(1), 'physical:ssl:output:1', -6), route('b', output(1), input(1)), route('c', output(2), input(2))] };
    assert.deepEqual(describeRouting(state, next), [
        'Changed Renoise.exe Out 1 → Mon L (0 dB to -6 dB)',
        'Connected Renoise.exe Out 1–2 → scsynth.exe In 1–2 (0 dB)', 'Buffer: 128 frames']);
    assert.deepEqual(describeRouting(state, { routes: [] }), ['Disconnected Renoise.exe Out 1 → Mon L']);
    assert.deepEqual(describeRouting(state, { routes: state.configuredRoutes }), []);
});

test('MIDI changes name their ports', () => {
    const before = { ports: [{ id: 'k', name: 'KeyStep' }, { id: 'r', name: 'Renoise' }], configuration: { routes: [{ id: '1', source: 'k', destination: 'r' }] } };
    assert.deepEqual(describeMidi(before, { routes: [] }), ['MIDI disconnected KeyStep → Renoise']);
    assert.deepEqual(describeMidi(before, { routes: [{ id: '1', source: 'k', destination: 'r', enabled: false }] }), ['MIDI changed KeyStep → Renoise']);
    assert.equal(settings({ bus: 'headphoneA', valueDb: -6, nested: {} }), 'bus headphoneA, valueDb -6');
});

test('entries reach the listener and the file, which rotates', async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'changes-'));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const file = path.join(folder, 'logs', 'changes.log');
    const seen = [];
    const log = createChangeLog({ file, onEntry: entry => seen.push(entry.message) });
    log.writeAll('Léa', ['one', 'two', 'three'], 2);
    await log.settled();
    assert.deepEqual(seen, ['Léa: one', 'Léa: two', 'Léa: 1 more changes in the same operation']);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3);
    fs.writeFileSync(file, 'x'.repeat(1024 * 1024 + 1));
    await log.write('info', 'after');
    assert.equal(fs.statSync(`${file}.1`).size, 1024 * 1024 + 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).message, 'after');
});
