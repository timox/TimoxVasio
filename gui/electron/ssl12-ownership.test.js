const assert = require('node:assert/strict');
const test = require('node:test');
const { createSsl12Ownership } = require('./ssl12-ownership');

test('SSL 12 and SSL 360 ownership remains mutually exclusive', async () => {
    let enabled = false;
    let processes = ['SSL360Core.exe'];
    let confirm = false;
    const calls = [];
    const ownership = createSsl12Ownership({
        getSsl12State: async () => ({ status: 200, body: { enabled } }),
        enableSsl12: async value => { enabled = value; },
        confirmStop: async () => confirm,
        log: async () => {},
        runProcesses: async action => {
            if (action) calls.push(action);
            if (action === 'stop') processes = [];
            if (action === 'start') processes = ['SSL360Gui.exe', 'SSL360Core.exe'];
            return { processes, started: action === 'start', events: [] };
        }
    });

    await assert.rejects(ownership.setEnabled(true), /Check for/);
    await ownership.check();
    await assert.rejects(ownership.setEnabled(true), /Stop SSL 360/);
    const cancelled = await ownership.setSsl360Running('stop');
    assert.equal(cancelled.canceled, true);
    assert.deepEqual(calls, []);
    confirm = true;
    await ownership.setSsl360Running('stop');
    await ownership.setEnabled(true);
    await assert.rejects(ownership.setSsl360Running('start'), /Disable SSL 12/);
    assert.deepEqual(calls, ['stop']);
    await ownership.setEnabled(false);
    assert.equal((await ownership.setSsl360Running('start')).started, true);
    assert.deepEqual(calls, ['stop', 'start']);
});
