import { callbackBlockPercent, describeEndpoint, indexAudioEndpoints, meterFraction,
    physicalBlockPercent, routeAllowed, signalPresent, softwareClockLimits, suggestedBufferSizes } from './audio-capabilities';
import { routesForOtherDrivers, transferRoutesToDriver } from './hardware-transfer';

test('engine capabilities take precedence over values from older engines', () => {
    const routing = {
        softwareClock: { sampleRate: { minimum: 12000, maximum: 96000 } },
        routeCompatibility: { 'physical-input': ['wasapi-render'] },
        meter: { presenceDbfs: -50, floorLufs: -40, ceilingLufs: 0 }
    };
    expect(softwareClockLimits(routing).sampleRate.minimum).toBe(12000);
    expect(routeAllowed('physical-input', 'virtual-input', routing)).toBe(false);
    expect(routeAllowed('physical-input', 'virtual-input')).toBe(true);
    expect(signalPresent(-60, routing)).toBe(false);
    expect(meterFraction(-20, 'Lufs', routing)).toBe(0.5);
    expect(suggestedBufferSizes({ suggestedFrames: [32, 96] })).toEqual([32, 96]);
    expect(physicalBlockPercent({ worstBlockFraction: 0.6 })).toBe(60);
    expect(callbackBlockPercent({ worstBlockFraction: 0.25, worstObservedBlockFraction: 0.5 }, 100, true)).toBe(50);
    expect(callbackBlockPercent({ worstNs: 25 }, 100)).toBe(25);
});

test('a saved route is transferred by its structured ports even with opaque IDs', () => {
    const old = { id: 'old-port', driverId: 'old', kind: 'physical-input', direction: 'input', channel: 2 };
    const replacement = { ...old, id: 'new-port', driverId: 'new' };
    const routes = [{ id: 'r', sourceEndpointId: old.id, destinationEndpointId: 'asio-app' }];
    const driver = { id: 'new', inputEndpoints: [replacement] };
    const index = indexAudioEndpoints({ routeEndpoints: { [old.id]: old }, physicalDrivers: [driver] });
    expect(describeEndpoint(old.id, index)).toEqual(old);
    expect(routesForOtherDrivers(routes, 'new', index)).toEqual(routes);
    expect(transferRoutesToDriver(routes, driver, index)).toEqual({
        routes: [{ ...routes[0], sourceEndpointId: replacement.id }], missing: []
    });
});
