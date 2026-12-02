const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { writeSsl360Log, readSsl360Log } = require('./ssl360-processes');

test('SSL 360 action logs survive refresh and include a failed process stop', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-ssl360-log-'));
    t.after(() => fs.rm(root, { force: true, recursive: true }));
    const log = path.join(root, 'logs', 'ssl360.log');
    assert.deepEqual(await readSsl360Log(log, 10), []);
    await writeSsl360Log(log, 'info', 'Stop requested');
    await fs.appendFile(log, 'broken record\n');
    await writeSsl360Log(log, 'warning', 'SSL360Core.exe (PID 42): Access is denied');
    const entries = await readSsl360Log(log, 2);
    assert.deepEqual(entries.map(({ level, component, message }) => [level, component, message]), [
        ['info', 'ssl360', 'Stop requested'],
        ['warning', 'ssl360', 'SSL360Core.exe (PID 42): Access is denied']
    ]);
    assert.deepEqual(await readSsl360Log(log, 1), [entries[1]]);
});
