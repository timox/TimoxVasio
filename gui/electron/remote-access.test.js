const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const WebSocket = require('ws');
const { createRemoteAccess, deviceName } = require('./remote-access');

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
async function setup(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<html><head></head><body></body></html>');
    fs.writeFileSync(path.join(path.dirname(root), 'secret.html'), 'secret');
    const log = [], calls = [], streams = [];
    const remote = createRemoteAccess({ WebSocketServer: WebSocket.Server, root, port: 0, address: '127.0.0.1',
        read: { getState: async () => ({ apiVersion: '2.0' }) },
        change: { applyConfiguration: async (author, value) => { calls.push([author, value]); return { accepted: true }; } },
        log: (level, message) => log.push(`${level} ${message}`), onStream: wanted => streams.push(wanted) });
    await remote.start();
    t.after(async () => { await remote.stop(); fs.rmSync(root, { recursive: true }); });
    const { port } = remote.state();
    const open = async (first, { origin = `http://127.0.0.1:${port}`, agent = iphone } = {}) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/remote`, { origin, headers: { 'user-agent': agent } });
        const queue = [], waiting = [];
        socket.on('message', data => { const message = JSON.parse(data); if (waiting.length) waiting.shift()(message); else queue.push(message); });
        const next = async type => {
            for (;;) {
                const message = queue.shift() || await new Promise(resolve => waiting.push(resolve));
                if (!type || message.type === type) return message;
            }
        };
        await once(socket, 'open');
        const say = message => socket.send(JSON.stringify(message));
        say(first);
        let id = 0;
        const call = async (method, ...args) => { say({ type: 'call', id: ++id, method, args }); return next('reply'); };
        return { socket, next, say, call };
    };
    const join = name => open({ type: 'join', name, code: remote.state().code });
    return { remote, port, open, join, log, calls, streams };
}

test('everyone reads; only the approved device changes, and this PC takes the permission back', async t => {
    const { remote, join, log, calls } = await setup(t);
    const lea = await join('Léa'), marc = await join('Marc');
    assert.equal((await lea.next('welcome')).access, 'read');
    assert.equal((await lea.call('getState')).result.apiVersion, '2.0');
    assert.equal((await lea.call('applyConfiguration', { routes: [] })).error.code, 'READ_ONLY');
    assert.deepEqual(calls, []);
    remote.requireHost();

    lea.say({ type: 'ask' });
    while ((await lea.next('access')).access !== 'asking');
    const { id } = remote.state().clients.find(client => client.name === 'Léa');
    assert.equal(remote.state().holder, 'host', 'asking gives nothing');
    remote.grant(id);
    while ((await lea.next('access')).access !== 'edit');
    assert.throws(() => remote.requireHost(), /Léa is editing/);
    assert.deepEqual((await lea.call('applyConfiguration', { routes: [] })).result, { accepted: true });
    assert.deepEqual(calls, [['Léa', { routes: [] }]]);
    assert.equal((await marc.call('applyConfiguration', {})).error.code, 'READ_ONLY', 'never shared');

    remote.takeBack();
    assert.equal((await lea.call('applyConfiguration', {})).error.code, 'READ_ONLY');
    remote.requireHost();
    for (const line of ['info Léa asks for the edit permission', 'info This PC gave the edit permission to Léa',
        'info This PC took the edit permission back from Léa', 'warning Refused applyConfiguration from Marc: read only'])
        assert.ok(log.includes(line), line);
});

test('giving the permission to another device removes it from the first', async t => {
    const { remote, join } = await setup(t);
    const lea = await join('Léa'), marc = await join('Marc');
    await lea.next('welcome'); await marc.next('welcome');
    const id = name => remote.state().clients.find(client => client.name === name).id;
    remote.grant(id('Léa'));
    remote.grant(id('Marc'));
    assert.deepEqual(remote.state().clients.map(client => client.access), ['read', 'edit']);
    assert.equal((await lea.call('applyConfiguration', {})).error.code, 'READ_ONLY');
});

test('a disconnected editor returns the permission and comes back read only', async t => {
    const { remote, join, open } = await setup(t);
    const lea = await join('Léa');
    const { token } = await lea.next('welcome');
    remote.grant(remote.state().clients[0].id);
    lea.socket.terminate();
    while (remote.state().clients.length) await new Promise(resolve => setImmediate(resolve));
    assert.equal(remote.state().canEdit, true);
    const again = await open({ type: 'resume', token });
    const welcome = await again.next('welcome');
    assert.deepEqual([welcome.name, welcome.access], ['Léa', 'read']);
});

test('refusal, removal and unknown methods', async t => {
    const { remote, join, open, log } = await setup(t);
    const lea = await join('Léa');
    const { token } = await lea.next('welcome');
    lea.say({ type: 'ask' });
    while ((await lea.next('access')).access !== 'asking');
    const { id } = remote.state().clients[0];
    remote.refuse(id);
    await lea.next('denied');
    assert.equal(remote.state().clients[0].access, 'read');
    for (const method of ['restartEngine', 'constructor', '__proto__'])
        assert.equal((await lea.call(method)).error.code, 'UNAVAILABLE');
    remote.disconnect(id);
    await once(lea.socket, 'close');
    assert.equal((await (await open({ type: 'resume', token })).next()).reason, 'expired');
    assert.ok(log.includes('info This PC disconnected Léa'));
});

test('wrong codes are refused, then the code changes', async t => {
    const { remote, open, log } = await setup(t);
    const { code } = remote.state();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 10; ++attempt)
        assert.equal((await (await open({ type: 'join', name: 'X', code: wrong })).next()).reason, 'code');
    assert.ok(log.includes('warning Connection code changed after 10 wrong attempts'));
    assert.deepEqual(remote.state().clients, []);
});

test('another site cannot open the connection; files outside the page are not served', async t => {
    const { port, open } = await setup(t);
    await assert.rejects(open({ type: 'join' }, { origin: 'http://evil.example' }), /401/);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.match(await page.text(), /timoxRemote=true/);
    for (const name of ['/..%2fsecret.html', '/%2e%2e/secret.html', '/missing.js', '/%00', '/index'])
        assert.equal((await fetch(`http://127.0.0.1:${port}${name}`)).status, 404, name);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`, { method: 'POST' })).status, 405);
});

