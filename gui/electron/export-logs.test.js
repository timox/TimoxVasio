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

test('MIDI diagnostic works without the companion, console or existing logs', async t => {
    const { diagnoseMidi } = require('./midi-diagnostic');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-midi-'));
    t.after(() => fs.rm(root, { force: true, recursive: true }));
    const client = { getDrivers: async () => ({ midiModule: 'starting', midiDetail: 'Creating the Windows MIDI session' }) };
    const report = await diagnoseMidi(client, root, root, async () => ({ stdout: 'TYPE : 10 WIN32_OWN_PROCESS\r\nSTATE : 4 RUNNING\r\n' }));
    assert.match(report, /MidiSrv\) · Running/);
    assert.match(report, /Creating the Windows MIDI session/);
    assert.match(report, /TimoxMidiModule.exe · Missing/);
    const destination = path.join(root, 'report.zip');
    await exportLogs(root, destination, report);
    await extract(destination, { dir: root });
    assert.equal(await fs.readFile(path.join(root, 'midi-diagnostic.txt'), 'utf8'), report);
    const offline = await diagnoseMidi(null, root, root, async () => { throw Object.assign(new Error(), {code: 1060}); });
    assert.match(offline, /Engine disconnected/);
    assert.match(offline, /MidiSrv\) · Not installed/);
});

test('WASAPI export keeps individual instances across devices and retains rows with no live process', async t => {
    const { formatSessions } = require('./wasapi-diagnostic');
    const app = { application: 'firefox.exe', pid: 7, direction: 'Render', device: 'KT USB Audio' };
    const report = formatSessions({ sessions: [
        { ...app, state: 'Inactive', id: 'a1' },
        { ...app, state: 'Active', id: 'a2', shared: true },
        { ...app, state: 'Expired', application: '', pid: 0, direction: 'Capture', device: 'Microphone', id: 'a3' }
    ], error: 'Another endpoint failed' });
    assert.match(report, /firefox.exe · Inactive · Render · KT USB Audio · PID 7 · Session a1/);
    assert.match(report, /Active · Render · KT USB Audio · Creator PID 7 · Session a2/);
    assert.match(report, /Process unavailable · Expired · Capture · Microphone · PID unavailable · Session a3/);
    assert.match(report, /Incomplete snapshot/);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-wasapi-'));
    t.after(() => fs.rm(root, { force: true, recursive: true }));
    const destination = path.join(root, 'report.zip');
    await exportLogs(root, destination, null, report);
    await extract(destination, { dir: root });
    assert.equal(await fs.readFile(path.join(root, 'wasapi-sessions.txt'), 'utf8'), report);
});
