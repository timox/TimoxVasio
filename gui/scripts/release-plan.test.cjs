const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');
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
    assert.deepEqual(components.map(component => publishedVersion(release, component)), ['1.2.9', '1.3.0', null, '0.1.0-alpha.3', null, null]);
});

test('each component has its sources, its version and its line in the form', () => {
    for (const component of components) {
        assert.match(component.version(), /^\d+\.\d+\.\d+/);
        for (const source of component.paths.filter(name => !name.startsWith(':')))
            assert.ok(fs.existsSync(path.join(__dirname, '../..', source)), source);
    }
    const form = fs.readFileSync(workflow, 'utf8').replace(/\r\n/g, '\n');
    for (const id of ['preview', 'sdk_version', 'link_version', ...components.map(c => c.id.startsWith('link_') ? 'link_clients' : c.id)])
        assert.ok(form.includes(`\n      ${id}:\n`));
    for (const component of components) {
        const field = form.split('\n      ' + (component.id.startsWith('link_') ? 'link_clients' : component.id) + ':\n')[1].split(/\n      (?=\S)/)[0];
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

test('the real revision step commits planned SDK and Link versions before the builds',
    { skip: process.platform === 'win32' }, t => {
        const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'timox-version-step-'));
        t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
        const repository = path.join(temporary, 'source'), remote = path.join(temporary, 'remote.git');
        fs.mkdirSync(path.join(repository, 'scripts'), { recursive: true });
        fs.mkdirSync(path.join(repository, 'sdk/client'), { recursive: true });
        fs.mkdirSync(path.join(repository, 'link-audio'));
        const projectRoot = path.join(__dirname, '../..');
        for (const name of ['sdk-version.cjs', 'component-version.cjs'])
            fs.copyFileSync(path.join(projectRoot, 'scripts', name), path.join(repository, 'scripts', name));
        fs.writeFileSync(path.join(repository, 'sdk/client/CMakeLists.txt'), 'project(TimoxVasioClient VERSION 1.4.0 LANGUAGES CXX)\n');
        fs.writeFileSync(path.join(repository, 'link-audio/VERSION'), '0.1.0\n');
        const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
        git('init', '--initial-branch=main');
        git('add', '.');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture');
        git('init', '--bare', '--initial-branch=main', remote);
        git('remote', 'add', 'origin', remote);
        git('push', '-u', 'origin', 'main');
        const form = fs.readFileSync(workflow, 'utf8').replace(/\r\n/g, '\n');
        const script = form.split('id: revision')[1].split('  pwar:')[0].split('        run: |\n')[1]
            .split('\n').map(line => line.replace(/^          /, '')).join('\n');
        const output = path.join(temporary, 'outputs.txt');
        const result = spawnSync('bash', ['-eu', '-c', script], { cwd: repository, encoding: 'utf8',
            env: { ...process.env, VERSION: '', SDK_VERSION: '1.4.1', LINK_VERSION: '0.2.0',
                GITHUB_REF_TYPE: 'branch', GITHUB_REF: 'refs/heads/main', GITHUB_OUTPUT: output } });
        assert.equal(result.status, 0, result.stderr || result.error?.message);
        const published = (...args) => execFileSync('git', ['--git-dir', remote, ...args], { encoding: 'utf8' }).trim();
        assert.equal(published('show', 'main:link-audio/VERSION'), '0.2.0');
        assert.match(published('show', 'main:sdk/client/CMakeLists.txt'), /VERSION 1\.4\.1 /);
        assert.equal(fs.readFileSync(output, 'utf8').trim(), 'sha=' + published('rev-parse', 'main'));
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
    const windows = components.find(c => c.id === 'link_windows');
    const both = { tag: 'v1.18.12', assets: ['timox-link_0.1.0_amd64.deb', 'Timox-Link-0.1.0-win-x64.zip'] };
    assert.equal(componentUpdate(['link_linux', 'link_windows'], '', '0.1.0', both,
        (tag, paths) => paths === windows.paths), '0.1.1');
    assert.deepEqual(reusedAssets(both, windows), ['Timox-Link-0.1.0-win-x64.zip']);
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
