const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { createLinkAudio } = require('./link-audio');

test('client events never acknowledge commands and old port revisions cannot affect a new client', async () => {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    const send = msg => proc.stdout.write(JSON.stringify(msg) + '\n');
    const status = { audio: { pid: 123 }, session: { enabled: true, audioEnabled: true, tempo: 123, playing: false, startStopSyncEnabled: false }, peers: 1, providers: { peer: {
        peerName: 'Linux', channels: [{ name: 'Mix', id: 'one' }, { name: 'Mix', id: 'two' }] } } };
    let state;
    const client = createLinkAudio('client', snapshot => { state = snapshot; }, () => proc);
    const open = client.request({ op: 'open', frames: 256, revision: 0 });
    send({ event: 'starting', status });
    await open;
    const publish = client.request({ op: 'publish', name: 'Mix', revision: 1, shareSession: true });
    send({ event: 'state_changed', status });
    assert.deepEqual(state.channelProviders.peer.ids, ['one', 'two']);
    assert.deepEqual(state.session, status.session);
    await assert.rejects(client.request({ op: 'status' }), /in progress/);
    send({ failure: 'SDK client not running' });
    await assert.rejects(publish, /SDK client not running/);
    const close = client.request({ op: 'close', revision: 1 });
    proc.emit('close', 0);
    await close;
    assert.equal(state.audio, null);
    assert.equal(state.session, undefined);
    await assert.rejects(client.request({ op: 'open', frames: 256, revision: 0 }), /revision changed/);
});
