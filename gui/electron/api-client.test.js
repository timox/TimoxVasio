const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { ApiClient } = require('./api-client');

test('reports a dropped connection-recovery read without retrying', async () => {
    let requests = 0;
    const server = http.createServer((request, response) => {
        assert.equal(request.url, '/api/v1/connection-recovery');
        assert.equal(request.method, 'GET');
        requests++;
        request.socket.destroy();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const address = `127.0.0.1:${server.address().port}`;
        const client = new ApiClient({ baseUrl: `http://${address}`, webSocketUrl: `ws://${address}`, WebSocket });
        await assert.rejects(client.httpRequest('GET', '/api/v1/connection-recovery'));
        assert.equal(requests, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

async function createApiFixture() {
    const state = { apiVersion: '2.0', engine: { state: 'stopped' }, routes: [] };
    const drivers = { physicalDrivers: [], virtualDrivers: [] };
    const profile = { id: 'live', name: 'Live set', nodes: [], connections: [] };
    const profileRequests = [];
    const diagnostics = { level: 'info', entries: [] };
    let diagnosticLevel = 'info';
    const server = http.createServer((request, response) => {
        response.setHeader('content-type', 'application/json');
        if (request.url === '/api/v1/state') response.end(JSON.stringify(state));
        else if (request.url === '/api/v1/drivers') response.end(JSON.stringify(drivers));
        else if (request.url === '/api/v1/wasapi-devices') response.end(JSON.stringify({ wasapiDevices: [], wasapiInventoryError: 'Endpoint service unavailable' }));
        else if (request.url.startsWith('/api/v1/profiles')) {
            const chunks = [];
            request.on('data', chunk => chunks.push(chunk));
            request.on('end', () => {
                const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
                profileRequests.push({ method: request.method, url: request.url, body });
                if (request.method === 'DELETE' && request.url.endsWith('/missing')) { response.statusCode = 404; response.end('Not found'); }
                else if (request.method === 'DELETE') { response.statusCode = 204; response.end(); }
                else if (request.url.endsWith('/apply')) {
                    response.statusCode = 409;
                    response.end(JSON.stringify({ code: 'PROFILE_ADAPTATION_REQUIRED', message: 'Channel counts differ', proposalId: 'p1', nodes: [] }));
                }
                else response.end(JSON.stringify(request.method === 'PUT' ? body : { profiles: [profile] }));
            });
        }
        else if (request.url.startsWith('/api/v1/diagnostics') && request.method === 'GET')
            response.end(JSON.stringify({ ...diagnostics, level: diagnosticLevel }));
        else if (request.url === '/api/v1/diagnostics' && request.method === 'PUT') {
            const chunks = [];
            request.on('data', chunk => chunks.push(chunk));
            request.on('end', () => {
                diagnosticLevel = JSON.parse(Buffer.concat(chunks).toString()).level;
                response.end(JSON.stringify({ level: diagnosticLevel }));
            });
        }
        else { response.statusCode = 404; response.end('{}'); }
    });
    const sockets = new WebSocket.Server({ noServer: true });
    const connections = new Set();
    sockets.on('connection', socket => {
        connections.add(socket);
        socket.on('close', () => connections.delete(socket));
        socket.on('message', raw => {
            const command = JSON.parse(raw.toString());
            if (command.id === 'close-pending') return;
            if (command.id === 'fail') {
                socket.send(JSON.stringify({ id: command.id, success: false,
                    error: { code: 'INVALID_CONFIGURATION', message: 'configuration rejected' } }));
                return;
            }
            socket.send(JSON.stringify({ id: 'unrelated-response', success: true,
                result: { accepted: true } }));
            socket.send(JSON.stringify({ event: 'engine.status', payload: { state: 'reconfiguring' } }));
            socket.send(JSON.stringify({ id: command.id, success: true,
                result: { accepted: true } }));
        });
    });
    server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws, request)));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    return {
        state, drivers, profile, profileRequests,
        client: new ApiClient({ baseUrl: `http://127.0.0.1:${port}`, webSocketUrl: `ws://127.0.0.1:${port}/api/v1/ws`, WebSocket }),
        close: async () => {
            for (const socket of connections) socket.terminate();
            sockets.close();
            await new Promise(resolve => server.close(resolve));
        }
    };
}

test('HTTP reads return the API state and driver inventory unchanged', async () => {
    const fixture = await createApiFixture();
    try {
        assert.deepEqual(await fixture.client.getState(), fixture.state);
        assert.deepEqual(await fixture.client.getDrivers(), fixture.drivers);
    } finally { await fixture.close(); }
});

test('MIDI uses its dedicated HTTP routes and preserves engine errors', async () => {
    const received = [];
    const server = http.createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
        received.push([request.method, request.url, body]);
        response.setHeader('content-type', 'application/json');
        if (request.url === '/api/v1/midi/clock/learn') {
            response.statusCode = 400;
            response.end(JSON.stringify({ code: 'INVALID_MIDI_LEARN', message: 'No MIDI source port' }));
        } else response.end(JSON.stringify({ available: true }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const client = new ApiClient({ baseUrl, webSocketUrl: 'ws://unused', WebSocket });
    try {
        assert.deepEqual(await client.getMidi(), { available: true });
        await client.getMidi(true, ['midi:port:1:usb#1', 'midi:port:2:usb#1']);
        await client.getMidi(true, ['usb#1'], { 'usb#1': 125 });
        await client.getMidi(true, []);
        await client.getMidi(true, undefined, undefined, 0);
        await client.getMidi(true, undefined, undefined, 7, true);
        await client.updateMidi('configuration', { virtualPorts: [], routes: [] });
        await client.updateMidi('clock', { bpm: 120 });
        await assert.rejects(client.updateMidi('clock/learn', { action: 'begin', slot: 'beat' }), {
            code: 'INVALID_MIDI_LEARN', message: 'No MIDI source port', status: 400
        });
        assert.deepEqual(received, [
            ['GET', '/api/v1/midi', null],
            ['GET', '/api/v1/midi?observe=1&monitor=midi%3Aport%3A1%3Ausb%231&monitor=midi%3Aport%3A2%3Ausb%231', null],
            ['GET', '/api/v1/midi?observe=1&monitor=usb%231&after=125%3Ausb%231', null],
            ['GET', '/api/v1/midi?observe=1&monitor=', null],
            ['GET', '/api/v1/midi?observe=1&clockAfter=0', null],
            ['GET', '/api/v1/midi?observe=1&clockAfter=7&input1=1', null],
            ['PUT', '/api/v1/midi/configuration', { virtualPorts: [], routes: [] }],
            ['PUT', '/api/v1/midi/clock', { bpm: 120 }],
            ['PUT', '/api/v1/midi/clock/learn', { action: 'begin', slot: 'beat' }]
        ]);
    } finally { await new Promise(resolve => server.close(resolve)); }
});

test('WASAPI inventory refresh uses its documented route and retains discovery errors', async () => {
    const fixture = await createApiFixture();
    try {
        const expected = { wasapiDevices: [], wasapiInventoryError: 'Endpoint service unavailable' };
        assert.deepEqual(await fixture.client.getWasapiDevices(), expected);
        assert.deepEqual(await fixture.client.httpRequest('GET', '/api/v1/wasapi-devices'), { status: 200, body: expected });
    } finally { await fixture.close(); }
});

test('profiles use the documented catalogue, save, delete and apply routes and keep engine answers whole', async () => {
    const fixture = await createApiFixture();
    try {
        assert.deepEqual(await fixture.client.listProfiles('live set'), { status: 200, body: { profiles: [fixture.profile] } });
        assert.deepEqual(await fixture.client.saveProfile(fixture.profile), { status: 200, body: fixture.profile });
        assert.deepEqual(await fixture.client.deleteProfile('live'), { status: 204, body: null });
        const request = { bindings: [{ nodeId: 'a', pid: 4, processStart: '9' }], expectedConfigurationRevision: 2 };
        assert.deepEqual(await fixture.client.applyProfile('live', request), { status: 409,
            body: { code: 'PROFILE_ADAPTATION_REQUIRED', message: 'Channel counts differ', proposalId: 'p1', nodes: [] } });
        assert.deepEqual(fixture.profileRequests, [
            { method: 'GET', url: '/api/v1/profiles?query=live+set', body: undefined },
            { method: 'PUT', url: '/api/v1/profiles/live', body: fixture.profile },
            { method: 'DELETE', url: '/api/v1/profiles/live', body: undefined },
            { method: 'POST', url: '/api/v1/profiles/live/apply', body: request }]);
        assert.equal(typeof fixture.client.getApplicationProfiles, 'undefined');
        // A plain-text error keeps its HTTP status.
        assert.deepEqual(await fixture.client.deleteProfile('missing'), { status: 404, body: { message: 'Not found' } });
    } finally { await fixture.close(); }
});

test('diagnostics use the documented HTTP read and level replacement routes', async () => {
    const fixture = await createApiFixture();
    try {
        assert.deepEqual(await fixture.client.getDiagnostics(40), { level: 'info', entries: [] });
        assert.deepEqual(await fixture.client.setDiagnosticLevel('debug'), { level: 'debug' });
        assert.deepEqual(await fixture.client.getDiagnostics(40), { level: 'debug', entries: [] });
    } finally { await fixture.close(); }
});

test('configuration.apply resolves only its matching response and forwards each event once', async () => {
    const fixture = await createApiFixture();
    const seen = [];
    try {
        await fixture.client.connect();
        fixture.client.on('event', event => seen.push(event));
        const result = await fixture.client.applyConfiguration({ routes: [] }, 'request-1');
        assert.deepEqual(result, { accepted: true });
        assert.deepEqual(seen, [{ event: 'engine.status', payload: { state: 'reconfiguring' } }]);
    } finally { fixture.client.close(); await fixture.close(); }
});

test('engine.stop uses the documented WebSocket command and resolves its acknowledgement', async () => {
    const fixture = await createApiFixture();
    try {
        await fixture.client.connect();
        assert.deepEqual(await fixture.client.stopEngine('stop-1'), { accepted: true });
    } finally { fixture.client.close(); await fixture.close(); }
});

test('engine.start is forwarded through the documented WebSocket API command', async () => {
    const fixture = await createApiFixture();
    const received = [];
    try {
        const original = fixture.client.sendCommand.bind(fixture.client);
        fixture.client.sendCommand = request => { received.push(request); return original(request); };
        await fixture.client.connect();
        assert.deepEqual(await fixture.client.sendCommand({ id: 'start-1', command: 'engine.start' }), { accepted: true });
        assert.deepEqual(received, [{ id: 'start-1', command: 'engine.start' }]);
    } finally { fixture.client.close(); await fixture.close(); }
});

test('the API console HTTP bridge only forwards documented local routes', async () => {
    const fixture = await createApiFixture();
    try {
        assert.deepEqual(await fixture.client.httpRequest('GET', '/api/v1/state'), { status: 200, body: fixture.state });
        await assert.rejects(fixture.client.httpRequest('GET', '/../secret'), /documented/);
        await assert.rejects(fixture.client.httpRequest('POST', '/api/v1/state'), /documented/);
    } finally { await fixture.close(); }
});

test('structured API errors reject with their stable error code', async () => {
    const fixture = await createApiFixture();
    try {
        await fixture.client.connect();
        await assert.rejects(fixture.client.applyConfiguration({}, 'fail'), error =>
            error.code === 'INVALID_CONFIGURATION' && error.message === 'configuration rejected');
    } finally { fixture.client.close(); await fixture.close(); }
});

test('a closed WebSocket rejects pending commands', async () => {
    const fixture = await createApiFixture();
    try {
        await fixture.client.connect();
        const pending = fixture.client.applyConfiguration({}, 'close-pending');
        fixture.client.close();
        await assert.rejects(pending, /closed|disconnect/i);
    } finally { await fixture.close(); }
});

test('a stalled MIDI update is bounded and not sent twice', async t => {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:52525', webSocketUrl: 'ws://unused', WebSocket });
    const abort = new AbortController();
    const timeout = t.mock.method(AbortSignal, 'timeout', () => abort.signal);
    const request = t.mock.method(global, 'fetch', async (_url, { signal }) => {
        abort.abort();
        signal.throwIfAborted();
    });
    await assert.rejects(client.updateMidi('clock', { transport: 'start' }), /unconfirmed.*timed out/);
    assert.equal(timeout.mock.calls[0].arguments[0], 15000);
    assert.equal(request.mock.callCount(), 1);
});

test('one MIDI subscription per socket, no request in response to a snapshot', async () => {
    const { EventEmitter } = require('node:events');
    const sent = [];
    class Socket extends EventEmitter {
        static OPEN = 1;
        constructor() { super(); queueMicrotask(() => { this.readyState = 1; this.emit('open'); }); }
        send(data) { sent.push(JSON.parse(data)); }
    }
    const client = new ApiClient({ baseUrl: 'http://localhost', webSocketUrl: 'ws://localhost', WebSocket: Socket });
    const options = { map: true, trace: false, input1: false };
    client.setMidiStream(options);
    await client.connect();
    for (let i = 0; i < 50; i++) client.socket.emit('message', '{"event":"midi.snapshot","payload":{"ports":[]}}');
    assert.deepEqual(sent, [{ command: 'midi.stream', ...options }]);
    client.socket.emit('close');
    await client.connect();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0]);
    client.setMidiStream({ map: false, trace: false, input1: false });
    client.socket.emit('close');
    await client.connect();
    assert.equal(sent.length, 3);
});


test('Link Audio reads and changes use the public engine API without extra reads', async t => {
    const state = { audioRevision: 3, audio: null, channelProviders: {}, peers: 0, session: null, error: null };
    const requests = t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => state }));
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:52525', webSocketUrl: 'ws://unused', WebSocket });
    assert.deepEqual(await client.getLinkAudio(), state);
    const command = { op: 'open', frames: 256, revision: 3 };
    assert.deepEqual(await client.setLinkAudio(command), state);
    assert.equal(requests.mock.callCount(), 2);
    assert.equal(requests.mock.calls[0].arguments[0], 'http://127.0.0.1:52525/api/v1/link/audio');
    const [url, options] = requests.mock.calls[1].arguments;
    assert.equal(url, requests.mock.calls[0].arguments[0]);
    assert.equal(options.method, 'PUT');
    assert.deepEqual(JSON.parse(options.body), command);
});
