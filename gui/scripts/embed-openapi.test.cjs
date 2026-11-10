const test = require('node:test');
const assert = require('node:assert/strict');
const spec = require('../src/openapi-spec.generated.js');

test('Swagger exposes SSL 12 control contracts and documents every loopback source', () => {
  const state = spec.components.schemas.Ssl12State;
  const loopback = spec.components.schemas.Ssl12LoopbackSourceRequest.properties.loopbackSource;
  const busMode = spec.components.schemas.Ssl12HeadphoneBusModeRequest;
  assert.ok(state);
  assert.deepEqual(loopback.enum, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.match(loopback.description, /Monitor.*Line 3-4.*Headphones A.*Headphones B/);
  assert.deepEqual(busMode.properties.bus.enum, ['headphoneA', 'headphoneB']);
  assert.deepEqual(busMode.properties.mode.enum, ['mono', 'cut', 'follow']);
  assert.equal(state.properties.headphoneBusModes.type, 'array');
  assert.ok(spec.paths['/api/v1/devices/ssl12'].put);
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/swagger.html'), 'utf8');
  assert.ok(html.includes('defaultModelsExpandDepth:1'));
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
