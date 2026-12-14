const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('engine process keeps running when its launcher exits', async () => {
    const helper = path.join(__dirname, 'engine-process');
    const parentScript = `
        const { launchEngine, releaseEngine } = require(${JSON.stringify(helper)});
        const child = launchEngine(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], process.cwd());
        child.once('spawn', () => {
            process.stdout.write(String(child.pid) + '\\n');
            releaseEngine(child);
        });
        child.once('error', error => { console.error(error); process.exitCode = 1; });
    `;
    const parent = spawn(process.execPath, ['-e', parentScript], {
        cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    parent.stdout.on('data', data => { stdout += data; });
    parent.stderr.on('data', data => { stderr += data; });
    const exitCode = await new Promise(resolve => parent.once('close', resolve));
    assert.equal(exitCode, 0, stderr);
    const pid = Number(stdout.trim());
    assert.ok(Number.isInteger(pid) && pid > 0, `Missing child PID: ${stdout}`);
    try {
        assert.doesNotThrow(() => process.kill(pid, 0), 'engine exited with its launcher');
    } finally {
        process.kill(pid);
    }
});

test('killEngine stops every engine by image name and reports success', async () => {
    const { EventEmitter } = require('node:events');
    const { killEngine } = require('./engine-process');
    let call;
    const run = (command, args, options) => {
        call = { command, args, options };
        const child = new EventEmitter();
        setImmediate(() => child.emit('exit', 0));
        return child;
    };
    assert.equal(await killEngine(run), true);
    assert.equal(call.command, 'taskkill');
    assert.deepEqual(call.args, ['/IM', 'TimoxVirtualAsioEngine.exe', '/F']);
    assert.equal(call.options.windowsHide, true);
    const failing = () => { const child = new EventEmitter(); setImmediate(() => child.emit('error', new Error('no taskkill'))); return child; };
    assert.equal(await killEngine(failing), false);
});
