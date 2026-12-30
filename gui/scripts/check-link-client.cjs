// Exercise the packaged engine API in the isolated installer CI account.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { ApiClient } = require('../electron/api-client');
const { launchEngine } = require('../electron/engine-process');
async function check(executable) {
    const child = launchEngine(executable, [], path.dirname(executable));
    const ended = new Promise(resolve => child.once('exit', resolve));
    let failure;
    try {
        const port = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Packaged engine API startup deadline exceeded')), 15000);
            const lines = createInterface({ input: child.stdout });
            lines.on('line', line => {
                if (!line.startsWith('{')) return;
                try {
                    const message = JSON.parse(line);
                    if (message.event === 'api.ready' && Number.isInteger(message.port)) {
                        clearTimeout(timer); lines.close(); resolve(message.port);
                    }
                } catch (error) { clearTimeout(timer); reject(error); }
            });
            child.once('error', error => { clearTimeout(timer); reject(error); });
            child.once('exit', code => { clearTimeout(timer); reject(new Error('Packaged engine exited: ' + code)); });
            child.stderr.on('data', data => process.stderr.write(data));
        });
        const client = new ApiClient({ baseUrl: `http://127.0.0.1:${port}`, webSocketUrl: 'ws://unused', WebSocket });
        const initial = await client.getLinkAudio();
        assert.equal(initial.audio, null);
        const open = await client.setLinkAudio({ op: 'open', frames: 256, revision: initial.audioRevision });
        assert.ok(open.audio.pid > 0);
        assert.equal(open.audio.frames, 256);
        assert.equal(open.session.quantum, 4);
        assert.ok(Number(open.session.nextQuantumAtUs) > Number(open.session.observedAtUs));
        const state = await client.getLinkAudio();
        assert.equal(state.audioRevision, open.audioRevision);
        const closed = await client.setLinkAudio({ op: 'close', revision: state.audioRevision });
        assert.equal(closed.audio, null);
    } catch (error) { failure = error; }
    try {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        let timer;
        try { await Promise.race([ended, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Owned test engine cleanup deadline exceeded')), 5000); })]); }
        finally { clearTimeout(timer); }
    } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    if (failure) throw failure;
}
check(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
