const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const extract = require('extract-zip');
const { exportLogs } = require('./export-logs');

test('exports current and rotated logs, preserves subfolders and excludes settings and recordings', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-logs-'));
    t.after(() => fs.rm(root, { force: true, recursive: true }));
    const destination = path.join(root, 'rapport.zip');
    await assert.rejects(exportLogs(root, destination), /No TimoxVasio logs/);
    await fs.mkdir(path.join(root, 'midi'));
    const logs = ['engine.log', 'engine.log.1', 'midi/engine.log', 'ssl360.log'];
    for (const name of [...logs, 'settings.json', 'recording.wav'])
        await fs.writeFile(path.join(root, name), name);
    await assert.rejects(exportLogs(root, path.join(root, 'engine.log')), /zip/);
    assert.deepEqual(await exportLogs(root, destination), { count: 4, path: destination });
    const output = path.join(root, 'unpacked');
    await extract(destination, { dir: output });
    for (const name of logs) assert.equal(await fs.readFile(path.join(output, name), 'utf8'), name);
    assert.deepEqual((await fs.readdir(output)).sort(), ['engine.log', 'engine.log.1', 'midi', 'ssl360.log']);
});
