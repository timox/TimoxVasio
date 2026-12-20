import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole } from '@testing-library/dom';
import App from './App';

jest.mock('./RoutingPatchbay', () => props =>
    <><button onClick={() => props.onCreateConnection([])}>Add connection</button>
    <pre data-testid="graph-observations">{JSON.stringify({ meters: props.meters, sources: props.sourceGroups, destinations: props.destinationGroups })}</pre></>);

const endpointId = 'virtual:TimoxVasio:42:output:1';
const initialState = {
    apiVersion: '2.0',
    engine: { state: 'running', clockSource: { kind: 'software' }, physicalDriverId: '', sampleRate: 48000, bufferFrames: 128 },
    physicalDrivers: [],
    virtualDrivers: [{ id: 'TimoxVasio', channelsPerDirection: 256,
        sampleRate: 48000, bufferFrames: 128,
        clients: [{ pid: 42, processCreationTime: '100', processName: 'AudioApp.exe', inputChannels: [], outputChannels: [1],
            processCpuPercent: 1, processCpuWindowMs: 500,
            activity: { available: true, stable: true, state: 'running', callbackCount: 10, exchangedFrames: 1280 } }],
        inputEndpoints: [], outputEndpoints: [{ id: endpointId, name: 'Output 1', direction: 'output', channel: 1 }] }],
    routes: [], configuredRoutes: [], configuredWasapiBridges: [], wasapiBridges: [], wasapiDevices: [], stereoPairs: []
};

async function withApp(check, state = initialState) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.vasio = { getState: jest.fn().mockResolvedValue(state),
        getDiagnostics: jest.fn().mockResolvedValue({ level: 'info', entries: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<App />));
        await act(async () => Simulate.click(getByRole(container, 'button', { name: 'Routing' })));
        const publish = async message => act(async () => window.vasio.subscribeEvents.mock.calls[0][0](message));
        const read = () => JSON.parse(container.querySelector('[data-testid="graph-observations"]').textContent);
        await check(publish, read, container);
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
}

const meter = { endpointId, peakDbfs: -12, shortTermLufs: -18, underruns: 0, overruns: 0 };

test('changing activity inside legacy devices events does not erase a channel measurement', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        const before = read().meters[endpointId];
        const driver = initialState.virtualDrivers[0];
        await publish({ event: 'devices.changed', payload: { physicalDrivers: [], stereoPairs: [],
            virtualDrivers: [{ ...driver, clients: [{ ...driver.clients[0], processCpuPercent: 12,
                activity: { ...driver.clients[0].activity, callbackCount: 20 } }] }] } });
        expect(read().meters[endpointId]).toEqual(before);
        expect(read().sources[0].activity.callbackCount).toBe(20);
    });
});

test('supervision observations refresh activity without changing topology or clearing meters', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        const before = read().meters[endpointId];
        await publish({ event: 'supervision.observations', payload: { owner: 'engine', readAtUnixMs: 1000,
            clients: [{ driverId: 'TimoxVasio', processId: 42, processCreationTime: '100',
                activity: { ...initialState.virtualDrivers[0].clients[0].activity, callbackCount: 30 },
                processCpuPercent: 7, processCpuWindowMs: 500 }] } });
        expect(read().sources[0].activity.callbackCount).toBe(30);
        expect(read().meters[endpointId]).toEqual(before);
    });
});

test('removing a process really invalidates its old meter', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        await publish({ event: 'devices.changed', payload: { physicalDrivers: [], stereoPairs: [],
            virtualDrivers: [{ ...initialState.virtualDrivers[0], clients: [], outputEndpoints: [] }] } });
        expect(read().meters[endpointId]).toBeUndefined();
    });
});

test('an unavailable measurement is not replaced by a held signal', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        await publish({ event: 'audio.meter', payload: { ...meter, peakDbfs: null, shortTermLufs: null } });
        expect(read().meters[endpointId].peakDbfs).toBeNull();
        expect(read().meters[endpointId].displayPeakDbfs).toBeNull();
    });
});

test('observations from an earlier process instance cannot update a reused PID', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'supervision.observations', payload: { owner: 'engine', readAtUnixMs: 1000,
            clients: [{ driverId: 'TimoxVasio', processId: 42, processCreationTime: '99',
                activity: { callbackCount: 999 }, processCpuPercent: 99, processCpuWindowMs: 500 }] } });
        expect(read().sources[0].activity.callbackCount).toBe(10);
    });
});

test.each([{ available: true, state: 'stopped' }, { available: true, state: 'detached' }, { available: false },
    { available: true, state: 'initialized' }, { available: true, state: 'buffers-ready' },
    { available: true, state: 'running', successfulExchangeCount: 0 }])(
    'unavailable client activity hides the old signal (%j)', async activity => {
        await withApp(async (publish, read) => {
            await publish({ event: 'audio.meter', payload: meter });
            await publish({ event: 'supervision.observations', payload: { owner: 'engine', clients: [
                { driverId: 'TimoxVasio', processId: 42, processCreationTime: '100', activity }
            ] } });
            expect(read().meters[endpointId].peakDbfs).toBeNull();
            expect(read().meters[endpointId].displayPeakDbfs).toBeNull();
            await publish({ event: 'supervision.observations', payload: { owner: 'engine', clients: [
                { driverId: 'TimoxVasio', processId: 42, processCreationTime: '100', activity: { available: true, state: 'running' } }
            ] } });
            expect(read().meters[endpointId].peakDbfs).toBeNull();
        });
    });

