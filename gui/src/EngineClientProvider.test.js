import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EngineClientProvider, useEngineSession } from './EngineClientProvider';
import { engineClient } from './engine-client';

jest.mock('./engine-client', () => ({ engineClient: {
    supports: () => true,
    getState: jest.fn(), applyConfiguration: jest.fn(),
    subscribeEvents: jest.fn(), onEngineConnection: jest.fn(),
    onEngineDiagnostic: jest.fn(), onDisconnect: jest.fn()
} }));

const route = (id, gainDb = 0) => ({ id, sourceEndpointId: `virtual:${id}:output:1`,
    destinationEndpointId: 'physical:card:output:1', gainDb, mute: false });
const state = (routes, revision = 1) => ({ apiVersion: '2.0', configurationRevision: revision,
    engine: { state: 'running', physicalDriverId: 'card', sampleRate: 48000, bufferFrames: 512 },
    configuredRoutes: routes, routes, virtualDrivers: [], physicalDrivers: [], stereoPairs: [] });
let root, container, session, current, event;
function Consumer() { session = useEngineSession(); return null; }
const refreshEvent = async () => act(async () => event({ event: 'routes.changed', payload: {} }));

beforeEach(async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    jest.clearAllMocks();
    current = state([route('saved')]);
    engineClient.getState.mockImplementation(async () => current);
    engineClient.subscribeEvents.mockImplementation(listener => { event = listener; return () => {}; });
    for (const name of ['onEngineConnection', 'onEngineDiagnostic', 'onDisconnect'])
        engineClient[name].mockReturnValue(() => {});
    engineClient.applyConfiguration.mockImplementation(async config => {
        current = { ...current, configurationRevision: current.configurationRevision + 1,
            configuredRoutes: config.routes, routes: config.routes };
        event({ event: 'routes.changed', payload: { routes: config.routes } });
    });
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<React.StrictMode>
        <EngineClientProvider applicationProductName="TimoxVasio"><Consumer /></EngineClientProvider>
    </React.StrictMode>));
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

test('external VST routes appear immediately while local additions and removals stay pending', async () => {
    await act(async () => session.setConfiguration(config => ({ ...config, routes: [route('draft')] })));
    current = state([route('saved'), route('vst')], 2);
    await refreshEvent();
    expect(session.configuration.routes.map(item => item.id)).toEqual(['vst', 'draft']);
    expect(session.configurationDirty).toBe(true);
    expect(session.pendingChangeCount).toBe(2);
    await refreshEvent();
    expect(session.configuration.routes.map(item => item.id)).toEqual(['vst', 'draft']);
    current = state([route('saved'), route('vst-next')], 3);
    await refreshEvent();
    expect(session.configuration.routes.map(item => item.id)).toEqual(['vst-next', 'draft']);
});

test('a concurrent edit keeps the draft and reports the conflict', async () => {
    await act(async () => session.setConfiguration(config => ({ ...config, routes: [route('saved', -6)] })));
    current = state([route('saved', 3)], 2);
    await refreshEvent();
    expect(session.configuration.routes).toEqual([route('saved', -6)]);
    expect(session.notice).toMatch(/changed in another application/);
    expect(engineClient.applyConfiguration).not.toHaveBeenCalled();
});

test('a configuration read invalidated by a new VST route refuses the operation', async () => {
    await act(async () => session.setConfiguration(config => ({ ...config,
        routes: [...config.routes, route('draft')] })));
    let resolveRead, applying;
    engineClient.getState.mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }));
    await act(async () => {
        applying = session.applyConfiguration({ incompatiblePhysicalRoutes: [], onApplied: async () => {} });
    });
    current = state([route('saved'), route('vst')], 2);
    await refreshEvent();
    await act(async () => { resolveRead(current); await applying; });
    expect(engineClient.applyConfiguration).not.toHaveBeenCalled();
    expect(session.notice).toMatch(/changed during the state read/);
    expect(session.configurationDirty).toBe(true);
});

test('routing applies immediately against the latest state without applying pending device settings', async () => {
    await act(async () => session.setConfiguration(config => ({ ...config, sampleRate: 96000 })));
    current = state([route('saved'), route('vst')], 2);
    let entry;
    await act(async () => { entry = await session.applyRouting(config => ({ ...config,
        routes: [...config.routes, route('graph')] })); });
    expect(engineClient.applyConfiguration.mock.calls[0][0]).toEqual(expect.objectContaining({
        sampleRate: 48000, expectedConfigurationRevision: 2,
        routes: [route('saved'), route('vst'), route('graph')]
    }));
    expect(session.configuration.sampleRate).toBe(96000);
    expect(session.configuration.routes).toEqual(current.routes);
    expect(session.routingStatus.state).toBe('applied');
    expect(entry.message).toMatch(/applied.*1 added/i);
});

test('a revision conflict fails once; a distinct queued action is not a replay', async () => {
    const apply = engineClient.applyConfiguration.getMockImplementation();
    engineClient.applyConfiguration.mockImplementationOnce(async () => {
        current = state([route('saved'), route('vst')], 2);
        throw new Error('CONFIGURATION_CONFLICT');
    }).mockImplementation(apply);
    let outcomes;
    await act(async () => {
        outcomes = await Promise.all(['one', 'two'].map(id => session.applyRouting(config => ({ ...config,
            routes: [...config.routes, route(id)] }))));
    });
    expect(outcomes[0].message).toMatch(/failed.*CONFIGURATION_CONFLICT/);
    expect(current.routes.map(item => item.id)).toEqual(['saved', 'vst', 'two']);
    expect(session.configuration.routes).toEqual(current.routes);
    expect(engineClient.applyConfiguration).toHaveBeenCalledTimes(2);
    expect(session.applying).toBe(false);
});

test('a failed routing action leaves confirmed connections intact and returns an explicit journal entry', async () => {
    engineClient.applyConfiguration.mockRejectedValueOnce(new Error('Device unavailable'));
    let entry;
    await act(async () => { entry = await session.applyRouting(config => ({ ...config, routes: [] })); });
    expect(session.configuration.routes).toEqual([route('saved')]);
    expect(session.routingStatus).toEqual({ state: 'failed', message: expect.stringContaining('Device unavailable') });
    expect(entry.message).toMatch(/failed.*Device unavailable/i);
    expect(session.applying).toBe(false);
});

test('a late state response cannot replace a newer VST configuration', async () => {
    let resolveOld, oldRead;
    const oldState = current;
    engineClient.getState.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    await act(async () => { oldRead = session.refreshState().catch(error => error); });
    current = state([route('saved'), route('vst')], 2);
    await refreshEvent();
    await act(async () => { resolveOld(oldState); expect((await oldRead).message).toMatch(/changed during the state read|newer state/); });
    expect(session.apiState.configurationRevision).toBe(2);
    expect(session.configuration.routes).toEqual(current.routes);
});

test('a later engine event updates a just-wired route even when the previous event read is still pending', async () => {
    const before = current;
    let finish;
    engineClient.getState.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await refreshEvent();
    current = state([...before.routes, route('traktor')], 2);
    await act(async () => event({ event: 'engine.status', payload: current.engine }));
    await act(async () => finish(before));
    expect(session.connectionError).toBe('');
    expect(session.configuration.routes).toEqual(current.routes);
    expect(session.apiState.configurationRevision).toBe(2);
    expect(engineClient.applyConfiguration).not.toHaveBeenCalled();
});
