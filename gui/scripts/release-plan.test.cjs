const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { components, decide, targetVersion, componentUpdate, publishedVersion, olderDebian, reusedAssets } = require('../../scripts/release-plan.cjs');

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
    assert.deepEqual(components.map(component => publishedVersion(release, component)), ['1.2.9', '1.3.0', null, '0.1.0-alpha.3', null]);
});

test('each component has its sources, its version and its line in the form', () => {
    for (const component of components) {
        assert.match(component.version(), /^\d+\.\d+\.\d+/);
        for (const source of component.paths.filter(name => !name.startsWith(':')))
            assert.ok(fs.existsSync(path.join(__dirname, '../..', source)), source);
    }
    const form = fs.readFileSync(workflow, 'utf8').replace(/\r\n/g, '\n');
    for (const id of ['preview', 'sdk_version', 'link_version', ...components.map(c => c.id)])
        assert.ok(form.includes(`\n      ${id}:\n`));
    for (const component of components) {
        const field = form.split('\n      ' + component.id + ':\n')[1].split(/\n      (?=\S)/)[0];
        assert.match(field, /type: choice/);
        assert.match(field, /options: \[automatique, régénérer, reprendre\]/);
    }
    assert.doesNotMatch(form, /publié :/);
});

test('SDK input applies to both platforms and rejects conflicting reuse or downgrades', () => {
    assert.equal(targetVersion('', '1.4.0', '1.4.0', 'automatique'), '1.4.0');
    assert.equal(targetVersion('1.10.0', '1.9.0', '1.9.0', 'automatique'), '1.10.0');
    assert.throws(() => targetVersion('1.4.1', '1.4.0', '1.4.0', 'reprendre'), /automatique/);
    assert.throws(() => targetVersion('1.4.0', '1.4.0', '1.4.1', 'régénérer'), /antérieure/);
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
        const update = componentUpdate(['sdk_windows', 'sdk_linux'], '', '1.4.9', shared, (tag, paths) => {
            assert.equal(tag, shared.tag);
            return changed.some(id => components.find(c => c.id === id).paths === paths);
        });
        assert.equal(update, '1.4.10');
        for (const component of components.filter(c => c.id.startsWith('sdk_'))) {
            const published = publishedVersion(shared, component);
            const source = targetVersion(update, '1.4.9', published, 'automatique');
            assert.deepEqual(decide({ source, published, changed: changed.includes(component.id), choice: 'automatique' }),
                { build: true, version: '1.4.10' });
        }
        assert.throws(() => targetVersion(update, '1.4.9', '1.4.9', 'reprendre'), /automatique/);
    }
});

test('no automatic change for unchanged sources, a first release, retries or explicit versions', () => {
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '', '1.4.9', shared, () => false), '');
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '', '1.4.9', null, assert.fail), '');
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '', '1.4.10', shared, assert.fail), '');
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '1.5.0', '1.4.9', shared, assert.fail), '1.5.0');
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '1.4.9', '1.4.9', shared, assert.fail), '1.4.9');
    assert.equal(componentUpdate(['sdk_windows', 'sdk_linux'], '', '1.3.0', release, () => true), '1.3.1');
});

test('the non-preview revision step writes the planned SDK version before both builds', () => {
    const form = fs.readFileSync(workflow, 'utf8');
    const revision = form.split('id: revision')[1].split('  pwar:')[0];
    assert.ok(revision.includes('if: ${{ !inputs.preview }}'));
    assert.ok(revision.includes('SDK_VERSION: ${{ steps.plan.outputs.sdk_version }}'));
    assert.ok(revision.includes('node scripts/sdk-version.cjs "$SDK_VERSION"'));
});

test('Link uses the common version plan and increments its patch only for changed published code', () => {
    const component = components.find(c => c.id === 'link_linux');
    const published = { tag: 'v1.18.11', assets: ['timox-link_0.1.0_amd64.deb'] };
    assert.equal(componentUpdate(['link_linux'], '', '0.1.0', published, (tag, paths) => {
        assert.equal(paths, component.paths); return true;
    }), '0.1.1');
    assert.equal(componentUpdate(['link_linux'], '', '0.1.1', published, assert.fail), '');
    assert.equal(componentUpdate(['link_linux'], '0.2.0', '0.1.0', published, assert.fail), '0.2.0');
    assert.throws(() => decide({ label: 'Link', source: '0.1.0', published: null, changed: false, choice: 'true' }), /choix/);
});

test('Link Debian ordering accepts the final version after the former beta and refuses a downgrade',
    { skip: process.platform === 'win32' }, () => {
        assert.equal(targetVersion('', '0.1.0', '0.1.0~beta1+gitabc', 'automatique', 'Link', olderDebian), '0.1.0');
        assert.throws(() => targetVersion('0.1.0', '0.2.0', '0.2.0', 'régénérer', 'Link', olderDebian), /antérieure/);
        assert.throws(() => targetVersion('0.2.0', '0.1.0', '0.1.0', 'reprendre', 'Link', olderDebian), /automatique/);
    });

test('a reused Link package always carries its corresponding source and provenance', () => {
    const component = components.find(c => c.id === 'link_linux');
    const assets = ['timox-link_0.1.0_amd64.deb', 'Timox-Link-sources-0.1.0-abc.tar.gz',
        'Timox-Link-README.md', 'Timox-Link-SOURCE.txt'];
    assert.deepEqual(reusedAssets({ assets }, component).sort(), assets.slice().sort());
    for (const missing of assets.slice(1))
        assert.throws(() => reusedAssets({ assets: assets.filter(name => name !== missing) }, component), /Link/);
    assert.throws(() => reusedAssets({ assets: [...assets, 'Timox-Link-sources-other.tar.gz'] }, component), /archive/);
});
