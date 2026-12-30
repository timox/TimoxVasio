const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { linkPlayerRevision } = require('../artifacts.lock.json');

function verifyLinkPlayer(resources) {
    const root = path.join(resources, 'link-player');
    const manifest = path.join(root, 'build.json');
    const info = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (info.linkPlayer?.version !== 1 || info.commit !== linkPlayerRevision ||
        typeof info.executable !== 'string' || path.basename(info.executable) !== info.executable ||
        !info.executable.endsWith('.exe') || !info.linkPlayer.files?.[info.executable])
        throw new Error('Incompatible SCMixer player package');
    for (const [file, expected] of Object.entries(info.linkPlayer.files)) {
        if (path.basename(file) !== file) throw new Error('Shared player receipt contains a nonlocal binary path');
        const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
        if (actual !== expected) throw new Error('Shared player binary differs from its build receipt: ' + file);
    }
    const executable = path.join(root, info.executable);
    const stat = fs.statSync(executable);
    const sha256 = info.linkPlayer.files[info.executable];
    if (!stat.isFile()) throw new Error('Shared player executable is not a file');
    return { executable, sha256, modifiedAtUtc: stat.mtime.toISOString(), revision: info.commit };
}

async function openSharedLinkPlayer(resources, launch = spawn) {
    let receipt;
    try {
        receipt = verifyLinkPlayer(resources);
    } catch (error) {
        console.error('SCMixer verification failed', error);
        throw new Error('Lecteur absent ou endommagé. Réinstallez TimoxVasio.');
    }
    const { executable } = receipt;
    const root = path.dirname(executable);
    return new Promise((resolve, reject) => {
        const child = launch(executable, ['--beat-grid'], { cwd: root, detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('spawn', () => {
            child.unref();
            resolve(receipt);
        });
    });
}
module.exports = { openSharedLinkPlayer, verifyLinkPlayer };
