import assert from 'node:assert/strict';
import test from 'node:test';
import { cablePlan, claim, client, configuration, localApi, updateRoutes } from './src/routing.mjs';
import http from 'node:http';

const peer = { pid: 28, processName: 'scsynth.exe', routingInstance: 'slot37', routingProcessStart: '134113456789012345',
  inputChannels: [1, 2], outputChannels: [1, 2] };
const host = { ...peer, pid: 11, processName: 'Renoise.exe', routingInstance: '', outputChannels: [1, 2, 3, 4] };
const other = { ...peer, pid: 24, routingInstance: '' };
const master = { id: 'master', sourceEndpointId: 'virtual:TimoxVasio:app:renoise.exe:output:1',
  destinationEndpointId: 'physical:monitor:output:1', gainDb: 0, mute: false };
const state = { engine: { physicalDriverId: null, sampleRate: 48000, bufferFrames: 128 },
  virtualDrivers: [{ id: 'TimoxVasio', clients: [host, other, peer] }],
  configurationRevision: 7, configuredRoutes: [master], routes: [master] };
const plan = cablePlan(host, peer, 3, 1, 37);

test('four stereo send/return legs stay on the claimed server across PID changes', () => {
  assert.equal(client(state, peer.pid, 'scsynth.exe'), peer);
  assert.equal(client(state, host.pid, 'scsynth.exe'), undefined);
  const updated = configuration(state, plan, false);
  assert.equal(updated.routes[0], master);
  assert.deepEqual(updated.routes.map(r => [r.sourceEndpointId, r.destinationEndpointId]).slice(1), [
    ['virtual:TimoxVasio:app:renoise.exe:output:3','virtual:TimoxVasio:app:scsynth.exe:slot37:input:1'],
    ['virtual:TimoxVasio:app:renoise.exe:output:4','virtual:TimoxVasio:app:scsynth.exe:slot37:input:2'],
    ['virtual:TimoxVasio:app:scsynth.exe:slot37:output:1','virtual:TimoxVasio:app:renoise.exe:input:1'],
    ['virtual:TimoxVasio:app:scsynth.exe:slot37:output:2','virtual:TimoxVasio:app:renoise.exe:input:2']
  ]);
  assert.deepEqual(cablePlan(host, { ...peer, pid: 111 }, 3, 1, 37).map(r => r.stable), plan.map(r => r.stable));
  assert.throws(() => cablePlan(host, other, 3, 1, 37), /claim lost/);
  assert.throws(() => cablePlan(host, peer, 5, 1, 37), /unavailable/);
});

test('runtime or stored conflicts leave third-party routes intact', () => {
  const occupied = { ...master, destinationEndpointId: plan[0].runtime.destinationEndpointId };
  assert.throws(() => configuration({ ...state, routes: [occupied] }, plan, false), /already routed/);
  const applied = configuration(state, plan, false).routes;
  assert.equal(configuration({ ...state, configuredRoutes: applied }, plan, false), null);
  const repatched = { ...applied[1], sourceEndpointId: 'a different source' };
  const after = configuration({ ...state, configuredRoutes: [...applied.slice(2), master, repatched] }, plan, true);
  assert.deepEqual(after.routes, [master, repatched]);
});

test('configuration races re-read state and retain parallel edits', async () => {
  let attempts = 0;
  const concurrent = { ...master, id: 'elsewhere', destinationEndpointId: 'another output' };
  await updateRoutes({
    state: async () => attempts ? { ...state, configurationRevision: 8, configuredRoutes: [master, concurrent] } : state,
    apply: async payload => {
      if (!attempts++) throw Object.assign(new Error('race'), { code: 'CONFIGURATION_CONFLICT' });
      assert.equal(payload.expectedConfigurationRevision, 8);
      assert.deepEqual(payload.routes.slice(0, 2), [master, concurrent]);
    }
  }, () => plan);
  assert.equal(attempts, 2);
});

test('real loopback HTTP claim preserves FILETIME precision and propagates slot conflicts', async t => {
  let conflict = false, calls = 0;
  const server = http.createServer(async (req, res) => {
    calls++;
    assert.equal(req.method, 'PUT');
    assert.equal(req.url, '/api/v1/application-instances');
    let data = '';
    for await (const chunk of req) data += chunk;
    assert.deepEqual(JSON.parse(data), { pid: peer.pid, processStart: peer.routingProcessStart, index: 37 });
    res.writeHead(conflict ? 409 : 200);
    res.end(conflict ? '{"error":"Slot occupied"}' : '{"accepted":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const api = localApi(server.address().port);
  await claim(api, peer, 37);
  assert.equal(calls, 0);
  const unclaimed = { ...peer, routingInstance: 'auto2' };
  await claim(api, unclaimed, 37);
  conflict = true;
  await assert.rejects(claim(api, unclaimed, 37), /409/);
  await assert.rejects(claim(api, { ...peer, routingProcessStart: undefined }, 37), /multi-instance/);
  assert.equal(calls, 2);
});
