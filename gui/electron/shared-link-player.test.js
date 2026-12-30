const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { openSharedLinkPlayer } = require('./shared-link-player');

test('opens the exact receipted shared player and rejects a changed executable', async () => {
    const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-link-player-'));
    const root = path.join(resources, 'link-player');
    try {
        fs.mkdirSync(root);
        await assert.rejects(openSharedLinkPlayer(resources), /Lecteur absent/);
        const executable = path.join(root, 'player.exe'), manifest = path.join(root, 'build.json');
        fs.writeFileSync(executable, 'test executable');
        const sha256 = crypto.createHash('sha256').update('test executable').digest('hex');
        fs.writeFileSync(manifest, JSON.stringify({ executable: 'player.exe', commit: require('../artifacts.lock.json').linkPlayerRevision,
            linkPlayer: { version: 1, files: { 'player.exe': sha256 } } }));
        let calls = 0;
        const launch = (file, args, options) => {
            calls++;
            assert.equal(file, executable);assert.deepEqual(args, ['--beat-grid']);assert.equal(options.cwd, root);
            const child = Object.assign(new EventEmitter(), { unref() {} });
            queueMicrotask(() => child.emit('spawn'));return child;
        };
        const receipt = await openSharedLinkPlayer(resources, launch);
        assert.equal(receipt.sha256, sha256);assert.ok(receipt.modifiedAtUtc);
        fs.writeFileSync(executable, 'changed');
        await assert.rejects(openSharedLinkPlayer(resources, launch), /endommagé/);
        assert.equal(calls, 1);
    } finally { fs.rmSync(resources, { recursive: true, force: true }); }
});
