const test = require('node:test');
const assert = require('node:assert/strict');
const { showDiagnostic } = require('./diagnostic-console');

test('only queries the installed console with fixed arguments on the current engine port', async () => {
    const client = { baseUrl: 'http://127.0.0.1:52526' };
    const execute = async (file, args, options) => {
        assert.equal(file, __filename);
        assert.deepEqual(args, ['--port', '52526', 'show', 'state']);
        assert.ok(!options.shell);
        return { stdout: 'running\r\n' };
    };
    assert.equal(await showDiagnostic(client, __filename, 'state', execute), 'running');
    await assert.rejects(showDiagnostic(client, __filename, 'state & setup', execute), /Unknown/);
});

test('without the optional console use the same SDK state fields and device numbering', async () => {
    const client = { getState: async () => ({ engine: { state: 'running' }, routes: [1], configuredRoutes: [2],
        physicalDrivers: [{ id: 'a', name: 'USB' }, { id: 'wasapi-c', name: 'Speakers' }, { id: 'b', name: 'USB' }] }) };
    assert.equal(JSON.parse(await showDiagnostic(client, null, 'state')).state, 'running');
    assert.deepEqual(JSON.parse(await showDiagnostic(client, null, 'routes')), [2]);
    assert.equal(await showDiagnostic(client, null, 'devices'), 'ASIO\n1. USB [a]\n2. USB [b]\nWASAPI\n1. Speakers');
});
