const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { checkSource, checkEngine, checkPwar, writeManifest } = require('./release-metadata.cjs');
const { execFileSync } = require('node:child_process');
test('release packaging rejects incompatible engine/PWAR versions, pins, receipts and binaries', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'timox-release-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const lock = structuredClone(require('../artifacts.lock.json'));
    lock.release.ssl12Module = { optional: true, defaultSelected: false };
    const ssl12Fixture = 'fixture SSL 12 module';
    const ssl12Sha256 = crypto.createHash('sha256').update(ssl12Fixture).digest('hex');
    lock.artifacts = lock.artifacts.filter(item => item.component !== 'ssl12');
    lock.artifacts.push({ path: 'artifacts/backend/TimoxSsl12Module.exe', repository: 'timox/TimoxVasio',
        component: 'ssl12', revision: lock.release.engine.revision, sha256: ssl12Sha256 });
    const backend = path.join(root, 'artifacts/backend');
    fs.mkdirSync(backend, { recursive: true });
    fs.mkdirSync(path.join(root, 'artifacts/driver'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', 'artifacts/driver/TimoxVasio.dll'), path.join(root, 'artifacts/driver/TimoxVasio.dll'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: lock.release.guiVersion }));
    for (const item of lock.schemas) {
        fs.mkdirSync(path.dirname(path.join(root, item.path)), { recursive: true });
        fs.copyFileSync(path.join(__dirname, '..', item.path), path.join(root, item.path));
        item.sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, item.path))).digest('hex');
    }
    fs.writeFileSync(path.join(backend, 'TimoxVirtualAsioEngine.exe'), 'fixture engine');
    fs.writeFileSync(path.join(backend, 'TimoxSsl12Module.exe'), ssl12Fixture);
    const engine = lock.artifacts.find(item => item.component === 'engine');
    engine.sha256 = crypto.createHash('sha256').update('fixture engine').digest('hex');
    const pwar = lock.artifacts.find(item => item.component === 'pwar');
    fs.writeFileSync(path.join(backend, 'PwarAsioClient.exe'), 'fixture pwar');
    pwar.revision = lock.release.pwar.revision;
    pwar.sha256 = crypto.createHash('sha256').update('fixture pwar').digest('hex');
    const pwarReceipt = { formatVersion: 1, repository: 'timox/TimoxVasio', component: 'pwar', version: lock.release.pwar.version,
        controlProtocolVersion: 1, revision: pwar.revision, dirty: false, platform: 'windows-x64',
        binaryName: 'PwarAsioClient.exe', binarySha256: pwar.sha256 };
    const writePwar = () => fs.writeFileSync(path.join(backend, 'pwar-build.json'), JSON.stringify(pwarReceipt));
    writePwar();
    const receipt = { formatVersion: 1, repository: 'timox/TimoxVasio', component: 'engine',
        version: lock.release.engine.version, apiVersion: '2.0', revision: engine.revision,
        pwarClientVersion: lock.release.pwar.version, pwarClientRevision: pwar.revision, pwarClientSha256: pwar.sha256,
        dirty: false, windowsMidiServices: lock.release.engine.windowsMidiServices, binarySha256: engine.sha256 };
    const write = () => fs.writeFileSync(path.join(backend, 'engine-build.json'), JSON.stringify(receipt));
    write();
    checkEngine(root, lock);
    checkPwar(root, lock);
    lock.release.engine.windowsMidiServices = false;
    receipt.windowsMidiServices = false;
    write();
    assert.doesNotThrow(() => checkEngine(root, lock));
    const testOnly = lock.release.testOnly;
    lock.release.testOnly = !testOnly;
    assert.throws(() => checkEngine(root, lock), /candidate version\/channel/);
    lock.release.testOnly = testOnly;
    const productVersion = lock.release.productVersion;
    lock.release.productVersion = '0.0.0';
    assert.throws(() => checkSource(root, lock), /candidate version\/channel/);
    lock.release.productVersion = productVersion;
    lock.release.engine.windowsMidiServices = true;
    receipt.windowsMidiServices = true;
    write();
    const git = (...args) => execFileSync('git', ['-C', root, ...args], {encoding:'utf8'}).trim();
    fs.writeFileSync(path.join(root, '.gitignore'), '/build/\n');
    fs.writeFileSync(path.join(root, 'artifacts.lock.json'), JSON.stringify(lock));
    const midi = lock.artifacts.find(item => item.component === 'midi');
    const midiFile = path.join(root, midi.path);
    fs.writeFileSync(midiFile, 'previous MIDI module');
    git('init', '-q'); git('add', '.');
    git('-c', 'user.name=Release test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    assert.equal(writeManifest(root, lock).gui.revision, git('rev-parse', 'HEAD'));
    const driverDefine = () => fs.readFileSync(path.join(root, 'build/driver-sha256.nsh'), 'utf8').trim();
    assert.equal(driverDefine(), `!define TIMOX_DRIVER_SHA256 "${lock.release.driver.sha256}"`);
    fs.writeFileSync(path.join(root, 'artifacts.lock.json'), `${JSON.stringify(lock)}\n`);
    assert.doesNotThrow(() => writeManifest(root, lock));
    fs.writeFileSync(midiFile, 'regenerated MIDI module');
    midi.sha256 = crypto.createHash('sha256').update(fs.readFileSync(midiFile)).digest('hex');
    fs.writeFileSync(path.join(root, 'artifacts.lock.json'), JSON.stringify(lock));
    assert.doesNotThrow(() => writeManifest(root, lock));
    fs.writeFileSync(path.join(root, 'uncommitted.txt'), 'dirty');
    assert.throws(() => writeManifest(root, lock), /Commit GUI changes/);
    fs.unlinkSync(path.join(root, 'uncommitted.txt'));
    const refreshArtifact = (component, relativePath, content, receipt) => {
        const file = path.join(root, relativePath);
        fs.writeFileSync(file, content);
        const item = lock.artifacts.find(entry => entry.component === component);
        item.sha256 = crypto.createHash('sha256').update(content).digest('hex');
        receipt.binarySha256 = item.sha256;
        if (component === 'driver') lock.release.driver.sha256 = item.sha256;
        else fs.writeFileSync(path.join(backend, `${component}-build.json`), JSON.stringify(receipt));
    };
    refreshArtifact('driver', 'artifacts/driver/TimoxVasio.dll', 'regenerated driver', {});
    refreshArtifact('pwar', 'artifacts/backend/PwarAsioClient.exe', 'regenerated pwar', pwarReceipt);
    refreshArtifact('engine', 'artifacts/backend/TimoxVirtualAsioEngine.exe', 'regenerated engine', receipt);
    receipt.pwarClientSha256 = lock.artifacts.find(item => item.component === 'pwar').sha256;
    fs.writeFileSync(path.join(backend, 'engine-build.json'), JSON.stringify(receipt));
    fs.writeFileSync(path.join(root, 'artifacts.lock.json'), `${JSON.stringify(lock)}\n`);
    assert.doesNotThrow(() => writeManifest(root, lock));
    const rebuilt = crypto.createHash('sha256').update('regenerated driver').digest('hex');
    assert.equal(driverDefine(), `!define TIMOX_DRIVER_SHA256 "${rebuilt}"`);
    fs.writeFileSync(path.join(root, 'artifacts/driver/TimoxVasio.dll'), 'substitution');
    assert.throws(() => writeManifest(root, lock), /driver is missing or does not match/);
    fs.writeFileSync(path.join(root, 'artifacts/driver/TimoxVasio.dll'), 'regenerated driver');
    for (const [key, wrong] of Object.entries({version:'1.2.7-test', revision:'0'.repeat(40), dirty:true,
        windowsMidiServices:false, binarySha256:'f'.repeat(64), apiVersion:'1.0', pwarClientSha256:'0'.repeat(64)})) {
        const previous = receipt[key]; receipt[key] = wrong; write();
        assert.throws(() => checkEngine(root, lock), /Engine build does not match/);
        receipt[key] = previous;
    }
    write();
    for (const [key, wrong] of Object.entries({version:'0.0.0', controlProtocolVersion:2,
        revision:'0'.repeat(40), dirty:true, binarySha256:'0'.repeat(64)})) {
        const previous = pwarReceipt[key]; pwarReceipt[key] = wrong; writePwar();
        assert.throws(() => checkPwar(root, lock), /PWAR build does not match/);
        pwarReceipt[key] = previous;
    }
    writePwar();
    fs.writeFileSync(path.join(backend, 'PwarAsioClient.exe'), 'substitution');
    assert.throws(() => checkPwar(root, lock), /PWAR build does not match/);
    fs.writeFileSync(path.join(backend, 'TimoxVirtualAsioEngine.exe'), 'substitution');
    assert.throws(() => checkEngine(root, lock), /Engine build does not match/);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({version:'0.1.0'}));
    assert.throws(() => checkSource(root, lock), /candidate version/);
});
