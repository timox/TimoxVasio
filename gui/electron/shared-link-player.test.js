const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { openSharedLinkPlayer } = require('./shared-link-player');

test('opens the exact receipted shared player and rejects a changed executable', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-link-player-'));
    try {
        const executable = path.join(root, 'player.exe'), manifest = path.join(root, 'build.json');
        fs.writeFileSync(executable, 'test executable');
        const sha256 = crypto.createHash('sha256').update('test executable').digest('hex');
        fs.writeFileSync(manifest, JSON.stringify({ executable: 'player.exe', commit: 'a'.repeat(40),
            linkPlayer: { version: 1, files: { 'player.exe': sha256 } } }));
        let calls = 0;
        const launch = (file, args, options) => {
            calls++;
            assert.equal(file, executable);assert.deepEqual(args, ['--beat-grid']);assert.equal(options.cwd, root);
            const child = Object.assign(new EventEmitter(), { unref() {} });
            queueMicrotask(() => child.emit('spawn'));return child;
        };
        const receipt = await openSharedLinkPlayer(manifest, launch);
        assert.equal(receipt.sha256, sha256);assert.ok(receipt.modifiedAtUtc);
        fs.writeFileSync(executable, 'changed');
        await assert.rejects(openSharedLinkPlayer(manifest, launch), /differs from its build receipt/);
        assert.equal(calls, 1);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
