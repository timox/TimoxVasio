const test = require('node:test');
const assert = require('node:assert/strict');
const spec = require('../src/openapi-spec.generated.js');
const { windowsMidiServices } = require('../artifacts.lock.json').release.engine;

test('Swagger exposes only core TimoxVasio engine controls', () => {
  assert.equal(spec.paths['/api/v1/devices/ssl12'], undefined);
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/swagger.html'), 'utf8');
  assert.ok(html.includes('defaultModelsExpandDepth:1'));
});

test('Swagger exposes MIDI controls only in builds that enable MIDI', () => {
  for (const path of ['/api/v1/midi', '/api/v1/midi/configuration', '/api/v1/midi/clock', '/api/v1/midi/clock/learn', '/api/v1/midi/module/restart'])
    assert.equal(Boolean(spec.paths[path]), windowsMidiServices);
  assert.equal(Boolean(spec.components.schemas.MidiPatchbay), windowsMidiServices);
  assert.equal(Boolean(spec.components.schemas.MidiConfiguration), windowsMidiServices);
});

test('the bundled Swagger document has no references to resolve from file://', () => {
  const refs = [];
  function visit(value, path = '') {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}/${index}`));
      return;
    }
    if (typeof value.$ref === 'string') refs.push(`${path}: ${value.$ref}`);
    Object.entries(value).forEach(([key, item]) => visit(item, `${path}/${key}`));
  }
  visit(spec);
  assert.deepEqual(refs, []);
  assert.equal(spec.components.schemas.DiagnosticLevel.type, 'object');
  assert.equal(spec.components.schemas.Error.type, 'object');
});
