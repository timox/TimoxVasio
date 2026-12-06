import { stableApplicationEndpoint, legacyEndpoint, belongsToApplication } from './audio-capabilities';

test('saved channels distinguish same-name clients without changing the displayed name', () => {
    const id = stableApplicationEndpoint('scsynth.exe', 'output', 2, 'TimoxVasio', 'slot2');
    const port = legacyEndpoint(id);
    expect(port.processName).toBe('scsynth.exe');
    const owner = { processId: 21, driverId: 'TimoxVasio', routingInstance: 'slot2' };
    expect(belongsToApplication(port, 'scsynth.exe', owner)).toBe(true);
    expect(belongsToApplication(port, 'scsynth.exe', { ...owner, routingInstance: '' })).toBe(false);
});
