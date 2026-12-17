import { midiMap, TIMOX_PORT, connectEndpoints } from './midi-model';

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
