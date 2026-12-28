const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { components, decide, targetSdk, sdkUpdate, publishedVersion } = require('../../scripts/release-plan.cjs');

const { sdkVersion, setSdkVersion } = require('../../scripts/sdk-version.cjs');
const workflow = path.join(__dirname, '../../.github/workflows/release-installer.yml');
const release = { tag: 'v1.16.4', assets: ['SHA256SUMS.txt', 'TimoxVasio-1.16.4-Setup.exe', 'TimoxVasio-Driver-1.2.9.zip',
    'TimoxVasio-SDK-1.3.0-win-x64.zip', 'timoxvasio-pwar_0.1.0-alpha.3_amd64.deb'] };

test('a component is rebuilt only when its version changes', () => {
    const base = { label: 'SDK', source: '1.4.0', changed: false, choice: 'automatique' };
    assert.deepEqual(decide({ ...base, published: '1.4.0' }), { build: false, version: '1.4.0' });
    assert.deepEqual(decide({ ...base, published: '1.3.0' }), { build: true, version: '1.4.0' });
    assert.deepEqual(decide({ ...base, published: null }), { build: true, version: '1.4.0' });
    assert.deepEqual(decide({ ...base, published: '1.4.0', choice: 'régénérer' }), { build: true, version: '1.4.0' });
    assert.deepEqual(decide({ ...base, published: '1.3.0', choice: 'reprendre' }), { build: false, version: '1.3.0' });
    assert.throws(() => decide({ ...base, published: null, choice: 'reprendre' }), /aucune version à reprendre/);
});

test('changed code never ships under a version already delivered', () => {
    for (const choice of ['automatique', 'régénérer', 'reprendre'])
        assert.throws(() => decide({ label: 'SDK', source: '1.4.0', published: '1.4.0', changed: true, choice }), /Augmente son numéro/);
});

test('versions come from the names of the published files', () => {
    assert.deepEqual(components.map(component => publishedVersion(release, component)), ['1.2.9', '1.3.0', null, '0.1.0-alpha.3']);
});

test('each component has its sources, its version and its line in the form', () => {
    for (const component of components) {
        assert.match(component.version(), /^\d+\.\d+\.\d+/);
        for (const source of component.paths.filter(name => !name.startsWith(':')))
            assert.ok(fs.existsSync(path.join(__dirname, '../..', source)), source);
    }
    const form = fs.readFileSync(workflow, 'utf8').replace(/\r\n/g, '\n');
    for (const id of ['preview', 'sdk_version', ...components.map(c => c.id)])
        assert.ok(form.includes(`\n      ${id}:\n`));
    assert.doesNotMatch(form, /publié :/);
});

test('SDK input applies to both platforms and rejects conflicting reuse or downgrades', () => {
    assert.equal(targetSdk('', '1.4.0', '1.4.0', 'automatique'), '1.4.0');
    assert.equal(targetSdk('1.10.0', '1.9.0', '1.9.0', 'automatique'), '1.10.0');
    assert.throws(() => targetSdk('1.4.1', '1.4.0', '1.4.0', 'reprendre'), /automatique/);
    assert.throws(() => targetSdk('1.4.0', '1.4.0', '1.4.1', 'régénérer'), /antérieure/);
});

test('SDK update changes only the CMake project version', () => {
    const text = 'project(TimoxVasioClient VERSION 1.4.0 LANGUAGES CXX)\n# 1.4.0';
    const result = setSdkVersion(text, '1.4.1');
    assert.equal(result, text.replace('1.4.0', '1.4.1'));
    assert.equal(sdkVersion(result), '1.4.1');
    for (const bad of ['1.4', '01.4.0', '1.4.1-alpha.1', '1.4.1)'])
        assert.throws(() => setSdkVersion(text, bad), /X.Y.Z/);
});

test('every file shipped in the Windows SDK counts as its source', () => {
    const script = fs.readFileSync(path.join(__dirname, '../../scripts/package-client-sdk.cmake'), 'utf8');
    const shipped = /git archive [^\n]+\n([\s\S]*?)WORKING_DIRECTORY/.exec(script)[1].trim().split(/\s+/);
    const { paths } = components.find(component => component.id === 'sdk_windows');
    const missing = shipped.filter(name => name !== 'LICENSE' && !name.endsWith('.md') && !paths.some(source => name === source || name.startsWith(`${source}/`)));
    assert.ok(shipped.length > 10);
    assert.deepEqual(missing, []);
});

const shared = { tag: 'v1.17.2', assets: ['TimoxVasio-SDK-1.4.9-win-x64.zip', 'timoxvasio-sdk_1.4.9_amd64.deb'] };

test('a change on either or both platforms increments the shared patch once', () => {
    for (const changed of [['sdk_windows'], ['sdk_linux'], ['sdk_windows', 'sdk_linux']]) {
        const update = sdkUpdate('', '1.4.9', shared, (tag, paths) => {
            assert.equal(tag, shared.tag);
            return changed.some(id => components.find(c => c.id === id).paths === paths);
        });
        assert.equal(update, '1.4.10');
        for (const component of components.filter(c => c.id.startsWith('sdk_'))) {
            const published = publishedVersion(shared, component);
            const source = targetSdk(update, '1.4.9', published, 'automatique');
            assert.deepEqual(decide({ source, published, changed: changed.includes(component.id), choice: 'automatique' }),
                { build: true, version: '1.4.10' });
        }
        assert.throws(() => targetSdk(update, '1.4.9', '1.4.9', 'reprendre'), /automatique/);
    }
});

test('no automatic change for unchanged sources, a first release, retries or explicit versions', () => {
    assert.equal(sdkUpdate('', '1.4.9', shared, () => false), '');
    assert.equal(sdkUpdate('', '1.4.9', null, assert.fail), '');
    assert.equal(sdkUpdate('', '1.4.10', shared, assert.fail), '');
    assert.equal(sdkUpdate('1.5.0', '1.4.9', shared, assert.fail), '1.5.0');
    assert.equal(sdkUpdate('1.4.9', '1.4.9', shared, assert.fail), '1.4.9');
    assert.equal(sdkUpdate('', '1.3.0', release, () => true), '1.3.1');
});

test('the non-preview revision step writes the planned SDK version before both builds', () => {
    const form = fs.readFileSync(workflow, 'utf8');
    const revision = form.split('id: revision')[1].split('  pwar:')[0];
    assert.ok(revision.includes('if: ${{ !inputs.preview }}'));
    assert.ok(revision.includes('SDK_VERSION: ${{ steps.plan.outputs.sdk_version }}'));
    assert.ok(revision.includes('node scripts/sdk-version.cjs "$SDK_VERSION"'));
});
