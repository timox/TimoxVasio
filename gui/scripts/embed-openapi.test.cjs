const test = require('node:test');
const assert = require('node:assert/strict');
const spec = require('../src/openapi-spec.generated.js');

test('Swagger exposes only core TimoxVasio engine controls', () => {
  assert.equal(spec.paths['/api/v1/devices/ssl12'], undefined);
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/swagger.html'), 'utf8');
  assert.ok(html.includes('defaultModelsExpandDepth:1'));
});

test('preview Swagger omits MIDI controls because MIDI is not shipped', () => {
  for (const path of ['/api/v1/midi', '/api/v1/midi/configuration', '/api/v1/midi/clock', '/api/v1/midi/clock/learn'])
    assert.equal(spec.paths[path], undefined);
  assert.equal(spec.components.schemas.MidiPatchbay, undefined);
  assert.equal(spec.components.schemas.MidiConfiguration, undefined);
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
