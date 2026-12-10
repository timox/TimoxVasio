import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, within } from '@testing-library/dom';
import App from './App';
import { installPatchbayTestLayout } from './patchbay-test-layout';

installPatchbayTestLayout();

const client = (pid, processStart) => ({ pid, processStart, processName: 'scsynth.exe', inputChannels: [1], outputChannels: [1] });
const ports = (pid, direction) => [{ id: `virtual:TimoxVasio:${pid}:${direction}:1`, kind: `virtual-${direction}`, driverId: 'TimoxVasio',
    processId: pid, name: `TimoxVasio scsynth.exe ${direction === 'input' ? 'In' : 'Out'} 1`, direction, channel: 1 }];
const route = { id: 'synth-a', sourceEndpointId: 'virtual:TimoxVasio:21@111:output:1',
    destinationEndpointId: 'physical:card:output:1', gainDb: 0, mute: false };
const state = {
    apiVersion: '2.0', configurationRevision: 3,
    engine: { state: 'running', physicalDriverId: 'card', sampleRate: 48000, bufferFrames: 256, lastError: null },
    physicalDrivers: [{ id: 'card', name: 'Card', inputEndpoints: [],
        outputEndpoints: [{ id: 'physical:card:output:1', kind: 'physical-output', driverId: 'card', name: 'Card Out 1', direction: 'output', channel: 1 }],
        sampleRates: [48000], bufferSizes: null, capabilitiesKnown: true }],
    virtualDrivers: [{ id: 'TimoxVasio', channelsPerDirection: 256, clients: [client(21, '111'), client(22, '222')],
        inputEndpoints: [...ports(21, 'input'), ...ports(22, 'input')], outputEndpoints: [...ports(21, 'output'), ...ports(22, 'output')] }],
    routeEndpoints: { [route.sourceEndpointId]: { id: route.sourceEndpointId, kind: 'virtual-output', driverId: 'TimoxVasio',
        direction: 'output', channel: 1, stereoPairId: null, processId: 21, processStart: '111' } },
    routes: [{ ...route, sourceEndpointId: 'virtual:TimoxVasio:21:output:1' }], configuredRoutes: [route],
    wasapiDevices: [], wasapiInventoryError: null, configuredWasapiBridges: [], wasapiBridges: [],
    defaultClientChannels: { inputs: 8, outputs: 8 }, stereoPairs: [], bufferHealth: null,
    performanceMeasurements: { enabled: false, sampleEveryCallbacks: 16, window: null }, testSignal: null, clientRoutings: []
};

test('two scsynth processes are two independent nodes, keyed by pid and process start', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.vasio = { getState: jest.fn().mockResolvedValue(state), subscribeEvents: jest.fn(() => () => {}),
        onDisconnect: jest.fn(() => () => {}), getDiagnostics: jest.fn().mockResolvedValue({ level: 'info', entries: [] }),
        applyConfiguration: jest.fn() };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(within(getByRole(container, 'navigation', { name: 'Application sections' })).getByRole('button', { name: 'Routing' })));
        const first = container.querySelector('[data-node-key="process:TimoxVasio:21@111"]');
        const second = container.querySelector('[data-node-key="process:TimoxVasio:22@222"]');
        expect(first.getAttribute('aria-label')).toBe('scsynth.exe · PID 21');
        expect(second.getAttribute('aria-label')).toBe('scsynth.exe · PID 22');
        expect(within(first).getByText('1 link')).toBeTruthy();
        expect(within(second).getByText('0 links')).toBeTruthy();
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:21:output:1"]')).not.toBeNull();
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:22:output:1"]')).toBeNull();
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});
