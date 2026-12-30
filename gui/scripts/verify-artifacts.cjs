const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const required = [
    'artifacts/driver/TimoxVasio.dll',
    'artifacts/backend/TimoxVirtualAsioEngine.exe',
    'artifacts/backend/PwarAsioClient.exe',
    'artifacts/backend/TimoxSsl12Module.exe'
];
const optionalRuntime = [
    'artifacts/backend/TimoxMidiModule.exe',
    'artifacts/backend/Windows.Devices.Midi2.dll',
    'artifacts/backend/Windows.Devices.Midi2.pri'
];
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function verify(root, packaged = false) {
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'), 'utf8'));
    if (lock.release) {
        require('./release-metadata.cjs').checkEngine(root, lock);
        require('./release-metadata.cjs').checkPwar(root, lock);
    }
    const link = lock.artifacts.find(item => item.component === 'link-audio');
    if (lock.release && (link?.path !== 'artifacts/backend/TimoxLinkClient.exe' ||
        link.revision !== lock.release.engine.revision)) throw new Error('Missing or incompatible Link Audio client');
    const moduleInfo = lock.release?.midiModule;
    const midi = lock.artifacts.find(item => item.component === 'midi');
    if (lock.release && (!moduleInfo?.optional || moduleInfo.defaultSelected !== false || moduleInfo.protocol !== 1 ||
        !lock.release.engine.windowsMidiServices || moduleInfo.version !== lock.release.engine.version ||
        moduleInfo.revision !== lock.release.engine.revision || midi?.revision !== moduleInfo.revision ||
        midi.path !== optionalRuntime[0] || moduleInfo.executable !== path.basename(midi.path)))
        throw new Error('Missing or incompatible optional MIDI module');
    for (const name of [...required, ...(lock.release ? [...optionalRuntime, link.path] : [])]) {
        const item = lock.artifacts.find(entry => entry.path === name);
        if (!item?.revision || !/^[a-f0-9]{64}$/.test(item.sha256 || '')) throw new Error(`Unpinned artifact: ${name}`);
        const file = path.join(root, name);
        if (hash(file) !== item.sha256) throw new Error(`Artifact hash mismatch: ${name}`);
        if (packaged && name.startsWith('artifacts/backend/')) {
            const packagedPath = path.join(root, 'dist/win-unpacked/resources/backend', path.basename(name));
            if (optionalRuntime.includes(name)) {
                if (fs.existsSync(packagedPath) || fs.existsSync(path.join(path.dirname(packagedPath), 'midi', path.basename(name))))
                    throw new Error('MIDI payload must only be installed by the optional NSIS section');
            } else if (path.basename(name) === 'PwarAsioClient.exe') {
                if (fs.existsSync(packagedPath)) throw new Error('Unconditional PWAR payload must not appear in the unpacked application');
            } else if (path.basename(name) !== 'TimoxSsl12Module.exe' && hash(packagedPath) !== item.sha256) {
                throw new Error(`Packaged artifact hash mismatch: ${name}`);
            }
        }
    }
    for (const item of lock.thirdParty || []) {
        if (!/^[a-f0-9]{64}$/.test(item.sha256 || '') || /^0+$/.test(item.sha256)) throw new Error(`Unpinned third-party installer: ${item.path}`);
        if (hash(path.join(root, item.path)) !== item.sha256) throw new Error(`Third-party installer hash mismatch: ${item.path}`);
        if (!fs.existsSync(path.join(root, item.licenseFile || ''))) throw new Error(`Missing third-party licence: ${item.component}`);
    }
    for (const name of ['api/openapi-v1.json', 'api/schemas/api-v1.json']) {
        const item = lock.schemas?.find(entry => entry.path === name);
        if (!/^[a-f0-9]{64}$/.test(item?.sha256 || '')) throw new Error(`Unpinned schema: ${name}`);
        if (hash(path.join(root, item.path)) !== item.sha256) throw new Error(`Schema hash mismatch: ${item.path}`);
        if (packaged && hash(path.join(root, 'dist/win-unpacked/resources/backend', item.path.slice(4))) !== item.sha256)
            throw new Error(`Packaged schema hash mismatch: ${item.path}`);
    }
    if (packaged && lock.release) {
        require('../electron/shared-link-player').verifyLinkPlayer(path.join(root, 'dist/win-unpacked/resources'));
        for (const [source, target] of [
            ['native/build/Release/TimoxWindows.exe', 'dist/win-unpacked/resources/TimoxWindows.exe'],
            ['artifacts/backend/engine-build.json', 'dist/win-unpacked/resources/backend/engine-build.json'],
            ['artifacts/backend/pwar-build.json', 'dist/win-unpacked/resources/backend/pwar-build.json'],
            ['build/release-manifest.json', 'dist/win-unpacked/resources/release-manifest.json']
        ]) {
            if (hash(path.join(root, source)) !== hash(path.join(root, target)))
                throw new Error(`Packaged release metadata mismatch: ${target}`);
        }
    }
}
module.exports = { verify };
if (require.main === module) {
    const root = path.resolve(__dirname, '..');
    require('./release-metadata.cjs').checkSource(root, JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'))));
    verify(path.resolve(__dirname, '..'), process.argv.includes('--packaged'));
    console.log('Pinned engine, PWAR and API artifacts verified.');
}