test('events go only to those who want them, and MIDI is streamed only while watched', async t => {
    const { remote, join, streams } = await setup(t);
    const lea = await join('Léa'), marc = await join('Marc');
    await lea.next('welcome'); await marc.next('welcome');
    lea.say({ type: 'events', names: ['routes.changed'] });
    lea.say({ type: 'stream', midi: true });
    await lea.call('getState');
    assert.equal(streams.at(-1), true);
    remote.broadcast({ event: 'audio.meter', payload: {} });
    remote.broadcast({ event: 'routes.changed', payload: {} });
    assert.equal((await lea.next('event')).event.event, 'routes.changed');
    assert.equal((await marc.next('event')).event.event, 'audio.meter');
    lea.socket.terminate();
    while (remote.state().clients.length > 1) await new Promise(resolve => setImmediate(resolve));
    assert.equal(streams.at(-1), false);
});

test('a port already in use is reported, and stopping disconnects everyone', async t => {
    const { remote, port, join } = await setup(t);
    const second = createRemoteAccess({ WebSocketServer: WebSocket.Server, root: '/', port, address: '127.0.0.1', read: {}, change: {} });
    assert.match((await second.start()).error, /already used/);
    assert.equal(second.state().enabled, false);
    const lea = await join('Léa');
    await lea.next('welcome');
    remote.grant(remote.state().clients[0].id);
    const closed = once(lea.socket, 'close');
    await remote.stop();
    await closed;
    assert.deepEqual([remote.state().enabled, remote.state().canEdit], [false, true]);
});

test('device names', () => {
    assert.equal(deviceName(iphone), 'iPhone');
    assert.equal(deviceName('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile'), 'Android phone');
    assert.equal(deviceName('Mozilla/5.0 (X11; Linux x86_64)'), 'Linux PC');
});

test('every method the web page offers exists on this PC, and the reverse', () => {
    const source = file => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/\r\n/g, '\n');
    const offered = [...source('../src/remote-bridge.js').match(/const calls = \[([^\]]+)\]/)[1].matchAll(/'(\w+)'/g)].map(match => match[1]);
    const main = source('main.js');
    const keys = block => [...block.matchAll(/^ +(\w+): (?:async )?(?:\(|\w+ =>)/gm)].map(match => match[1]);
    const served = [...keys(main.match(/\nconst changes = \{\n([\s\S]*?)\n\};/)[1]), ...keys(main.match(/\n    read: \{\n([\s\S]*?)\n    \},/)[1])];
    assert.deepEqual(offered.sort(), served.sort());
});
