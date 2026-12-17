import { midiMap, TIMOX_PORT, connectEndpoints, withoutRoute } from './midi-model';

test('clock remains on TimoxVasio when Windows cannot publish the endpoint', () => {
    const nodes = midiMap([{ id: 'midi:clock:engine', kind: 'engineClock' }, { id: TIMOX_PORT, kind: 'port', online: false }]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].online).toBe(false);
    expect(nodes[0].ports.map(port => port.id)).toEqual(['midi:clock:engine']);
});

test('existing synchronized paths are not duplicated by another drag', () => {
    const config = { bridge: { enabled: true, ports: [] }, routes: [], virtualPorts: [] };
    const next = connectEndpoints(config, TIMOX_PORT, 'midi:port:1:usb', new Map());
    expect(next.routes).toHaveLength(1);
    expect(connectEndpoints(next, TIMOX_PORT, 'midi:port:1:usb', new Map())).toBe(next);
    expect(config.bridge.ports).toEqual([]);
});

test('sync bindings track saved routes including disabled routes across more than 64 changes', () => {
    let config = { bridge: { enabled: true, ports: [] }, routes: [], virtualPorts: [] };
    config = connectEndpoints(config, TIMOX_PORT, 'midi:port:1:keep', new Map());
    config.routes[0].enabled = false;
    const retained = config.bridge.ports;
    for (let i = 0; i < 70; ++i) {
        config = connectEndpoints(config, TIMOX_PORT, 'midi:port:1:usb-' + i, new Map());
        expect(config.bridge.ports).toHaveLength(3);
        config = withoutRoute(config, config.routes[1].id);
        expect(config.bridge.ports).toEqual(retained);
    }
    expect(withoutRoute(config, config.routes[0].id).bridge.ports).toEqual([]);
});
