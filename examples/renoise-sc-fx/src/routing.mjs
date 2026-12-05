import { randomUUID } from 'node:crypto';

const driverId = 'TimoxVasio';
const prefix = 'virtual:' + driverId + ':';

export function client(state, pid, name) {
  return state.virtualDrivers.find(d => d.id === driverId)?.clients
    .find(c => c.pid === pid && c.processName.toLowerCase() === name);
}

function endpoint(c, direction, channel, stable) {
  const identity = stable
    ? 'app:' + c.processName.toLowerCase() + (c.routingInstance ? ':' + c.routingInstance : '')
    : c.pid;
  return prefix + identity + ':' + direction + ':' + channel;
}

export async function claim(api, sc, slot) {
  if (!/^\d+$/.test(sc.routingProcessStart) || sc.routingProcessStart === '0') {
    throw new Error('TimoxVasio multi-instance API required (1.3.2 stable).');
  }
  if (sc.routingInstance !== 'slot' + slot) {
    await api.claim({ pid: sc.pid, processStart: sc.routingProcessStart, index: slot });
  }
}

function sameEndpoints(a, b) {
  return a.sourceEndpointId === b.sourceEndpointId && a.destinationEndpointId === b.destinationEndpointId;
}

export function cablePlan(host, sc, send, ret, slot) {
  if (sc.routingInstance !== 'slot' + slot) throw new Error('SC instance claim lost.');
  const routes = [];
  for (const [label, from, out, to, input] of [['send', host, send, sc, 1], ['return', sc, 1, host, ret]]) {
    for (let side = 0; side < 2; side++) {
      if (!from.outputChannels.includes(out + side) || !to.inputChannels.includes(input + side)) {
        throw new Error('ASIO channels unavailable for ' + label + '. Check the process profiles.');
      }
      const id = 'com.timoxvasio.scfx.' + slot + '.' + label + '.' + side;
      const stable = { id, sourceEndpointId: endpoint(from, 'output', out + side, true),
        destinationEndpointId: endpoint(to, 'input', input + side, true), gainDb: 0, mute: false };
      routes.push({ stable, runtime: { ...stable, sourceEndpointId: endpoint(from, 'output', out + side, false),
        destinationEndpointId: endpoint(to, 'input', input + side, false) } });
    }
  }
  return routes;
}

export function configuration(state, plan, remove) {
  const byId = new Map(plan.map(cable => [cable.stable.id, cable]));
  const owns = (route, cable) => sameEndpoints(route, cable.stable) || sameEndpoints(route, cable.runtime);
  const routes = [...state.configuredRoutes];
  if (remove) {
    for (let i = routes.length - 1; i >= 0; i--) {
      const cable = byId.get(routes[i].id);
      if (cable && owns(routes[i], cable)) routes.splice(i, 1);
    }
  } else {
    for (const cable of plan) {
      for (const route of [...state.configuredRoutes, ...state.routes]) {
        if (route.id === cable.stable.id) {
          if (!owns(route, cable)) throw new Error('Route ID in use: ' + route.id);
        } else if ([cable.stable.destinationEndpointId, cable.runtime.destinationEndpointId].includes(route.destinationEndpointId)) {
          throw new Error('Input already routed by ' + route.id);
        }
      }
      if (!routes.some(r => r.id === cable.stable.id)) routes.push(cable.stable);
    }
  }
  if (routes.length === state.configuredRoutes.length) return null;
  if (!Number.isSafeInteger(state.configurationRevision)) throw new Error('Missing configuration revision.');
  const { physicalDriverId, sampleRate, bufferFrames } = state.engine;
  return { physicalDriverId, sampleRate, bufferFrames, expectedConfigurationRevision: state.configurationRevision, routes };
}

export async function updateRoutes(api, makePlan, remove = false) {
  for (let attempt = 0; ; attempt++) {
    const state = await api.state();
    const plan = makePlan(state);
    const payload = configuration(state, plan, remove);
    if (!payload) return plan;
    try { await api.apply(payload); return plan; }
    catch (error) { if (error.code !== 'CONFIGURATION_CONFLICT' || attempt >= 2) throw error; }
  }
}

export function localApi(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API port.');
  const base = '127.0.0.1:' + port + '/api/v1/';
  async function request(path, options) {
    const response = await fetch('http://' + base + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(3500) });
    if (!response.ok) throw new Error('TimoxVasio HTTP ' + response.status + ': ' + (await response.text()).slice(0, 200));
    return response.json();
  }
  return {
    state: () => request('state'),
    claim: body => request('application-instances', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) }),
    apply: payload => new Promise((resolve, reject) => {
      const ws = new WebSocket('ws://' + base + 'ws', 'vasio.api.v1');
      const id = randomUUID();
      const finish = (error, value) => {
        clearTimeout(timer);
        ws.onclose = ws.onerror = null;
        ws.close();
        if (error) reject(error); else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('TimoxVasio command timed out.')), 8000);
      ws.onclose = ws.onerror = () => finish(new Error('TimoxVasio WebSocket disconnected.'));
      ws.onopen = () => ws.send(JSON.stringify({ id, command: 'configuration.apply', payload }));
      ws.onmessage = event => {
        let reply;
        try { reply = JSON.parse(event.data); } catch { return; }
        if (reply.id !== id) return;
        finish(reply.success ? null : Object.assign(new Error(reply.error?.message || 'Routing failed.'), { code: reply.error?.code }), reply.result);
      };
    })
  };
}