test('a stopped client does not invalidate a level produced by the engine toward its input', async () => {
    await withApp(async (publish, read) => {
        const inputId = 'virtual:TimoxVasio:42:input:1';
        await publish({ event: 'audio.meter', payload: { ...meter, endpointId: inputId } });
        await publish({ event: 'supervision.observations', payload: { owner: 'engine', clients: [
            { driverId: 'TimoxVasio', processId: 42, processCreationTime: '100', activity: { available: true, state: 'stopped' } }
        ] } });
        expect(read().meters[inputId].peakDbfs).toBe(-12);
    });
});

test('losing the API connection clears the displayed measurements', async () => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        await act(async () => window.vasio.onDisconnect.mock.calls[0][0]());
        expect(read().meters[endpointId]).toBeUndefined();
    });
});

test.each(['process replacement', 'engine stopped'])('the state read on engine.status invalidates meters after %s', async reason => {
    await withApp(async (publish, read) => {
        await publish({ event: 'audio.meter', payload: meter });
        const state = reason === 'engine stopped'
            ? { ...initialState, engine: { ...initialState.engine, state: 'stopped' } }
            : { ...initialState, virtualDrivers: [{ ...initialState.virtualDrivers[0],
                clients: [{ ...initialState.virtualDrivers[0].clients[0], processCreationTime: '200' }] }] };
        window.vasio.getState.mockResolvedValue(state);
        await publish({ event: 'engine.status', payload: initialState.engine });
        await act(async () => { await Promise.resolve(); await Promise.resolve(); });
        expect(read().meters[endpointId]).toBeUndefined();
    });
});

test.each([9, 11, 13, 15])('Mixxx stereo to scsynth starting at input %i follows open channels', async first => {
    const ports = (pid, direction, count) => Array.from({ length: count }, (_, i) => ({
        id: `virtual:TimoxVasio:${pid}:${direction}:${i + 1}`, channel: i + 1, direction
    }));
    const outputs = ports(8716, 'output', 2);
    const inputs = ports(21696, 'input', 16);
    const inventory = count => ({ physicalDrivers: [], stereoPairs: [], virtualDrivers: [{
        id: 'TimoxVasio', clients: [
            { pid: 8716, processStart: '123', processName: 'mixxx.exe', outputPorts: outputs, inputPorts: [], inputChannels: [], outputChannels: [1, 2] },
            { pid: 21696, processStart: '456', processName: 'scsynth.exe', inputPorts: inputs.map(p => ({ ...p, isOpen: p.channel <= count })),
                missingInputs: inputs.slice(count).map(p => p.channel),
                outputPorts: [], inputChannels: inputs.slice(0, count).map(p => p.channel), outputChannels: [] }
        ], inputEndpoints: inputs.slice(0, count), outputEndpoints: outputs
    }] });
    const snapshot = count => ({ ...initialState, ...inventory(count),
        connectionPoints: [...outputs, ...inputs.slice(0, count)].map(p => ({ endpointId: p.id, state: 'available' })) });
    await withApp(async (publish, read, container) => {
        await act(async () => getByRole(container, 'button', { name: 'Add connection' }).click());
        const select = getByRole(document.body, 'combobox', { name: 'Quick route destination channels' });
        await act(async () => Simulate.change(select, { target: { value: inputs[first - 1].id } }));
        const add = getByRole(document.body, 'button', { name: 'Add routes' });
        expect(add.disabled).toBe(true);
        expect(document.body.textContent).toContain(`has not opened ASIO input channels ${first}, ${first + 1}`);
        for (const count of [first, 16, 8, 16]) {
            window.vasio.getState.mockResolvedValue(snapshot(count));
            await publish({ event: 'devices.changed', payload: inventory(count) });
            expect(select.value).toBe(inputs[first - 1].id);
            expect(add.disabled).toBe(count !== 16);
            expect(!!read().destinations.find(d => d.clientPid === 21696).allocationWarning).toBe(count !== 16);
            if (count === 16) expect(document.body.textContent).toContain(`scsynth.exe · PID 21696 ${first}–${first + 1}`);
        }
        window.vasio.applyConfiguration = jest.fn(async ({ routes }) => {
            window.vasio.getState.mockResolvedValue({ ...snapshot(16), configuredRoutes: routes, routes });
        });
        await act(async () => add.click());
        expect(window.vasio.applyConfiguration).toHaveBeenCalledTimes(1);
        expect(window.vasio.applyConfiguration.mock.calls[0][0].routes).toEqual([0, 1].map(offset =>
            expect.objectContaining({
                sourceEndpointId: `virtual:TimoxVasio:8716@123:output:${1 + offset}`,
                destinationEndpointId: `virtual:TimoxVasio:21696@456:input:${first + offset}`
            })));
    }, snapshot(8));
});
