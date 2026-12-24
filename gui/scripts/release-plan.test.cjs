const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { components, decide, formText, publishedVersion, workflow } = require('../../scripts/release-plan.cjs');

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
    const form = formText(fs.readFileSync(workflow, 'utf8'), release);
    for (const expected of ['(publié : 1.16.4)', '(publié : 1.2.9)', '(publié : 1.3.0)', '(publié : jamais)', '(publié : 0.1.0-alpha.3)'])
        assert.ok(form.includes(expected), expected);
    assert.equal(formText(form, release), form);
});

test('every file shipped in the Windows SDK counts as its source', () => {
    const script = fs.readFileSync(path.join(__dirname, '../../scripts/package-client-sdk.cmake'), 'utf8');
    const shipped = /git archive [^\n]+\n([\s\S]*?)WORKING_DIRECTORY/.exec(script)[1].trim().split(/\s+/);
    const { paths } = components.find(component => component.id === 'sdk_windows');
    const missing = shipped.filter(name => name !== 'LICENSE' && !name.endsWith('.md') && !paths.some(source => name === source || name.startsWith(`${source}/`)));
    assert.ok(shipped.length > 10);
    assert.deepEqual(missing, []);
});
