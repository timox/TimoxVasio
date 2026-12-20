import { portWarning, publishedPorts, clientChannelEndpoints, callbackBlockPercent, describeEndpoint, indexAudioEndpoints, meterFraction,
    physicalBlockPercent, routeAllowed, signalPresent, softwareClockLimits, suggestedBufferSizes } from './audio-capabilities';
import { routesForOtherDrivers, transferRoutesToDriver } from './hardware-transfer';

test('process ports follow configured ASIO counts before the host opens its buffers', () => {
    const client = { pid: 42, processStart: '4200', processName: 'mixxx.exe',
        announcedInputChannels: 8, announcedOutputChannels: 4, inputChannels: [], outputChannels: [1] };
    const open = { id: 'virtual:TimoxVasio:42:output:1', channel: 1, processId: 42, name: 'Deck A' };
    const driver = { id: 'TimoxVasio', inputEndpoints: [], outputEndpoints: [open] };
    expect(clientChannelEndpoints(driver, client, 'input')).toHaveLength(8);
    expect(clientChannelEndpoints(driver, client, 'input')[7]).toMatchObject({
        id: 'virtual:TimoxVasio:42:input:8', processStart: '4200', kind: 'virtual-input', channel: 8 });
    expect(clientChannelEndpoints(driver, client, 'output')).toHaveLength(4);
    expect(clientChannelEndpoints(driver, client, 'output')[0]).toBe(open);
    expect(clientChannelEndpoints(driver, { ...client, announcedInputChannels: 2 }, 'input')).toHaveLength(2);
    expect(clientChannelEndpoints(driver, { pid: 42 }, 'output')).toEqual([open]);
    const named = [{ ...open, name: 'My master', nameSource: 'manual', isOpen: true }];
    expect(clientChannelEndpoints(driver, { ...client, outputPorts: named }, 'output')).toBe(named);
});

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

test('SCMixer publishes sparse pairs within one open reserve without hiding existing cables', () => {
    const driver = { id: 'TimoxVasio' };
    const client = { pid: 3, processStart: '45', inputPorts: Array.from({ length: 256 }, (_, i) =>
        ({ id: 'virtual:TimoxVasio:3:input:' + (i + 1), channel: i + 1, isOpen: true })) };
    const show = (publishedInputs, routes) => publishedPorts(driver, { ...client, publishedInputs }, 'input', routes).map(p => p.channel);
    expect(show([1, 2, 9, 10, 255, 256])).toEqual([1, 2, 9, 10, 255, 256]);
    expect(show([1, 2], [{ destinationEndpointId: 'virtual:TimoxVasio:3@45:input:9' }])).toEqual([1, 2, 9]);
    expect(show([])).toEqual([]);
    expect(show(undefined)).toHaveLength(256);
    expect(portWarning(client)).toBe('');
    expect(portWarning({missingInputs:[9,10,11,12,16], missingOutputs:[3,4]})).toBe('In 9–12, 16 · Out 3–4');
});
