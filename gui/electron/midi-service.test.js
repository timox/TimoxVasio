const test = require('node:test');
const assert = require('node:assert/strict');
const { recover, confirmStopModule } = require('./midi-service');

function fixture(code, midi = {}) {
    const calls = [];
    const client = {
        async updateMidi(section, body) { calls.push([section, body]); },
        async getDrivers() { return { midiModule: 'running' }; },
        async getMidi() { return { available: true, ports: [{ online: true, endpointId: 'timox-bridge' }], ...midi }; }
    };
    async function helper() {
        calls.push('MidiSrv');
        if (code) throw Object.assign(new Error(), { code });
    }
    return { client, calls, run: () => recover(client, true, helper, async () => {}) };
}

test('stop companion, restart service once and restore companion after UAC approval or cancellation', async () => {
    for (const code of [0, 1223]) {
        const { run, calls } = fixture(code);
        if (code) await assert.rejects(run, /cancelled.*restored/);
        else await run();
        assert.deepEqual(calls, [['module/stop', { stop: true }], 'MidiSrv', ['module/restart', { restart: true }]]);
    }
});

test('stop failure leaves the Windows service alone', async () => {
    const { client, run, calls } = fixture();
    client.updateMidi = async () => { throw new Error('stop failed'); };
    await assert.rejects(run, /stop failed/);
    assert.deepEqual(calls, []);
});

test('declining force never retries service control', async () => {
    const { client, run, calls } = fixture(995);
    client.updateMidi = async section => { if (section === 'module/restart') throw new Error('STOP_PENDING'); };
    await assert.rejects(run, /Force declined.*STOP_PENDING/);
    assert.deepEqual(calls, ['MidiSrv']);
});

test('service running is insufficient if startup stalls, the port is missing or enabled routes are inactive', async () => {
    const { client, run } = fixture();
    client.getDrivers = async () => ({ midiModule: 'starting', midiDetail: 'CreateVirtualDevice' });
    await assert.rejects(run, /starting.*CreateVirtualDevice/);
    await assert.rejects(fixture(0, { ports: [] }).run, /virtual device unavailable/);
    const configuration = { routes: [{ id: 'a' }, { id: 'b', enabled: false }] };
    await assert.rejects(fixture(0, { configuration, routes: [] }).run, /Inactive routes · 1/);
    await fixture(0, { configuration, routes: [{ id: 'a', active: true }] }).run();
});

test('pending service error shows its PID without the stopped companion PID or stale SDK stage', async () => {
    const { client, run } = fixture(6);
    client.updateMidi = async section => {
        if (section === 'module/restart')
            throw new Error('Cannot reconnect · PID 0 · CreateVirtualDevice · MidiSrv STOP_PENDING (PID 8848, Win32 0)');
    };
    await assert.rejects(run, { message: 'Could not verify the MIDI service process. No forced stop.\nMidiSrv STOP_PENDING (PID 8848, Win32 0)' });
});

test('cancelling the force warning leaves MIDI untouched', async () => {
    assert.equal(await confirmStopModule(() => assert.fail('unexpected client'), options => {
        assert.equal(options.defaultId, 0);
        assert.equal(options.cancelId, 0);
        assert.match(options.detail, /force it to exit/);
        return { response: 0 };
    }), false);
});

test('confirmed stop leaves the module stopped without touching MidiSrv', async () => {
    const calls = [];
    const client = { updateMidi(...args) { calls.push(args); return { status: 'stopped' }; } };
    assert.equal(await confirmStopModule(() => client, () => ({ response: 1 })), true);
    assert.deepEqual(calls, [['module/stop', { stop: true }]]);
    await assert.rejects(confirmStopModule(() => ({ updateMidi: () => ({ status: 'starting' }) }),
        () => ({ response: 1 })), /Could not confirm/);
});
