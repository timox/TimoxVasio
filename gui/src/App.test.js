import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByLabelText, getByRole, getByText, queryByRole, within } from '@testing-library/dom';
import App from './App';
import { installPatchbayTestLayout } from './patchbay-test-layout';

installPatchbayTestLayout();

const applicationSections = container => within(getByRole(container, 'navigation', { name: 'Application sections' }));
const sectionButton = (container, name) => applicationSections(container).getByRole('button', { name });
const applyButton = container => getByRole(container, 'button', { name: 'Apply configuration' });

const button = (container, name) => getByRole(container, 'button', { name });
const activateTab = (container, name) => act(async () => Simulate.click(getByRole(container, 'tab', { name })));
const tabPanel = (container, name) => {
    const tab = queryByRole(container, 'tab', { name });
    return tab ? document.getElementById(tab.getAttribute('aria-controls')) : null;
};
const routingConfiguration = container => within(getByRole(container, 'group', { name: 'Routing graph controls' }));
const graph = container => getByRole(container, 'region', { name: 'Graphical connections' });
const addConnectionDialog = () => within(getByRole(document.body, 'dialog', { name: 'Add a connection' }));
const processDialog = () => within(getByRole(document.body, 'dialog', { name: 'Process configuration' }));
const helpDialog = () => queryByRole(document.body, 'button', { name: 'Close help' })?.closest('[role="dialog"]') || null;
const graphPorts = scope => within(scope).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'));
const processConnections = () => within(getByRole(document.body, 'dialog', { name: 'Process connections' }));
const colorVariants = () => within(getByRole(document.body, 'group', { name: /^Connection color ·/ }));
const processDetail = () => within(getByRole(document.body, 'dialog', { name: 'Process and channel detail' }));
const stageFirstStep = container => within(tabPanel(container, 'Stage measurements')).getAllByRole('listitem')[0];
const chooseContextAction = async (target, label) => {
    await act(async () => Simulate.contextMenu(target, { clientX: 100, clientY: 100 }));
    const action = within(getByRole(document.body, 'menu')).getByRole('menuitem', { name: label });
    expect(action).toBeDefined();
    await act(async () => Simulate.click(action));
};

const addFromMenu = async (container, sourceId, destinationId) => {
    await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Create a new connection');
    const q = selector => document.querySelector(selector);
    await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: 'Mono' })));
    for (const [side, id] of [['source', sourceId], ['destination', destinationId]]) {
        const groupSelect = q('[aria-label="Quick route ' + side + '"]');
        for (const option of [...groupSelect.options]) {
            await act(async () => Simulate.change(groupSelect, { target: { value: option.value } }));
            if ([...q('[aria-label="Quick route ' + side + ' channels"]').options].some(item => item.value === id)) break;
        }
        await act(async () => Simulate.change(q('[aria-label="Quick route ' + side + ' channels"]'), { target: { value: id } }));
    }
    await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes?/ })));
    const dialog = getByRole(document.body, 'dialog', { name: 'Add a connection' });
    await act(async () => Simulate.click(button(dialog, 'Close')));
};

const state = {
    apiVersion: '2.0',
    engine: { state: 'stopped', physicalDriverId: 'interface-1', sampleRate: 48000, bufferFrames: 512, lastError: null },
    physicalDrivers: [{
        id: 'interface-1', name: 'Interface réelle',
        inputEndpoints: [{ id: 'physical:interface-1:input:1', name: 'Entrée 1', direction: 'input', channel: 1 }],
        outputEndpoints: [{ id: 'physical:interface-1:output:1', name: 'Sortie 1', direction: 'output', channel: 1 }],
        sampleRates: [44100, 48000], bufferSizes: null, capabilitiesKnown: false
    }],
    virtualDrivers: [{
        id: 'TimoxVasio', channelsPerDirection: 256, sampleRate: null, bufferFrames: null,
        clients: [{ pid: 42, processStart: '4200', processName: 'AudioApp.exe', inputChannels: [1], outputChannels: [1] }],
        inputEndpoints: [{ id: 'virtual:TimoxVasio:42:input:1', name: 'TimoxVasio AudioApp.exe In 1', direction: 'input', channel: 1 }],
        outputEndpoints: [{ id: 'virtual:TimoxVasio:42:output:1', name: 'TimoxVasio AudioApp.exe Out 1', direction: 'output', channel: 1 }]
    }],
    routes: []
};

const withClockApp = async (initialState, check, bridge = {}) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    let currentState = initialState;
    const listeners = new Set();
    window.vasio = { getState: jest.fn().mockImplementation(async () => currentState),
        getDiagnostics: jest.fn().mockResolvedValue({ level: 'info', entries: [] }),
        subscribeEvents: jest.fn(listener => { listeners.add(listener); return () => listeners.delete(listener); }),
        onDisconnect: jest.fn(() => () => {}),
        applyConfiguration: jest.fn().mockImplementation(async config => {
            currentState = { ...currentState, engine: { ...currentState.engine,
                physicalDriverId: config.physicalDriverId, sampleRate: config.sampleRate, bufferFrames: config.bufferFrames },
                ...(Number.isInteger(currentState.configurationRevision) && { configurationRevision: currentState.configurationRevision + 1 }),
                configuredRoutes: config.routes, routes: config.routes,
                ...(config.wasapiBridges ? { configuredWasapiBridges: config.wasapiBridges } : {}) };
            // The engine publishes configuration changes to its subscribers. The command result is not state.
            for (const listener of listeners) listener({ event: 'routes.changed', payload: { routes: currentState.routes } });
            return { accepted: true };
        }),
        observeMidi: jest.fn().mockResolvedValue({}),
        startTestSignal: jest.fn().mockResolvedValue({}), resetAudio: jest.fn().mockResolvedValue({}),
        stopAudio: jest.fn().mockResolvedValue({}), ...bridge };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await check(container);
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
};

test('reconnect reads status without restarting audio or applying settings', async () => {
    const getState = jest.fn().mockRejectedValueOnce(new Error('fetch failed')).mockResolvedValue(state);
    await withClockApp(state, async container => {
        const button = [...container.querySelectorAll('button')].find(item => item.textContent === 'Reconnect');
        await act(async () => Simulate.click(button));
        expect(container.querySelector('.status').textContent).not.toContain('fetch failed');
        expect(window.vasio.onDisconnect).toHaveBeenCalled();
        expect(window.vasio.resetAudio).not.toHaveBeenCalled();
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    }, { getState });
});

test('virtual sound card shows a Windows block whose microphone accepts a graph source', async () => {
    const nativeAudio = { enabled: true, state: 'running', attached: true, masterRunning: true, health: {} };
    await withClockApp({ ...state, apiVersion: '2.0', nativeAudio, testSignal: { active: false, frequencyHz: 1000, levelDbfs: -30 } }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const node = container.querySelector('[data-node-key="native:windows"]');
        expect(node).not.toBeNull();
        expect([...node.querySelectorAll('[data-side="destination"]')].map(port => port.dataset.portId))
            .toEqual(['native:windows:output:1', 'native:windows:output:2']);
        expect([...node.querySelectorAll('[data-side="source"]')].map(port => port.dataset.portId))
            .toEqual(['native:windows:input:1', 'native:windows:input:2']);
        expect(node.textContent).toContain('→ Micro des applis L');
        expect(node.textContent).toContain('Son des applis L');
        await chooseContextAction(node, 'TimoxVasio virtual sound card…');
        const cardDialog = getByRole(document.body, 'dialog', { name: 'TimoxVasio virtual sound card' });
        await act(async () => Simulate.click(button(cardDialog, 'Close')));
        expect([...node.querySelectorAll('.patchbay-port-heading')].map(item => item.textContent))
            .toEqual(['Sorties vers Windows', 'Entrées depuis Windows']);
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Add signal generator');
        await act(async () => container.querySelector('[data-port-id="test-signal:source"]').click());
        const microphone = container.querySelector('[data-port-id="native:windows:output:1"]');
        expect(microphone.disabled).toBe(false);
        await act(async () => microphone.click());
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            routes: [expect.objectContaining({ sourceEndpointId: 'test-signal:source', destinationEndpointId: 'native:windows:output:1' })]
        }));
    });
});

test('ASIO graph shows all configured process I/O even when the host has opened no inputs', async () => {
    const driver = state.virtualDrivers[0];
    await withClockApp({ ...state, virtualDrivers: [{ ...driver, inputEndpoints: [],
        clients: [{ ...driver.clients[0], inputChannels: [],
            announcedInputChannels: 8, announcedOutputChannels: 8 }] }] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const node = container.querySelector('[data-node-key="process:TimoxVasio:42@4200"]');
        expect(node).not.toBeNull();
        expect(node.querySelectorAll('[data-side="destination"]')).toHaveLength(8);
        expect(node.querySelectorAll('[data-side="source"]')).toHaveLength(8);
        const ports = node.querySelector('.patchbay-node-ports.single-column.port-sections');
        expect(ports).not.toBeNull();
        expect([...ports.children].map(section => section.getAttribute('aria-label'))).toEqual(['Inputs', 'Outputs']);
        expect(node.textContent).toContain('In 0/8');
        expect(node.textContent).toContain('Out 0/8');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('ASIO process context menu saves and applies channel counts to the selected process identity', async () => {
    const saveProfile = jest.fn().mockImplementation(async profile => ({ status: 200, body: profile }));
    const applyProfile = jest.fn().mockResolvedValueOnce({ status: 409, body: {
        code: 'PROFILE_ADAPTATION_REQUIRED', message: 'Channel counts differ', proposalId: 'channels-42',
        nodes: [{ nodeId: 'asio-42', inputChannels: { process: 2, imposed: 8 }, outputChannels: { process: 4, imposed: 16 } }]
    } }).mockResolvedValueOnce({ status: 200, body: { waitingForClientReset: true, connectionCount: 0 } });
    const initial = { ...state, configurationRevision: 7, virtualDrivers: [{ ...state.virtualDrivers[0],
        clients: [{ ...state.virtualDrivers[0].clients[0], announcedInputChannels: 2, announcedOutputChannels: 4 }] }] };
    await withClockApp(initial, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        await chooseContextAction(container.querySelector('[data-node-key="process:TimoxVasio:42@4200"]'), 'Configure ASIO channels…');
        const dialog = within(getByRole(document.body, 'dialog', { name: 'Configure ASIO channels' }));
        expect(dialog.getByRole('spinbutton', { name: 'Inputs' }).value).toBe('2');
        expect(dialog.getByRole('spinbutton', { name: 'Outputs' }).value).toBe('4');
        for (const value of ['0', '257', '1.5', '']) {
            await act(async () => Simulate.change(dialog.getByRole('spinbutton', { name: 'Inputs' }), { target: { value } }));
            expect(dialog.getByRole('button', { name: 'Apply channels' }).disabled).toBe(true);
            expect(saveProfile).not.toHaveBeenCalled();
        }
        for (const [name, value] of [['Inputs', '8'], ['Outputs', '16']]) {
            await act(async () => Simulate.change(dialog.getByRole('spinbutton', { name }), { target: { value } }));
        }
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Apply channels' })));
        expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ nodes: [{
            id: 'asio-42', type: 'asio-client', targetApplication: 'AudioApp.exe', inputChannels: 8, outputChannels: 16
        }], connections: [] }));
        const id = saveProfile.mock.calls[0][0].id;
        expect(applyProfile).toHaveBeenCalledWith(id, { rememberChannels: true, bindings: [{ nodeId: 'asio-42', pid: 42, processStart: '4200' }], expectedConfigurationRevision: 7 });
        expect(dialog.getByRole('region', { name: 'Proposed changes' }).textContent).toContain('2 → 8');
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Validate' })));
        expect(applyProfile).toHaveBeenLastCalledWith(id, { rememberChannels: true, bindings: [{ nodeId: 'asio-42', pid: 42, processStart: '4200' }], expectedConfigurationRevision: 7, acceptProposalId: 'channels-42' });
        expect(dialog.getByRole('status').textContent).toContain('waiting for the application');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    }, { saveProfile, applyProfile });
});

test('MIDI navigation is shown only when the engine advertises the patchbay', async () => {
    const getMidi = jest.fn().mockResolvedValue({
        available: false, error: 'Windows MIDI Services is not running',
        configuration: { virtualPorts: [], routes: [] }, ports: [], routes: []
    });
    await withClockApp(state, container => {
        expect(applicationSections(container).queryByRole('button', { name: 'MIDI' })).toBeNull();
        expect(getMidi).not.toHaveBeenCalled();
    }, { getMidi });
    await withClockApp({ ...state, apiVersion: '2.0', capabilities: { midiPatchbay: true } }, async container => {
        expect(getMidi).not.toHaveBeenCalled();
        await act(async () => sectionButton(container, 'MIDI').click());
        expect(getByRole(container, 'region', { name: 'MIDI patchbay' })).toBeTruthy();
        expect(getByRole(getByRole(container, 'region', { name: 'MIDI patchbay' }), 'status').textContent)
            .toContain('MIDI unavailable');
        expect(getMidi).toHaveBeenCalledTimes(1);
    }, { getMidi });
});

test('MIDI navigation follows companion startup and exit without reconnecting the engine', async () => {
    await withClockApp({ ...state, capabilities: { midiModule: 'starting', midiPatchbay: false, midiDetail: 'Creating the Windows MIDI session', midiStartedAt: Date.now() - 23000 } }, async container => {
        const notify = window.vasio.subscribeEvents.mock.calls[0][0];
        await act(async () => sectionButton(container, 'MIDI').click());
        expect(container.textContent).toContain('Creating the Windows MIDI session');
        expect(container.textContent).toContain('Still waiting');
        const restarted = Date.now();
        for (const midiDetail of ['MidiVirtualDeviceManager::CreateVirtualDevice', 'MidiEndpointConnection::Open']) {
            await act(async () => notify({ event: 'devices.changed', payload: {
                midiModule: 'starting', midiDetail, midiStartedAt: restarted,
                physicalDrivers: [], virtualDrivers: [], stereoPairs: []
            } }));
            expect(container.textContent).toContain(midiDetail);
            expect(container.textContent).not.toContain('Still waiting');
        }
        expect(container.textContent).not.toContain('MidiVirtualDeviceManager::CreateVirtualDevice');
        expect(window.vasio.getMidi).not.toHaveBeenCalled();
        await act(async () => notify({ event: 'devices.changed', payload: {
            midiModule: 'unavailable', midiDetail: 'MIDI shutdown pending · PID 42 · Closing Windows MIDI session',
            physicalDrivers: [], virtualDrivers: [], stereoPairs: []
        } }));
        expect(container.textContent).toContain('MIDI · Shutdown pending · PID 42 · Closing Windows MIDI session');
        for (const midiModule of ['running', 'stopped']) {
            await act(async () => notify({ event: 'devices.changed', payload: {
                midiModule, physicalDrivers: [], virtualDrivers: [], stereoPairs: []
            } }));
            expect(sectionButton(container, 'MIDI')).toBeTruthy();
            expect(container.textContent).not.toContain('Creating the Windows MIDI session');
            if (midiModule === 'stopped') expect(container.textContent).toContain('MIDI · Stopped');
        }
    }, { getMidi: jest.fn().mockResolvedValue({ available: false, routes: [], endpoints: [] }) });
});

test('SSL 12 keeps its process check and direct control when switching sections', async () => {
    const getSsl360Processes = jest.fn().mockResolvedValue([]);
    const getSsl12State = jest.fn().mockResolvedValue({ status: 200, body: { enabled: false } });
    const setSsl12Enabled = jest.fn().mockResolvedValue({ status: 202, body: { enabled: true } });
    await withClockApp(state, async container => {
        await act(async () => sectionButton(container, 'SSL 12').click());
        expect(getSsl12State).not.toHaveBeenCalled();
        await act(async () => button(container, 'Check for SSL 360° processes').click());
        await act(async () => button(container, 'Enable SSL 12 Direct Control').click());
        await act(async () => sectionButton(container, 'Routing').click());
        expect(queryByRole(container, 'button', { name: 'Disable SSL 12 Direct Control' })).toBeNull();
        await act(async () => sectionButton(container, 'SSL 12').click());
        expect(button(container, 'Disable SSL 12 Direct Control').disabled).toBe(false);
        expect(queryByRole(container, 'button', { name: 'Start SSL 360°' })).toBeNull();
        expect(getSsl360Processes).toHaveBeenCalledTimes(1);
        expect(setSsl12Enabled).toHaveBeenCalledTimes(1);
    }, { ssl12ModuleInstalled: true, getSsl360Processes, getSsl12State, setSsl12Enabled });
});

test('removing a cable keyed by a legacy client PID applies the removal immediately', async () => {
    const route = { id: 'legacy-pid-route', sourceEndpointId: state.virtualDrivers[0].outputEndpoints[0].id,
        destinationEndpointId: state.physicalDrivers[0].outputEndpoints[0].id, gainDb: 0, mute: false };
    await withClockApp({ ...state, apiVersion: '2.0', routes: [route] }, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        const cable = getByRole(graph(container), 'group', { name: /^ASIO: .*Sortie 1/ });
        await chooseContextAction(cable, 'Remove connection');
        expect(queryByRole(graph(container), 'group', { name: /^ASIO: .*Sortie 1/ })).toBeNull();
        expect(getByRole(container, 'status', { name: 'Routing configuration' }).textContent).toMatch(/applied immediately/);
    });
});

test('the signal generator is added from the graph menu and started from its block', async () => {
    const sourceEndpointId = 'test-signal:source';
    const destinationEndpointId = 'physical:interface-1:output:1';
    await withClockApp({ ...state, apiVersion: '2.0', testSignal: { active: false, frequencyHz: 1000, levelDbfs: -30 } }, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        expect(container.querySelector(`[data-port-id="${sourceEndpointId}"]`)).toBeNull();
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Add signal generator');
        const port = container.querySelector(`[data-port-id="${sourceEndpointId}"]`);
        expect(port?.textContent).toContain('Fixed sine');
        const generator = getByRole(graph(container), 'region', { name: 'Signal generator' });
        expect(generator.getAttribute('aria-label')).toBe('Signal generator');
        expect(within(getByRole(container, 'group', { name: 'Routing graph controls' })).queryByRole('group', { name: 'Signal generator controls' })).toBeNull();
        await act(async () => port.click());
        const output = container.querySelector(`[data-port-id="${destinationEndpointId}"]`);
        expect(output).not.toBeNull();
        await act(async () => output.click());
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            routes: [expect.objectContaining({ sourceEndpointId, destinationEndpointId })]
        }));
        await act(async () => button(generator, 'Start test signal').click());
        expect(window.vasio.startTestSignal).toHaveBeenCalledWith();
    });
});

test('a saved test route reveals the generator when opening the graph', async () => {
    const route = { id: 'test-route', sourceEndpointId: 'test-signal:source',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    await withClockApp({ ...state, apiVersion: '2.0', routes: [], configuredRoutes: [route], testSignal: { active: false } }, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        expect(container.querySelector('[data-port-id="test-signal:source"]')).not.toBeNull();
    });
});

test('subject tabs isolate API and analysis while keeping the console draft', async () => {
    await withClockApp(state, async container => {
        const section = async name => act(async () => Simulate.click(sectionButton(container, name)));
        await section('API and Swagger');
        expect(container.querySelector('#api-panel-swagger').hidden).toBe(false);
        expect(container.querySelector('#api-panel-console').hidden).toBe(true);
        await act(async () => Simulate.click(container.querySelector('#api-tab-console')));
        await act(async () => Simulate.change(getByRole(container, 'textbox', { name: 'Message JSON' }), { target: { value: '{"id":"kept"}' } }));
        await act(async () => Simulate.click(container.querySelector('#api-tab-websocket')));
        expect(container.querySelector('#api-panel-console').hidden).toBe(true);
        await act(async () => Simulate.click(container.querySelector('#api-tab-console')));
        expect(getByRole(container, 'textbox', { name: 'Message JSON' }).value).toBe('{"id":"kept"}');
        expect(window.vasio.startTestSignal).not.toHaveBeenCalled();
        await section('Analysis');
        expect(container.querySelector('#analysis-panel-timeline').hidden).toBe(false);
        expect(container.querySelector('#analysis-panel-correlation').hidden).toBe(true);
        await act(async () => Simulate.click(container.querySelector('#analysis-tab-correlation')));
        expect(container.querySelector('#analysis-panel-correlation').hidden).toBe(false);
        expect(tabPanel(container, 'Timeline').hidden).toBe(true);
    });
});

test('WASAPI field help preserves the bridge draft and live counters stay outside device setup', async () => {
    const bridge = { id: 'mic', kind: 'capture', endpointId: 'input-1', enabled: false, bufferDuration100ns: 0 };
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: [bridge], wasapiDevices: [],
        wasapiBridges: [{ id: 'mic', state: 'stopped', health: { bufferedFrames: 12, rejectedFrames: 4, silencedFrames: 8 } }] }, async container => {
        await act(async () => Simulate.click(container.querySelector('#setup-tab-wasapi')));
        expect(container.querySelector('#wasapi-panel-devices').textContent).not.toContain('Frames currently queued');
        await act(async () => Simulate.click(container.querySelector('#wasapi-tab-status')));
        expect(container.querySelector('#wasapi-panel-status').hidden).toBe(false);
        expect(tabPanel(container, 'Live status').textContent).toContain('Frames currently queued12');
        await act(async () => Simulate.click(container.querySelector('#wasapi-tab-devices')));
        await act(async () => Simulate.click(button(container, 'Configure mic')));
        const dialog = document.querySelector('[aria-label="Configure Windows audio bridge"]');
        const help = dialog.querySelector('[aria-label="How do the bridge scopes differ?"]');
        help.focus();
        await act(async () => Simulate.click(help));
        expect(helpDialog()).not.toBeNull();
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(helpDialog()).toBeNull();
        expect(document.querySelector('[aria-label="Configure Windows audio bridge"]')).toBe(dialog);
        expect(dialog.querySelector('[aria-label="Bridge ID"]').value).toBe('mic');
        expect(document.activeElement).toBe(help);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('native audio status opens only from graph menu and never sends configuration', async () => {
    const nativeAudio = { enabled: true, state: 'denied', attached: false, masterRunning: true,
        nativeFormat: { sampleRate: 48000, channels: 2, sampleType: 'pcm32' }, graphFormat: null,
        systemError: 5, health: {} };
    await withClockApp({ ...state, apiVersion: '2.0', nativeAudio }, async container => {
        expect(document.querySelector('[aria-label="TimoxVasio virtual sound card"]')).toBeNull();
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'TimoxVasio virtual sound card…');
        const dialog = document.querySelector('[role="dialog"][aria-label="TimoxVasio virtual sound card"]');
        expect(dialog).not.toBeNull();
        expect(dialog.textContent).toContain('Access denied');
        expect(dialog.textContent).toContain('48000 Hz');
        expect(dialog.textContent).toContain('Windows error: 5');
        expect(dialog.querySelectorAll('input,select')).toHaveLength(0);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(window.vasio.startTestSignal).not.toHaveBeenCalled();
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(document.querySelector('[aria-label="TimoxVasio virtual sound card"]')).toBeNull();
    });
});

test('native status waits for a fresh snapshot after reconnection', async () => {
    const initial = { ...state, nativeAudio: { state: 'running', enabled: true,
        nativeFormat: { sampleRate: 48000, channels: 2 }, graphFormat: { sampleRate: 44100, channels: 2, maxQuantum: 128 } } };
    await withClockApp(initial, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'TimoxVasio virtual sound card…');
        const dialog = () => document.querySelector('[aria-label="TimoxVasio virtual sound card"]');
        expect(dialog().textContent).toContain('44100 Hz');
        await act(async () => window.vasio.onDisconnect.mock.calls[0][0]());
        expect(dialog().textContent).toContain('Connection lost');
        let resolveState;
        window.vasio.getState.mockImplementation(() => new Promise(resolve => { resolveState = resolve; }));
        await act(async () => window.electronAPI.onEngineConnection.mock.calls[0][0]({ connected: true }));
        expect(dialog().textContent).toContain('Connection lost');
        expect(dialog().textContent).not.toContain('44100 Hz');
        await act(async () => window.vasio.onDisconnect.mock.calls[0][0]());
        await act(async () => { resolveState(initial); await Promise.resolve(); });
        expect(dialog().textContent).toContain('Connection lost');
        expect(dialog().textContent).not.toContain('44100 Hz');
        await act(async () => window.electronAPI.onEngineConnection.mock.calls[0][0]({ connected: true }));
        await act(async () => { resolveState({ ...initial, nativeAudio: { ...initial.nativeAudio, state: 'unavailable', graphFormat: null } }); await Promise.resolve(); });
        expect(dialog().textContent).toContain('Unavailable');
        expect(dialog().textContent).not.toContain('44100 Hz');
    });
});

test('API 2.0 bridges create, edit, disable and remove through context actions and preserve routes', async () => {
    const initial = { ...state, apiVersion: '2.0', configurationRevision: 7, configuredWasapiBridges: [],
        wasapiBridges: [], wasapiDevices: [{ id: 'mic-device', name: 'Desk microphone', flow: 'capture', state: 1,
            mixFormat: null, error: 'Unsupported device format' }], wasapiInventoryError: null };
    await withClockApp(initial, async container => {
        const button = text => [...document.querySelectorAll('button')].find(item => item.textContent === text);
        expect(container.textContent).toContain('Windows audio');
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Add Windows audio bridge…');
        const field = name => document.querySelector(`[aria-label="${name}"]`);
        await act(async () => Simulate.change(field('Bridge ID'), { target: { value: 'desk' } }));
        await act(async () => Simulate.change(document.querySelector('input[name="wasapi-endpoint"][value="mic-device"]'), { target: { checked: true } }));
        expect(document.querySelector('[role="dialog"]').textContent).toContain('Unsupported device format');
        await act(async () => Simulate.click(button('Save bridge')));
        expect(container.querySelector('[data-node-key="wasapi:desk"]')).not.toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="wasapi:desk"]'), 'Configure Windows audio bridge…');
        await act(async () => Simulate.change(field('Bridge selection'), { target: { value: 'default' } }));
        await act(async () => Simulate.change(field('Default endpoint role'), { target: { value: 'communications' } }));
        await act(async () => Simulate.change(field('Bridge enabled'), { target: { checked: false } }));
        await act(async () => Simulate.click(button('Save bridge')));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({ expectedConfigurationRevision: 8,
            wasapiBridges: [{ id: 'desk', kind: 'capture', enabled: false, defaultRole: 'communications', bufferDuration100ns: 0 }] }));
    });
    const bridge = { id: 'desk', kind: 'capture', endpointId: 'mic-device', enabled: false, bufferDuration100ns: 0 };
    const route = { id: 'saved', sourceEndpointId: 'wasapi:desk:input:1', destinationEndpointId: 'virtual:TimoxVasio:42@4200:input:1', gainDb: 0, mute: false };
    for (const enabled of [true, false]) {
        await withClockApp({ ...initial, configuredWasapiBridges: [{ ...bridge, enabled }], configuredRoutes: [route] }, async container => {
            await act(async () => Simulate.click(sectionButton(container, 'Routing')));
            await chooseContextAction(container.querySelector('[data-node-key="wasapi:desk"]'), 'Remove Windows audio bridge…');
            await act(async () => Simulate.click(button(document.body, enabled ? 'Disable and keep connections' : 'Enable and keep connections')));
            expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
                wasapiBridges: [{ ...bridge, enabled: !enabled }], routes: [route]
            }));
        });
    }
    await withClockApp({ ...initial, configuredWasapiBridges: [bridge], configuredRoutes: [route] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(container.querySelector('[data-node-key="wasapi:desk"]'), 'Remove Windows audio bridge…');
        expect(document.querySelector('[role="dialog"]').textContent).toContain('1 saved connection');
        await act(async () => Simulate.click(button(document.body, 'Remove bridge and its connections')));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({ wasapiBridges: [], routes: [] }));
    });
});

test('Audio Setup separates ASIO, Clock and WASAPI and keeps pending clock edits between tabs', async () => {
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: [], wasapiBridges: [], wasapiDevices: [] }, async container => {
        const tabs = () => [...container.querySelectorAll('[role="tablist"][aria-label="Audio setup categories"] [role="tab"]')];
        expect(tabs().map(tab => tab.textContent)).toEqual(['ASIO', 'Clock', 'WASAPI', 'Diagnostic']);
        expect(container.querySelector('#setup-asio').hidden).toBe(false);
        expect(container.querySelector('#setup-clock').hidden).toBe(true);
        await act(async () => Simulate.click(tabs()[1]));
        expect(container.querySelector('#setup-asio').hidden).toBe(true);
        expect(container.querySelector('#setup-clock').hidden).toBe(false);
        expect(container.querySelector('#setup-clock').textContent).not.toContain('Which clock should I choose');
        await act(async () => Simulate.click(container.querySelector('[aria-label="Help with Clock"]')));
        expect(helpDialog().textContent).toContain('not MIDI tempo');
        expect(helpDialog().textContent).toContain('Windows playback (WASAPI) can supply the clock');
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(helpDialog()).toBeNull();
        await act(async () => Simulate.change(container.querySelector('[aria-label="Clock source"]'), { target: { value: 'software' } }));
        await act(async () => Simulate.change(container.querySelector('[aria-label="Software sample rate"]'), { target: { value: '96000' } }));
        await act(async () => Simulate.click(tabs()[2]));
        expect(container.querySelector('#setup-wasapi').hidden).toBe(false);
        await act(async () => Simulate.keyDown(tabs()[2], { key: 'ArrowLeft' }));
        expect(container.querySelector('#setup-clock').hidden).toBe(false);
        expect(container.querySelector('[aria-label="Software sample rate"]').value).toBe('96000');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('Audio Setup saves an unavailable endpoint offline without trying to enable audio', async () => {
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: [], wasapiBridges: [],
        wasapiDevices: [{ id: 'offline-output', name: 'Output 3/4 (Interface)', flow: 'render', state: 4, mixFormat: null }] }, async container => {
        await activateTab(container, 'WASAPI');
        await act(async () => Simulate.change(getByRole(container, 'checkbox', { name: /^Show unavailable endpoints/ }), { target: { checked: true } }));
        await act(async () => Simulate.click(container.querySelector('[data-endpoint-id="offline-output"] button')));
        const dialog = document.querySelector('[aria-label="Configure Windows audio bridge"]');
        const enabled = dialog.querySelector('[aria-label="Bridge enabled"]');
        const save = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Save bridge');
        expect(enabled.checked).toBe(false);
        expect(dialog.textContent).toContain('save this endpoint offline');
        expect(save.disabled).toBe(false);
        await act(async () => Simulate.change(enabled, { target: { checked: true } }));
        expect(save.disabled).toBe(true);
        expect(dialog.textContent).toContain('Turn off Enabled');
        await act(async () => Simulate.change(enabled, { target: { checked: false } }));
        await act(async () => Simulate.click(save));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            wasapiBridges: [{ id: 'render_1', kind: 'render', endpointId: 'offline-output', enabled: false, bufferDuration100ns: 0 }]
        }));
    });
});

test.each(['render', 'endpointLoopback'])('Windows bridge %s selects render endpoints and supports default roles', async kind => {
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: [], wasapiBridges: [],
        wasapiDevices: [{ id: 'speaker', name: 'Speakers', flow: 'render', state: 1 }, { id: 'mic', name: 'Microphone', flow: 'capture', state: 1 }] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Add Windows audio bridge…');
        const field = name => document.querySelector(`[aria-label="${name}"]`);
        await act(async () => Simulate.change(field('Bridge ID'), { target: { value: kind } }));
        await act(async () => Simulate.change(document.querySelector('input[name="wasapi-bridge-scope"]'), { target: { checked: true } }));
        await act(async () => Simulate.change(document.querySelector(`input[name="wasapi-device-mode"][value="${kind}"]`), { target: { checked: true } }));
        expect([...document.querySelectorAll('input[name="wasapi-endpoint"]')].map(option => option.value)).toEqual(['speaker']);
        await act(async () => Simulate.change(field('Bridge selection'), { target: { value: 'default' } }));
        await act(async () => Simulate.change(field('Default endpoint role'), { target: { value: 'multimedia' } }));
        await act(async () => Simulate.click(button(document.body, 'Save bridge')));
        expect(window.vasio.applyConfiguration.mock.calls[0][0].wasapiBridges).toEqual([
            { id: kind, kind, enabled: true, defaultRole: 'multimedia', bufferDuration100ns: 0 }]);
    });
});

test.each([0, 1, 123456, 10000000])('Windows bridge duration shows milliseconds and preserves API precision (%i)', async duration => {
    const bridge = { id: 'speakers', kind: 'render', enabled: true, defaultRole: 'multimedia', bufferDuration100ns: duration };
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: [bridge], wasapiBridges: [], wasapiDevices: [] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const open = () => chooseContextAction(container.querySelector('[data-node-key="wasapi:speakers"]'), 'Configure Windows audio bridge…');
        const save = () => Simulate.click(button(document.body, 'Save bridge'));
        await open();
        expect(document.querySelector('[aria-label="Bridge buffer duration (ms)"]').value).toBe(String(duration / 10000));
        await act(async () => save());
        expect(window.vasio.applyConfiguration.mock.calls[0][0].wasapiBridges[0].bufferDuration100ns).toBe(duration);
        await open();
        const field = document.querySelector('[aria-label="Bridge buffer duration (ms)"]');
        await act(async () => Simulate.change(field, { target: { value: '1000.1' } }));
        expect(button(document.body, 'Save bridge').disabled).toBe(true);
        await act(async () => Simulate.change(field, { target: { value: '10' } }));
        await act(async () => save());
        expect(window.vasio.applyConfiguration.mock.calls[1][0].wasapiBridges[0].bufferDuration100ns).toBe(100000);
    });
});

test('input and output bridges of one Windows device share a block; a copy keeps its own', async () => {
    const desired = [
        { id: 'mic', kind: 'capture', endpointId: 'box-in', enabled: true, bufferDuration100ns: 0 },
        { id: 'out', kind: 'render', endpointId: 'box-out', enabled: true, bufferDuration100ns: 0 },
        { id: 'copy', kind: 'endpointLoopback', endpointId: 'box-out', enabled: true, bufferDuration100ns: 0 }];
    const runtime = desired.map(bridge => {
        const capture = bridge.kind !== 'render', direction = capture ? 'input' : 'output';
        return { id: bridge.id, state: 'running', effectiveInfo: { endpointId: bridge.endpointId },
            [capture ? 'inputEndpoints' : 'outputEndpoints']: [{ id: `wasapi:${bridge.id}:${direction}:1`, name: bridge.id, direction, channel: 1 }] };
    });
    const wasapiDevices = [
        { id: 'box-in', name: 'Microphone (USB Box)', flow: 'capture', state: 1, containerId: '{box}' },
        { id: 'box-out', name: 'Speakers (USB Box)', flow: 'render', state: 1, containerId: '{box}' }];
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: desired, wasapiBridges: runtime, wasapiDevices }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.querySelector('[data-node-key="wasapi:mic"]')).toBeNull();
        expect(container.querySelector('[data-node-key="wasapi:out"]')).toBeNull();
        const node = container.querySelector('[data-node-key="wasapi-device:{box}"]');
        expect(node).not.toBeNull();
        expect(node.getAttribute('aria-label')).toBe('USB Box');
        await act(async () => Simulate.click(node.querySelector('.patchbay-unused-ports')));
        expect([...node.querySelectorAll('.patchbay-port-heading')].map(item => item.textContent)).toEqual(['Hardware outputs', 'Hardware inputs']);
        expect(node.querySelector('[data-port-id="wasapi:out:output:1"][data-side="destination"]')).not.toBeNull();
        expect(node.querySelector('[data-port-id="wasapi:mic:input:1"][data-side="source"]')).not.toBeNull();
        expect(container.querySelector('[data-node-key="wasapi:copy"]')).not.toBeNull();
        await chooseContextAction(node, 'Configure Windows audio bridge (output · out)…');
        expect(document.querySelector('[aria-label="Bridge ID"]').value).toBe('out');
    });
});

test('WASAPI capture and render routes apply stable ports while loopback self-render and disabled capture are unavailable', async () => {
    const desired = [
        { id: 'mic', kind: 'capture', endpointId: 'microphone', enabled: true, bufferDuration100ns: 0 },
        { id: 'speakers', kind: 'render', endpointId: 'speaker', enabled: true, bufferDuration100ns: 0 },
        { id: 'loop', kind: 'endpointLoopback', endpointId: 'speaker', enabled: true, bufferDuration100ns: 0 },
        { id: 'off', kind: 'capture', endpointId: 'microphone', enabled: false, bufferDuration100ns: 0 }];
    const runtime = desired.map(bridge => {
        const capture = bridge.kind !== 'render', direction = capture ? 'input' : 'output';
        return { id: bridge.id, state: bridge.enabled ? 'running' : 'disabled', effectiveInfo: { endpointId: bridge.endpointId },
            [capture ? 'inputEndpoints' : 'outputEndpoints']: [{ id: `wasapi:${bridge.id}:${direction}:1`, name: bridge.id, direction, channel: 1 }] };
    });
    await withClockApp({ ...state, apiVersion: '2.0', configuredWasapiBridges: desired, wasapiBridges: runtime, wasapiDevices: [] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await addFromMenu(container, 'wasapi:mic:input:1', 'virtual:TimoxVasio:42:input:1');
        await addFromMenu(container, 'virtual:TimoxVasio:42:output:1', 'wasapi:speakers:output:1');
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Create a new connection');
        const field = name => document.querySelector(`[aria-label="${name}"]`);
        await act(async () => Simulate.change(field('Quick route source'), { target: { value: 'wasapi:loop' } }));
        expect([...field('Quick route destination').options].map(option => option.value)).not.toContain('wasapi:speakers');
        await act(async () => Simulate.change(field('Quick route source'), { target: { value: 'wasapi:off' } }));
        expect(addConnectionDialog().getByRole('button', { name: /Add routes?/ }).disabled).toBe(true);
        await act(async () => Simulate.click([...document.querySelector('[role="dialog"]').querySelectorAll('button')].find(button => button.textContent === 'Close')));
        expect(window.vasio.applyConfiguration.mock.calls.at(-1)[0]).toEqual(expect.objectContaining({ wasapiBridges: desired,
            routes: [expect.objectContaining({ sourceEndpointId: 'wasapi:mic:input:1', destinationEndpointId: 'virtual:TimoxVasio:42@4200:input:1' }),
                expect.objectContaining({ sourceEndpointId: 'virtual:TimoxVasio:42@4200:output:1', destinationEndpointId: 'wasapi:speakers:output:1' })] }));
    });
});

test('PWAR settings open from the graph menu without changing audio configuration', async () => {
    await withClockApp(state, async container => {
        window.vasio.pwarModuleInstalled = true;
        window.vasio.getPwarClient = jest.fn().mockResolvedValue({ status: 200, body: { client: {} } });
        window.vasio.getPwarSettings = jest.fn().mockResolvedValue({ status: 200,
            body: { address: '192.168.66.2', port: 8321, exists: false } });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Manage PWAR client…');
        expect(document.querySelector('[aria-label="PWAR network audio"]')).not.toBeNull();
        expect(window.vasio.getPwarClient).toHaveBeenCalledWith();
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(window.vasio.startTestSignal).not.toHaveBeenCalled();
    });
});

test('the routing graph has no PWAR action when the module is absent', async () => {
    await withClockApp(state, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.contextMenu(getByRole(container, 'region', { name: 'Graphical connections' }), { clientX: 100, clientY: 100 }));
        expect(getByRole(document.body, 'menu').textContent).not.toContain('Manage PWAR client');
    });
});

test('without ASIO the setup shortcut opens Routing and only the graph menu opens the bridge form', async () => {
    await withClockApp({ ...state, physicalDrivers: [], configuredWasapiBridges: [],
        engine: { ...state.engine, state: 'idle', physicalDriverId: null } }, async container => {
        expect(container.textContent).toContain('No external ASIO driver detected');
        expect(container.textContent).toContain('Add Windows audio bridge…');
        await act(async () => Simulate.click(button(container, 'Open Routing for WASAPI')));
        const graph = getByRole(container, 'region', { name: 'Graphical connections' });
        expect(document.querySelector('[aria-label="Configure Windows audio bridge"]')).toBeNull();
        await chooseContextAction(graph, 'Add Windows audio bridge…');
        expect(document.querySelector('[aria-label="Configure Windows audio bridge"]')).not.toBeNull();
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('primary bridge without a sound card explains how to recover and cannot start', async () => {
    await withClockApp({ ...state, physicalDrivers: [], wasapiDevices: [
        { id: 'phones', flow: 'render', name: 'USB headphones', state: 8 },
        { id: 'input', flow: 'capture', name: 'Mic', state: 2 }
    ], engine: { ...state.engine, physicalDriverId: null } }, async container => {
        await act(async () => Simulate.change(container.querySelector('[aria-label="Physical ASIO driver"]'),
            { target: { value: 'primary-bridge' } }));
        expect(container.textContent).toContain('No usable playback output');
        expect(container.textContent).toContain('Unavailable outputs (1)');
        expect(container.textContent).toContain('USB headphones · Unplugged');
        expect(applyButton(container).disabled).toBe(true);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('first startup offers both paths without applying settings and can be reopened', async () => {
    await withClockApp({ ...state, configurationRevision: 0, engine: { ...state.engine, state: 'idle', physicalDriverId: null } }, async container => {
        expect(button(container, 'Find my Windows output')).not.toBeNull();
        await act(async () => Simulate.click(button(container, 'Close guide')));
        expect(queryByRole(container, 'button', { name: 'Find my Windows output' })).toBeNull();
        await act(async () => Simulate.click(button(container, 'Setup assistant')));
        expect(container.textContent).toContain('One ASIO driver detected');
        await act(async () => Simulate.click(button(container, 'Use Interface réelle')));
        expect(container.querySelector('[aria-label="Physical ASIO driver"]').value).toBe('interface-1');
        expect(container.querySelector('#setup-asio').hidden).toBe(false);
        expect(container.textContent).toContain('2 · Set up your device');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('first startup asks which ASIO interface to use, excluding Windows outputs', async () => {
    const driver = state.physicalDrivers[0];
    const physicalDrivers = [driver, { ...driver, id: 'wasapi-0078', name: 'HDMI' },
        { ...driver, id: 'usb', name: 'USB interface' }];
    await withClockApp({ ...state, physicalDrivers, engine: { ...state.engine, state: 'idle', physicalDriverId: null } }, async container => {
        const picker = container.querySelector('[aria-label="Physical ASIO driver"]');
        expect(container.textContent).toContain('2 ASIO drivers detected');
        expect(queryByRole(container, 'button', { name: 'Use HDMI' })).toBeNull();
        expect(picker.value).toBe('');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        await act(async () => Simulate.click(button(container, 'Use USB interface')));
        expect(picker.value).toBe('usb');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({ physicalDriverId: 'usb' }));
    });
});

test('reopening the guide keeps the configured ASIO device and its format', async () => {
    await withClockApp(state, async container => {
        await act(async () => Simulate.click(button(container, 'Setup assistant')));
        await act(async () => Simulate.click(button(container, 'Use Interface réelle')));
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('first startup explains a silent output, rejects playback errors and requires a new confirmation after switching', async () => {
    const outputs = ['wasapi-0078', 'wasapi-0079'].map(id => ({ ...state.physicalDrivers[0], id, name: 'USB' }));
    const testWasapiOutput = jest.fn().mockRejectedValueOnce(new Error('Output busy'))
        .mockImplementation(async driverId => ({ driverId }));
    await withClockApp({ ...state, physicalDrivers: outputs, engine: { ...state.engine, state: 'idle', physicalDriverId: null } }, async container => {
        expect(button(container, 'Choose an ASIO interface').disabled).toBe(true);
        await act(async () => Simulate.click(button(container, 'Find my Windows output')));
        const choose = value => act(async () => Simulate.change(container.querySelector('[aria-label="Windows playback device"]'), { target: { value } }));
        const click = label => act(async () => Simulate.click(button(container, label)));
        await choose(outputs[0].id);
        expect(testWasapiOutput).not.toHaveBeenCalled();
        await click('Test sound');
        expect(container.textContent).toContain('Output busy');
        expect(applyButton(container).disabled).toBe(true);
        await click('Test sound');
        await click('Silent or wrong device');
        expect(container.textContent).toContain('Windows volume mixer');
        expect(applyButton(container).disabled).toBe(true);
        await click('Test sound');
        await click('I heard both notes here');
        expect(applyButton(container).disabled).toBe(false);
        await choose(outputs[1].id);
        expect(applyButton(container).disabled).toBe(true);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    }, { testWasapiOutput });
});

test('a late test reply cannot confirm another output after a device change', async () => {
    let finish;
    const testWasapiOutput = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    const output = { ...state.physicalDrivers[0], id: 'wasapi-0078' };
    await withClockApp({ ...state, physicalDrivers: [...state.physicalDrivers, output] }, async container => {
        expect(queryByRole(container, 'button', { name: 'Find my Windows output' })).toBeNull();
        await act(async () => Simulate.change(container.querySelector('[aria-label="Physical ASIO driver"]'),
            { target: { value: 'primary-bridge' } }));
        await act(async () => Simulate.change(container.querySelector('[aria-label="Windows playback device"]'),
            { target: { value: output.id } }));
        await act(async () => Simulate.click(button(container, 'Test sound')));
        expect(button(container, 'Playing…').disabled).toBe(true);
        await act(async () => Simulate.click(button(container, 'Discard pending edits')));
        await act(async () => finish({ driverId: output.id }));
        expect(container.textContent).not.toContain('I heard both notes here');
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    }, { testWasapiOutput });
});

test('first run leads to routing only once the engine confirms playback', async () => {
    const output = { ...state.physicalDrivers[0], id: 'wasapi-0078' };
    const initial = { ...state, physicalDrivers: [output], configurationRevision: 0,
        engine: { ...state.engine, state: 'idle', physicalDriverId: null, clockSource: { kind: 'asio' } } };
    let current = initial;
    await withClockApp(initial, async container => {
        const click = label => act(async () => Simulate.click(button(container, label)));
        await click('Find my Windows output');
        await act(async () => Simulate.change(container.querySelector('[aria-label="Windows playback device"]'),
            { target: { value: output.id } }));
        await click('Test sound');
        await click('I heard both notes here');
        expect(container.textContent).not.toContain('3 · Connect your application');
        await click('Apply configuration');
        expect(container.textContent).toContain('3 · Connect your application');
        await click('Open Routing');
        expect(graph(container)).not.toBeNull();
    }, {
        testWasapiOutput: async driverId => ({ driverId }),
        getState: jest.fn(async () => current),
        applyConfiguration: jest.fn(async config => {
            current = { ...initial, configurationRevision: 1, engine: { ...initial.engine, state: 'running',
                physicalDriverId: config.physicalDriverId, clockSource: config.clockSource } };
        })
    });
});

test('primary bridge requires an explicit output even with ASIO and a Windows default', async () => {
    const output = { ...state.physicalDrivers[0], id: 'wasapi-0078', name: 'Speakers (Windows multimedia default)' };
    const other = { ...output, id: 'wasapi-0079', name: 'HDMI' };
    await withClockApp({ ...state, physicalDrivers: [...state.physicalDrivers, other, output], configuredWasapiBridges: [] }, async container => {
        await act(async () => Simulate.change(container.querySelector('[aria-label="Physical ASIO driver"]'),
            { target: { value: 'primary-bridge' } }));
        expect(container.querySelector('#setup-wasapi').hidden).toBe(false);
        const picker = container.querySelector('[aria-label="Windows playback device"]');
        expect(picker.value).toBe('');
        expect(applyButton(container).disabled).toBe(true);
        await act(async () => Simulate.change(picker, { target: { value: output.id } }));
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(applyButton(container).disabled).toBe(true);
        await act(async () => Simulate.click(button(container, 'Test sound')));
        expect(window.vasio.testWasapiOutput).toHaveBeenCalledWith(output.id);
        expect(applyButton(container).disabled).toBe(true);
        await act(async () => Simulate.click(button(container, 'I heard both notes here')));
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(applyButton(container).disabled).toBe(false);
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            physicalDriverId: output.id, clockSource: { kind: 'wasapiShared' }, wasapiBridges: [], routes: [] }));
    }, { testWasapiOutput: jest.fn(async driverId => ({ driverId })) });
});

test('missing primary output never falls back to another device', async () => {
    const clockSource = { kind: 'wasapiShared' };
    await withClockApp({ ...state, physicalDrivers: [{ ...state.physicalDrivers[0], id: 'wasapi-0079' }],
        engine: { ...state.engine, clockSource, physicalDriverId: 'wasapi-0078' } }, async container => {
        await activateTab(container, 'WASAPI');
        expect(container.textContent).toContain('The saved output is unavailable');
        expect(container.querySelector('[aria-label="Windows playback device"]').value).toBe('');
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    });
});

test('Windows playback preserves the chosen endpoint across modes', async () => {
    const output = { ...state.physicalDrivers[0], id: 'wasapi-0078', name: 'Speakers' };
    const windows = { ...state, physicalDrivers: [output], engine: { ...state.engine, state: 'running',
        physicalDriverId: output.id, clockSource: { kind: 'wasapiShared' } } };
    await withClockApp(windows, async container => {
        const source = container.querySelector('[aria-label="Clock source"]');
        await act(async () => Simulate.click(button(container, 'Configure primary bridge')));
        expect(source.value).toBe('wasapiShared');
        expect(container.querySelector('[aria-label="Windows playback device"]').value).toBe(output.id);
        await act(async () => Simulate.change(source, { target: { value: 'wasapiExclusive' } }));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            clockSource: { kind: 'wasapiExclusive' }, physicalDriverId: output.id, sampleRate: null, bufferFrames: null }));
    });
});

test('software clock stages explicit format and applies without a physical driver', async () => {
    await withClockApp(state, async container => {
        const source = container.querySelector('[aria-label="Clock source"]');
        expect(source).not.toBeNull();
        await act(async () => Simulate.change(source, { target: { value: 'software' } }));
        expect(container.querySelector('[aria-label="Software sample rate"]').value).toBe('48000');
        expect(container.querySelector('[aria-label="Software quantum"]').value).toBe('256');
        await act(async () => Simulate.change(container.querySelector('[aria-label="Software sample rate"]'), { target: { value: '96000' } }));
        await act(async () => Simulate.change(container.querySelector('[aria-label="Software quantum"]'), { target: { value: '128' } }));
        window.vasio.getState.mockResolvedValueOnce(state).mockResolvedValue({ ...state,
            engine: { ...state.engine, state: 'running', clockSource: { kind: 'software' },
                physicalDriverId: null, sampleRate: 96000, bufferFrames: 128 } });
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            clockSource: { kind: 'software' }, physicalDriverId: null, sampleRate: 96000, bufferFrames: 128, routes: [] }));
        expect(getByRole(container, 'status', { name: 'Application notice' }).textContent).not.toContain('remains stopped');
    });
});

test('software clock applies with hardware routes preserved dormant and can keep the running source', async () => {
    const route = { id: 'keep', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    await withClockApp({ ...state, routes: [route] }, async container => {
        await activateTab(container, 'Clock');
        const source = container.querySelector('[aria-label="Clock source"]');
        expect(source).not.toBeNull();
        await act(async () => Simulate.change(source, { target: { value: 'software' } }));
        expect(applyButton(container).disabled).toBe(false);
        expect(container.textContent).toContain('physical connections remain saved');
        await act(async () => Simulate.click(button(container, 'Keep running clock')));
        expect(source.value).toBe('asio');
        await act(async () => Simulate.change(source, { target: { value: 'software' } }));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            physicalDriverId: null, clockSource: { kind: 'software' }, routes: [route] }));
    });
});

test('running software clock exposes reset and stop and excludes hardware from routing', async () => {
    await withClockApp({ ...state, engine: { ...state.engine, state: 'running', physicalDriverId: null,
        clockSource: { kind: 'software' } }, virtualDrivers: [{ ...state.virtualDrivers[0], clients: [] }] }, async container => {
        await activateTab(container, 'Diagnostic');
        expect(button(container, /Reset (software clock|physical driver)|Restarting clock/)).not.toBeNull();
        await act(async () => { Simulate.click(button(container, /Reset (software clock|physical driver)|Restarting clock/)); await new Promise(resolve => setTimeout(resolve, 170)); });
        expect(window.vasio.resetAudio).toHaveBeenCalledWith();
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.querySelector('[data-port-id="physical:interface-1:output:1"]')).toBeNull();
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        expect(getByText(container, /^Live observations/).parentElement.textContent).toContain('Software clock');
        expect(within(tabPanel(container, 'Audio callback')).getByRole('heading', { level: 2 }).textContent).toBe('Software clock callback');
        await act(async () => Simulate.click(sectionButton(container, 'Logs')));
        expect(queryByRole(container, 'button', { name: 'Stop audio engine' })).toBeNull();
    });
});

test('software clock rejects invalid formats and switching back to hardware resets the source', async () => {
    await withClockApp(state, async container => {
        const source = container.querySelector('[aria-label="Clock source"]');
        await act(async () => Simulate.change(source, { target: { value: 'software' } }));
        for (const value of ['0', '7999', '384001', '48000.5']) {
            await act(async () => Simulate.change(container.querySelector('[aria-label="Software sample rate"]'), { target: { value } }));
            expect(applyButton(container).disabled).toBe(true);
        }
        await act(async () => Simulate.change(source, { target: { value: 'asio' } }));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            physicalDriverId: 'interface-1' }));
        expect(window.vasio.applyConfiguration.mock.calls[0][0].clockSource?.kind || 'asio').toBe('asio');
    });
});

test('routing applies immediately, has no validation step and reports the result', async () => {
    await withClockApp(state, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        await addFromMenu(container, 'virtual:TimoxVasio:42:output:1', 'physical:interface-1:output:1');
        expect(window.vasio.applyConfiguration).toHaveBeenCalledTimes(1);
        expect(routingConfiguration(container).queryByRole('button', { name: 'Apply configuration' })).toBeNull();
        expect(routingConfiguration(container).queryByRole('button', { name: /Discard/ })).toBeNull();
        expect(getByRole(container, 'status', { name: 'Routing configuration' }).textContent).toMatch(/applied immediately/);
    });
});

test('quick routing suggests the next free stereo pair and applies each stereo pair immediately', async () => {
    const channels = [1, 2, 3, 4];
    const routedState = { ...state, physicalDrivers: [{ ...state.physicalDrivers[0],
        outputEndpoints: channels.map(channel => ({ id: `physical:interface-1:output:${channel}`,
            name: `Sortie ${channel}`, direction: 'output', channel })) }],
    virtualDrivers: [{ ...state.virtualDrivers[0],
        clients: [{ pid: 42, processStart: '4200', processName: 'AudioApp.exe', inputChannels: [], outputChannels: channels }],
        inputEndpoints: [],
        outputEndpoints: channels.map(channel => ({ id: `virtual:TimoxVasio:42:output:${channel}`,
            name: `AudioApp Out ${channel}`, direction: 'output', channel })) }] };
    await withClockApp(routedState, async container => {
        const applyConfiguration = window.vasio.applyConfiguration;
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.contextMenu(graph(container), { clientX: 100, clientY: 100 }));
        await act(async () => Simulate.click(within(getByRole(document.body, 'menu', { name: 'Graph actions' })).getByRole('menuitem', { name: 'Create a new connection' })));
        expect(queryByRole(document.body, 'dialog', { name: 'Add a connection' })).not.toBeNull();
        expect(addConnectionDialog().getByRole('status').textContent).toContain('1–2 → Interface réelle · Outputs 1–2');
        await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes?/ })));
        expect(addConnectionDialog().getByRole('status').textContent).toContain('3–4 → Interface réelle · Outputs 3–4');
        await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes?/ })));
        expect(getByRole(container, 'status', { name: 'Routing configuration' }).textContent).toMatch(/applied immediately/);
        expect(applyConfiguration).toHaveBeenCalledTimes(2);
        expect(applyConfiguration.mock.calls[1][0].routes.map(route => [
            route.sourceEndpointId, route.destinationEndpointId
        ])).toEqual([
            ['virtual:TimoxVasio:42@4200:output:1', 'physical:interface-1:output:1'],
            ['virtual:TimoxVasio:42@4200:output:2', 'physical:interface-1:output:2'],
            ['virtual:TimoxVasio:42@4200:output:3', 'physical:interface-1:output:3'],
            ['virtual:TimoxVasio:42@4200:output:4', 'physical:interface-1:output:4']
        ]);
    });
});





test('the header shows the on-demand engine state and offers a restart only on error', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const resetAudio = jest.fn().mockResolvedValue({ accepted: true });
    let emit = () => {};
    const getState = jest.fn().mockResolvedValue({ ...state, engine: { ...state.engine, state: 'idle' },
        virtualDrivers: [{ ...state.virtualDrivers[0], clients: [] }] });
    window.vasio = {
        getState,
        subscribeEvents: jest.fn(handler => { emit = handler; return () => {}; }), onDisconnect: jest.fn(() => () => {}),
        startAudio: jest.fn(), stopAudio: jest.fn(), resetAudio
    };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        const header = () => within(getByRole(container, 'banner'));
        expect(header().queryByRole('button', { name: 'Start audio engine' })).toBeNull();
        expect(header().queryByRole('button', { name: 'Stop audio engine' })).toBeNull();
        expect(header().queryByRole('button', { name: 'Restart engine' })).toBeNull();
        expect(getByRole(container, 'banner').textContent).toContain('Engine idle · starts when an application or PWAR uses TimoxVasio');
        const failed = { ...state.engine, state: 'error',
            lastError: { code: 'AUDIO_CONFIGURATION_FAILED', message: 'VASIO client is no longer attached to this engine', operation: 'apply' } };
        getState.mockResolvedValue({ ...state, engine: failed });
        await act(async () => { emit({ event: 'engine.status', payload: failed }); await new Promise(resolve => setTimeout(resolve, 50)); });
        expect(getByRole(container, 'banner').textContent).toContain('Engine error');
        const restart = header().getByRole('button', { name: 'Restart engine' });
        expect(restart.title).toContain('VASIO client is no longer attached to this engine');
        await act(async () => { Simulate.click(restart); await new Promise(resolve => setTimeout(resolve, 50)); });
        expect(resetAudio).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('resetting the physical driver keeps the saved configuration and does not apply the draft', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const resetAudio = jest.fn().mockResolvedValue({ accepted: true });
    const getState = jest.fn().mockResolvedValue({ ...state,
        engine: { ...state.engine, state: 'running', physicalDriverId: 'interface-1' } });
    window.vasio = { getState, resetAudio,
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await activateTab(container, 'Diagnostic');
        expect(container.querySelector('#setup-clock .engine-reset')).toBeNull();
        expect(button(container, 'Diagnose driver')).not.toBeNull();
        const reset = button(container, /Reset (software clock|physical driver)|Restarting clock/);
        expect(reset).not.toBeNull();
        await act(async () => { Simulate.click(reset); await new Promise(resolve => setTimeout(resolve, 200)); });
        expect(resetAudio).toHaveBeenCalledWith();
        expect(container.textContent).toContain('Pending edits were not applied');
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});

test('performance view distinguishes measured ASIO buffer pressure from missing observations', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const measured = { ...state, engine: { ...state.engine, state: 'running', sampleRate: 44100, bufferFrames: 512 },
        bufferHealth: { state: 'warning', sampleRate: 44100,
        bufferFrames: 512, windowDurationMs: 5000, callbackCount: 430,
        delayedStartCount: 7, processingOverrunCount: 6, blockPeriodNs: 11609977,
        worstProcessingNs: 12500000, worstMarginNs: -890023 } };
    window.vasio = { getState: jest.fn().mockResolvedValue(measured),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        expect(getByText(container, 'Buffer timing illustration').closest('details').open).toBe(false);
        expect(getByRole(container, 'tab', { name: 'Audio callback', selected: true })).toBeTruthy();
        expect(within(tabPanel(container, 'Help')).getByRole('region', { hidden: true })?.textContent).toContain('512 frames ÷ 44,100 frames/s = 11.61 ms');
        expect(within(tabPanel(container, 'Help')).getByRole('region', { hidden: true })?.textContent).toContain('A and B take turns at each callback');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Slowest callback');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Time available');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Delayed starts');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Processing overruns');
        expect(tabPanel(container, 'Audio callback')?.textContent).toContain('Callback timing incidents were observed.');
        expect(tabPanel(container, 'Audio callback')?.textContent).toContain('44100 Hz');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Processing overruns6');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Delayed starts7');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Over time0.89 ms');
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('performance view explains physical buffer measurements without suggesting another size', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const listeners = new Set();
    const onEvent = message => listeners.forEach(listener => listener(message));
    const measured = { ...state, engine: { ...state.engine, state: 'running', sampleRate: 48000, bufferFrames: 1024 },
        virtualDrivers: [{ ...state.virtualDrivers[0], clients: [{ ...state.virtualDrivers[0].clients[0],
            processCpuPercent: 6.25, processCpuWindowMs: 2000,
            activity: { available: true, stable: true, state: 'running', callbackCount: 123, exchangedFrames: 125952, lastCallbackAgeMs: 20 }
        }, { ...state.virtualDrivers[0].clients[0], pid: 43,
            activity: { available: true, stable: true, state: 'running', callbackCount: 456, exchangedFrames: 466944, lastCallbackAgeMs: 900 }
        }] }],
        routes: [{ id: 'test-route', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false }], bufferHealth: { state: 'healthy', sampleRate: 48000,
        bufferFrames: 1024, windowDurationMs: 5000, callbackCount: 235,
        delayedStartCount: 0, processingOverrunCount: 0, blockPeriodNs: 21333333,
        worstProcessingNs: 2500000, worstMarginNs: 18833333 },
        performanceMeasurements: { enabled: true, sampleEveryCallbacks: 16,
            window: { durationMs: 5000, clients: [{ processId: 42, driverId: 'TimoxVasio',
                hostCallback: { samples: 2, meanNs: 5000000, worstNs: 24000000 },
                ringWrite: null, ringWait: null, ringWaitDiscardedBlocks: 0 }],
            physical: { clientRead: null, routing: null, outputCopy: null } } } };
    window.vasio = { getState: jest.fn().mockResolvedValue(measured),
        subscribeEvents: jest.fn(handler => { listeners.add(handler); return () => listeners.delete(handler); }), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Logs')));
        expect(tabPanel(container, 'Audio callback')).toBeNull();
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        expect(getByText(container, /^Live observations/).parentElement.textContent).toContain('Interface réelle');
        expect(getByText(container, 'Buffer timing illustration').closest('details').open).toBe(false);
        expect(tabPanel(container, 'Stage measurements')?.textContent).toContain('ASIO application');
        expect(tabPanel(container, 'Stage measurements')?.textContent).toContain('Physical ASIO driver');
        expect(tabPanel(container, 'Stage measurements')?.textContent).toContain('shared ring');
        expect(tabPanel(container, 'Stage measurements')?.textContent).toContain('next physical callback');
        expect(tabPanel(container, 'Stage measurements')?.textContent).toContain('not measured');
        expect(tabPanel(container, 'Transport')?.textContent).toContain('AudioApp.exe output');
        expect(tabPanel(container, 'Applications')?.textContent).toContain('AudioApp.exe');
        expect(tabPanel(container, 'Applications')?.textContent).toContain('6.3%');
        expect(tabPanel(container, 'Applications')?.textContent).toContain('112.5%');
        expect(getByText(tabPanel(container, 'Applications'), 'Audio deadline exceeded in a sampled callback').textContent).toContain('Audio deadline exceeded');
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const lamps = [...within(graph(container)).getAllByRole('button', { name: /Open Performance for/ })];
        const lamp = lamps.find(button => button.getAttribute('aria-label').includes('PID 43'));
        expect(lamps.find(button => button.getAttribute('aria-label').includes('PID 42')).classList.contains('active')).toBe(true);
        expect(lamp.classList.contains('active')).toBe(false);
        expect(within(graph(container)).getAllByText(/^(In \d+\/|ASIO client connected)/).map(element => element.textContent).join(' ')).not.toContain('frames exchanged');
        await act(async () => Simulate.click(lamp));
        expect(container.querySelector('#performance-tab-applications').getAttribute('aria-selected')).toBe('true');
        const cards = within(tabPanel(container, 'Applications')).getAllByRole('article');
        expect(cards).toHaveLength(1);
        expect(getByRole(container, 'heading', { name: 'AudioApp.exe · PID 43' }).textContent).toContain('AudioApp.exe · PID 43');
        expect(cards[0].textContent).toContain('ASIO callbacks456');
        expect(cards[0].textContent).toContain('Frames exchanged466944');
        expect(within(cards[0]).getAllByRole('heading', { name: /ASIO callback rate|Exchanged frame rate/ })).toHaveLength(2);
        await act(async () => Simulate.click(button(container, 'Show all routed applications')));
        expect(within(tabPanel(container, 'Applications')).getByRole('article').textContent).toContain('PID 42');
        await act(async () => Simulate.click(container.querySelector('#performance-tab-callback')));
        expect(tabPanel(container, 'Transport')?.textContent).toContain('—');
        await act(async () => onEvent({ event: 'audio.meter', payload: { endpointId: 'virtual:TimoxVasio:42:output:1', peakDbfs: -12, underruns: 2, overruns: 1 } }));
        expect(within(tabPanel(container, 'Transport')).getByRole('table', { hidden: true })?.textContent).toContain('AudioApp.exe output21');
        expect(getByRole(container, 'img', { name: /of processing within/ })?.getAttribute('aria-label')).toContain('2.50 ms of processing within a 21.33 ms block');
        expect(tabPanel(container, 'Audio callback').textContent).toContain('5.0 s window');
        await act(async () => Simulate.click(button(container, /Reading these measurements/)));
        expect(helpDialog().textContent).toContain('Callback timing');
        expect(helpDialog().textContent).toContain('application-to-speaker latency');
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await act(async () => Simulate.click(container.querySelector('#performance-tab-applications')));
        await act(async () => Simulate.click(button(container, /Reading these measurements/)));
        expect(helpDialog().textContent).toContain('all logical processors');
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('performance view refreshes callback timing from audio.performance', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const first = { ...state, bufferHealth: null };
    const bufferHealth = { state: 'healthy', sampleRate: 48000,
        bufferFrames: 1024, windowDurationMs: 5000, callbackCount: 235,
        delayedStartCount: 0, processingOverrunCount: 0, blockPeriodNs: 21333333,
        worstProcessingNs: 43800, worstMarginNs: 21289533 };
    const listeners = [];
    window.vasio = { getState: jest.fn().mockResolvedValue(first),
        subscribeEvents: jest.fn(listener => { listeners.push(listener); return () => {}; }),
        onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        expect(tabPanel(container, 'Audio callback')?.textContent).toContain('No callback observation yet');
        await act(async () => listeners.forEach(listener => listener({ event: 'audio.performance',
            payload: { bufferHealth, performanceMeasurements: first.performanceMeasurements } })));
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('43.8 µs');
        expect(getByRole(container, 'group', { name: 'Callback measurements' })?.textContent).toContain('Callbacks observed235');
        expect(window.vasio.getState).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test.each(['Restore connections on the new driver', 'Keep current setup and end transfer', 'End transfer and select software clock'])(
    'release a pending transfer without reapplying audio using %s', async action => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    const route = { id: 'moved', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:new-card:output:1', gainDb: 0, mute: false };
    const old = { ...route, destinationEndpointId: 'physical:old-card:output:1' };
    const target = { id: 'new-card', name: 'New card', capabilitiesKnown: true,
        inputEndpoints: [], outputEndpoints: [{ id: route.destinationEndpointId, direction: 'output', channel: 1 }],
        sampleRates: [], bufferSizes: null };
    const routes = action.startsWith('Restore') ? [route] : [];
    window.localStorage.setItem('timoxvasio.hardware-transfer.v1', JSON.stringify({
        targetDriverId: target.id, routes: [old], backupPath: 'saved.json' }));
    window.vasio = { getState: jest.fn().mockResolvedValue({ ...state, engine: { ...state.engine, physicalDriverId: target.id },
        physicalDrivers: [target], configuredRoutes: routes, routes }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}), applyConfiguration: jest.fn() };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(getByRole(container, 'button', { name: action })));
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(window.localStorage.getItem('timoxvasio.hardware-transfer.v1')).toBeNull();
        if (action.startsWith('End transfer')) {
            const clock = getByRole(container, 'combobox', { name: 'Clock source' });
            expect(clock.disabled).toBe(false);
            expect(clock.value).toBe('software');
            expect(getByRole(container, 'button', { name: 'Apply configuration' }).disabled).toBe(false);
        } else {
            expect(getByRole(container, 'combobox', { name: 'Physical ASIO driver' }).disabled).toBe(false);
        }
    } finally {
        await act(async () => root.unmount());
        container.remove(); window.localStorage.clear(); delete window.vasio; delete window.electronAPI;
    }
});

test('switching physical drivers migrates existing hardware connections by channel', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    const physicalRoute = { id: 'hardware', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 3, mute: true };
    const virtualRoute = { id: 'virtual', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'virtual:TimoxVasio:42:input:1', gainDb: 0, mute: false };
    const driverState = { ...state, engine: { ...state.engine, physicalDriverId: 'interface-1' },
        physicalDrivers: [...state.physicalDrivers,
            { id: 'asio4all-1', name: 'ASIO4ALL v2', inputEndpoints: [], outputEndpoints: [],
                sampleRates: [], bufferSizes: null, capabilitiesKnown: false }],
        routes: [physicalRoute, virtualRoute], configuredRoutes: [physicalRoute, virtualRoute] };
    let currentState = driverState;
    const applyConfiguration = jest.fn().mockImplementation(async draft => {
        currentState = { ...currentState, engine: { ...currentState.engine, physicalDriverId: draft.physicalDriverId },
            physicalDrivers: currentState.physicalDrivers.map(driver => driver.id === 'asio4all-1'
                ? { ...driver, capabilitiesKnown: true, outputEndpoints: [
                    { id: 'physical:asio4all-1:output:1', name: 'ASIO4ALL Out 1', direction: 'output', channel: 1 }
                ] } : driver),
            routes: draft.routes, configuredRoutes: draft.routes };
        return { accepted: true };
    });
    window.vasio = { getState: jest.fn().mockImplementation(async () => currentState),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration, saveDriverBackup: jest.fn().mockResolvedValue('driver-backup.json') };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        const driverSelect = [...container.querySelectorAll('select')].find(select => select.value === 'interface-1');
        await act(async () => Simulate.change(driverSelect, { target: { value: '' } }));
        expect(getByRole(container, 'alert', { name: 'Physical driver change' }).textContent).toContain('choose a driver below');
        expect(button(container, /Back up and apply driver configuration|Choose a replacement driver first/).disabled).toBe(true);
        expect(button(container, /Back up and apply driver configuration|Choose a replacement driver first/).textContent).toBe('Choose a replacement driver first');
        await act(async () => Simulate.change(container.querySelector('[aria-label="Replacement physical ASIO driver"]'),
            { target: { value: 'asio4all-1' } }));
        expect(getByRole(container, 'alert', { name: 'Physical driver change' }).textContent).toContain('Physical driver change not applied');
        expect(button(container, /Back up and apply driver configuration|Choose a replacement driver first/).disabled).toBe(false);
        expect(applyButton(container).disabled).toBe(true);
        await act(async () => { Simulate.click(button(container, /Back up and apply driver configuration|Choose a replacement driver first/));
            await new Promise(resolve => setTimeout(resolve, 0)); });
        expect(applyConfiguration).toHaveBeenCalledTimes(2);
        expect(applyConfiguration.mock.calls[0][0].routes).toEqual([physicalRoute, virtualRoute]);
        expect(applyConfiguration.mock.calls[1][0].routes).toEqual([virtualRoute,
            { ...physicalRoute, destinationEndpointId: 'physical:asio4all-1:output:1' }]);
        expect(container.textContent).toContain('1 hardware connection transferred to ASIO4ALL v2');
        expect(window.localStorage.getItem('timoxvasio.hardware-transfer.v1')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove(); window.localStorage.clear();
        delete window.vasio; delete window.electronAPI;
    }
});

test.each(['switch', 'backup failure', 'existing recovery'])(
    'a missing channel is cleared only after a driver backup (%s)', async scenario => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    const route = { id: 'right', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:2', gainDb: 0, mute: false };
    const target = { id: 'new-card', name: 'New card', inputEndpoints: [], outputEndpoints: [],
        sampleRates: [], bufferSizes: null, capabilitiesKnown: false };
    const virtualRoute = { ...route, id: 'virtual',
        destinationEndpointId: 'virtual:TimoxVasio:42:input:1' };
    let currentState = { ...state, configurationRevision: 15, configuredRoutes: [route, virtualRoute], routes: [route, virtualRoute],
        physicalDrivers: [...state.physicalDrivers, target] };
    const knownTarget = { ...target, capabilitiesKnown: true,
        outputEndpoints: [{ id: 'physical:new-card:output:1' }] };
    if (scenario === 'existing recovery') {
        window.localStorage.setItem('timoxvasio.hardware-transfer.v1', JSON.stringify({
            targetDriverId: target.id, previousConfiguration: { physicalDriverId: 'interface-1', routes: [route, virtualRoute] },
            routes: [route]
        }));
        currentState = { ...currentState, engine: { ...state.engine, physicalDriverId: target.id },
            physicalDrivers: [...state.physicalDrivers, knownTarget] };
    }
    const saveDriverBackup = jest.fn().mockImplementation(async () => {
        if (scenario === 'backup failure') throw new Error('Backup disk is full');
        return 'driver-backup.json';
    });
    const applyConfiguration = jest.fn().mockImplementation(async draft => {
        expect(saveDriverBackup).toHaveBeenCalledTimes(1);
        expect(draft.expectedConfigurationRevision).toBe(currentState.configurationRevision);
        currentState = { ...currentState, engine: { ...currentState.engine, physicalDriverId: draft.physicalDriverId },
            configurationRevision: currentState.configurationRevision + 1,
            configuredRoutes: draft.routes, routes: draft.routes,
            physicalDrivers: [...state.physicalDrivers, knownTarget] };
        return { accepted: true };
    });
    window.vasio = { getState: jest.fn().mockImplementation(async () => currentState),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration, saveDriverBackup };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        if (scenario === 'existing recovery') {
            const archive = within(getByRole(container, 'alert', { name: 'Driver connection recovery' })).getAllByRole('button').find(button => button.textContent.includes('archive the old connections'));
            await act(async () => Simulate.click(archive));
        } else {
            await act(async () => Simulate.change([...container.querySelectorAll('select')]
                .find(select => select.value === 'interface-1'), { target: { value: 'new-card' } }));
            await act(async () => Simulate.click(button(container, /Back up and apply driver configuration|Choose a replacement driver first/)));
        }
        expect(saveDriverBackup).toHaveBeenCalledWith(expect.objectContaining({
            previousConfiguration: expect.objectContaining({ physicalDriverId: 'interface-1', routes: [route, virtualRoute] })
        }));
        if (scenario === 'backup failure') {
            expect(applyConfiguration).not.toHaveBeenCalled();
            expect(container.textContent).toContain('Backup disk is full');
        } else {
            expect(applyConfiguration).toHaveBeenCalledTimes(scenario === 'switch' ? 2 : 1);
            expect(applyConfiguration).toHaveBeenLastCalledWith(expect.objectContaining({
                physicalDriverId: 'new-card', routes: [virtualRoute]
            }));
            expect(container.textContent).toContain('driver-backup.json');
        }
        expect(queryByRole(container, 'alert', { name: 'Driver connection recovery' })).toBeNull();
        expect(window.localStorage.getItem('timoxvasio.hardware-transfer.v1')).toBeNull();
    } finally {
        await act(async () => root.unmount()); container.remove(); window.localStorage.clear();
        delete window.vasio; delete window.electronAPI;
    }
});

test.each([false, true])('failed hardware transfer restores software clock, dormant connections and bridges (bridges configured: %s)', async withBridges => {
    const bridges = [{ id: 'keep', kind: 'capture', defaultRole: 'console', enabled: false, bufferDuration100ns: 0 }];
    const route = { id: 'dormant-right', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:2', gainDb: -3, mute: false };
    const target = { id: 'new-card', name: 'New card', inputEndpoints: [], outputEndpoints: [],
        sampleRates: [], bufferSizes: null, capabilitiesKnown: false };
    let current = { ...state, ...(withBridges ? { configuredWasapiBridges: bridges, wasapiBridges: [], wasapiDevices: [] } : {}),
        engine: { ...state.engine, state: 'running', physicalDriverId: null,
        clockSource: { kind: 'software' }, sampleRate: 96000, bufferFrames: 128 },
        configuredRoutes: [route], routes: [], physicalDrivers: [target] };
    await withClockApp(current, async container => {
        window.vasio.getState.mockImplementation(async () => current);
        window.vasio.saveDriverBackup = jest.fn().mockResolvedValue('driver-backup.json');
        window.vasio.applyConfiguration.mockImplementation(async draft => {
            if (withBridges) expect(draft.wasapiBridges).toEqual(bridges);
            else expect(draft).not.toHaveProperty('wasapiBridges');
            if (draft.physicalDriverId === target.id && !draft.routes.length)
                throw new Error('Could not clear incompatible hardware routes');
            const knownEndpoints = new Set([
                ...current.physicalDrivers.flatMap(driver => [...driver.inputEndpoints, ...driver.outputEndpoints].map(endpoint => endpoint.id)),
                ...current.virtualDrivers.flatMap(driver => [...driver.inputEndpoints, ...driver.outputEndpoints].map(endpoint => endpoint.id)),
                ...current.configuredRoutes.flatMap(saved => [saved.sourceEndpointId, saved.destinationEndpointId])
            ]);
            if (draft.routes.some(saved => [saved.sourceEndpointId, saved.destinationEndpointId].some(endpoint => !knownEndpoints.has(endpoint))))
                throw new Error('UNKNOWN_ENDPOINT');
            current = { ...current, engine: { ...current.engine, physicalDriverId: draft.physicalDriverId,
                clockSource: draft.clockSource, sampleRate: draft.sampleRate, bufferFrames: draft.bufferFrames },
                configuredRoutes: draft.routes, routes: [], physicalDrivers: [
                    { ...target, capabilitiesKnown: true, outputEndpoints: [{ id: 'physical:new-card:output:1' }] }] };
            return { accepted: true };
        });
        await act(async () => Simulate.change(container.querySelector('[aria-label="Clock source"]'), { target: { value: 'asio' } }));
        await act(async () => Simulate.change(container.querySelector('[aria-label="Replacement physical ASIO driver"]'), { target: { value: 'new-card' } }));
        await act(async () => Simulate.click(button(container, /Back up and apply driver configuration|Choose a replacement driver first/)));
        expect(container.textContent).toContain('Could not clear incompatible hardware routes');
        const restore = within(getByRole(container, 'alert', { name: 'Driver connection recovery' })).getAllByRole('button').find(button => button.textContent.includes('Restore previous'));
        expect(restore).toBeDefined();
        await act(async () => Simulate.click(restore));
        expect(window.vasio.applyConfiguration).toHaveBeenLastCalledWith(expect.objectContaining({
            clockSource: { kind: 'software' }, physicalDriverId: null, sampleRate: 96000,
            bufferFrames: 128, routes: [route] }));
        expect(queryByRole(container, 'alert', { name: 'Driver connection recovery' })).toBeNull();
        expect(container.querySelector('[aria-label="Clock source"]').value).toBe('software');
        expect(container.querySelector('[aria-label="Clock source"]').disabled).toBe(false);
        expect(window.localStorage.getItem('timoxvasio.hardware-transfer.v1')).toBeNull();
    });
});

test('a connection label and color persist locally without applying audio configuration', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.localStorage.setItem('timoxvasio.patchbay.appearance.v1', JSON.stringify({
        'process:TimoxVasio:42@4200': { outgoing: 'level-meter' }
    }));
    const route = { id: 'saved-route', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'wasapi:speakers:output:1', gainDb: 0, mute: false };
    const right = { ...route, id: 'right', sourceEndpointId: 'virtual:TimoxVasio:42:output:2',
        destinationEndpointId: 'wasapi:speakers:output:2' };
    const driver = state.virtualDrivers[0];
    const bridge = { id: 'speakers', kind: 'render', endpointId: 'speaker', enabled: true, bufferDuration100ns: 0 };
    const savedState = { ...state, apiVersion: '2.0', routes: [route, right], configuredWasapiBridges: [bridge],
        wasapiBridges: [{ id: bridge.id, state: 'running', effectiveInfo: { endpointId: bridge.endpointId },
            outputEndpoints: [1, 2].map(channel => ({ id: `wasapi:speakers:output:${channel}`, name: `Speaker ${channel}`, direction: 'output', channel })) }],
        virtualDrivers: [{ ...driver, outputEndpoints: [...driver.outputEndpoints,
            { ...driver.outputEndpoints[0], id: right.sourceEndpointId, name: 'Out 2', channel: 2 }] }] };
    const applyConfiguration = jest.fn().mockResolvedValue({ accepted: true });
    const originalObserver = global.ResizeObserver;
    const measureNodes = [];
    global.ResizeObserver = class extends originalObserver {
        constructor(callback) { super(); this.callback = callback; }
        observe(target) {
            if (!target.matches('[data-testid^="rf__node-"]')) return;
            Object.defineProperties(target, { offsetWidth: { value: 160 }, offsetHeight: { value: 80 } });
            measureNodes.push(() => this.callback([{ target }]));
        }
    };
    window.vasio = {
        getState: jest.fn().mockResolvedValue(savedState),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration
    };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root = createRoot(container);
    // Cable labels and VU codes are aria-hidden illustrations. Inspect their shape and wording directly.
    const labels = () => [...container.querySelectorAll('[data-label-text]')].map(label => label.textContent);
    const meterCodes = () => [...container.querySelectorAll('[data-testid="cable-meter"] text')].map(code => code.textContent);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => measureNodes.splice(0).forEach(measure => measure()));
        expect(queryByRole(document.body, 'dialog', { name: /^(Process configuration|Group connection appearance|Connection properties)$/ })).toBeNull();
        await chooseContextAction(container.querySelector('[data-testid="rf__edge-saved-route"]'), 'Modify connection…');
        expect(getByRole(document.body, 'textbox', { name: 'Connection label' }).value).toBe('WASAPI L');
        expect(labels()).toEqual([]);
        expect(meterCodes()).toEqual(['L', 'R']);
        const meters = [...container.querySelectorAll('[data-testid="cable-meter"]')];
        expect(meters.map(meter => meter.style.offsetDistance).sort()).toEqual(['34%', '66%']);
        expect(colorVariants().getAllByRole('button')).toHaveLength(13);
        await act(async () => Simulate.change(getByRole(document.body, 'textbox', { name: 'Connection label' }), { target: { value: 'Headphone' } }));
        expect(meterCodes()).toEqual(['He', 'R']);
        await act(async () => Simulate.click(colorVariants().getByRole('button', { name: 'Variant 4' })));
        await act(async () => Simulate.change(getByRole(document.body, 'combobox', { name: 'Connection style' }), { target: { value: 'arc' } }));
        expect(colorVariants().getByRole('button', { pressed: true }).getAttribute('aria-label')).toBe('Variant 4');
        expect(document.body.textContent).toContain('Headphone');
        expect(container.textContent).toContain('Routing changes apply immediately.');
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();
        expect(applyConfiguration).not.toHaveBeenCalled();
        await act(async () => root.unmount());
        window.vasio.getState.mockResolvedValue({ ...savedState, routes: [{ ...route, id: 'engine-reassigned-id' }, right] });
        root = createRoot(container);
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => measureNodes.splice(0).forEach(measure => measure()));
        await chooseContextAction(container.querySelector('[data-testid="rf__edge-engine-reassigned-id"]'), 'Modify connection…');
        expect(getByRole(document.body, 'textbox', { name: 'Connection label' }).value).toBe('Headphone');
        expect(labels()).toEqual(['Headphone']);
        expect(colorVariants().getByRole('button', { pressed: true }).getAttribute('aria-label')).toBe('Variant 4');
        expect(getByRole(document.body, 'combobox', { name: 'Connection style' }).value).toBe('arc');
        const labelInput = getByRole(document.body, 'textbox', { name: 'Connection label' });
        await act(async () => Simulate.change(labelInput, { target: { value: '' } }));
        expect(labelInput.value).toBe('');
        expect(labels()).toEqual(['WASAPI L']);
        await act(async () => Simulate.blur(labelInput));
        expect(labelInput.value).toBe('WASAPI L');
    } finally {
        await act(async () => root.unmount());
        container.remove();
        global.ResizeObserver = originalObserver;
        window.localStorage.clear();
        delete window.vasio; delete window.electronAPI;
    }
});

test('bulk appearance edits update several connections without applying audio configuration', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    const routes = [
        { id: 'speaker-route', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
            destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false },
        { id: 'monitor-route', sourceEndpointId: 'physical:interface-1:input:1',
            destinationEndpointId: 'virtual:TimoxVasio:42:input:1', gainDb: 0, mute: false }
    ];
    const visualKey = route => JSON.stringify([route.sourceEndpointId, route.destinationEndpointId]);
    window.localStorage.setItem('timoxvasio.route-visuals.v1', JSON.stringify(Object.fromEntries(routes.map(route =>
        [visualKey(route), { variant: 5 }]))));
    const applyConfiguration = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = {
        getState: jest.fn().mockResolvedValue({ ...state, routes }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration
    };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(graph(container), 'Edit appearance of several connections…');
        const checkboxes = within(getByRole(document.body, 'group', { name: 'Connections to customize' })).getAllByRole('checkbox');
        expect(checkboxes).toHaveLength(2);
        for (const checkbox of checkboxes) await act(async () => Simulate.change(checkbox, { target: { checked: true } }));
        await act(async () => Simulate.change(getByRole(document.body, 'textbox', { name: 'New connection label' }), { target: { value: 'Headphone' } }));
        await act(async () => Simulate.click(button(document.body, 'Apply appearance to selected')));
        expect(window.localStorage.getItem('timoxvasio.route-visuals.v1')).toContain('Headphone');
        const [applyLabel, restoreColors] = ['Apply label', 'Restore block cable colors'].map(name => getByRole(document.body, 'checkbox', { name }));
        await act(async () => Simulate.change(applyLabel, { target: { checked: false } }));
        await act(async () => Simulate.change(restoreColors, { target: { checked: true } }));
        await act(async () => Simulate.click(button(document.body, 'Apply appearance to selected')));
        expect(getByRole(document.body, 'group', { name: 'Connections to customize' }).textContent).toContain('Headphone');
        const visuals = JSON.parse(window.localStorage.getItem('timoxvasio.route-visuals.v1'));
        expect(routes.map(route => visuals[visualKey(route)])).toEqual(routes.map(() => ({ label: 'Headphone', variant: null })));
        expect(container.textContent).toContain('Routing changes apply immediately.');
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();
        expect(applyConfiguration).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        container.remove(); window.localStorage.clear();
        delete window.vasio; delete window.electronAPI;
    }
});

test('the GUI waits for API inventory and renders only the returned drivers and endpoints', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    let resolveState;
    window.vasio = {
        getState: jest.fn(() => new Promise(resolve => { resolveState = resolve; })),
        subscribeEvents: jest.fn(() => () => {}),
        onDisconnect: jest.fn(() => () => {}),
        applyConfiguration: jest.fn()
    };
    window.electronAPI = {
        onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {})
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); });
        expect(within(getByRole(container, 'combobox', { name: 'Physical ASIO driver' })).getAllByRole('option').map(option => option.value)).toEqual(['', 'primary-bridge']);
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();

        await act(async () => {
            resolveState(state);
            await Promise.resolve();
        });
        expect(container.textContent).toContain('Interface réelle');
        expect(tabPanel(container, 'Clock').compareDocumentPosition(tabPanel(container, 'ASIO'))
            & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.textContent).not.toContain('Process and channel detail');
        expect(graph(container)).not.toBeNull();
        expect(graphPorts(graph(container))).toHaveLength(0);
        const appNode = container.querySelector('[data-node-key="process:TimoxVasio:42@4200"]');
        expect(graphPorts(appNode)).toHaveLength(0);
        expect(getByText(appNode, /channels allocated, no linked ports shown/).textContent).toContain('channels allocated, no linked ports shown');
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        expect(graphPorts(appNode)).toHaveLength(2);
    } finally {
        await act(async () => { root.unmount(); });
        container.remove();
        delete window.vasio;
        delete window.electronAPI;
    }
});

test('the API and diagnostics views use local Swagger assets and the diagnostics API', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.vasio = {
        getState: jest.fn().mockResolvedValue(state),
        getDiagnostics: jest.fn().mockResolvedValue({ level: 'debug', entries: [
            { timestamp: '2026-10-04T12:00:00.000Z', level: 'info', component: 'engine', message: 'Engine ready' }
        ] }),
        setDiagnosticLevel: jest.fn().mockResolvedValue({ level: 'debug' }),
        subscribeEvents: jest.fn(() => () => {}),
        onDisconnect: jest.fn(() => () => {}),
        applyConfiguration: jest.fn()
    };
    window.electronAPI = {
        onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}),
        startEngine: jest.fn(), stopEngine: jest.fn()
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        const tabs = applicationSections(container).getAllByRole('button');
        await act(async () => Simulate.click([...tabs].find(button => button.textContent === 'API and Swagger')));
        expect(container.querySelector('iframe[title="TimoxVasio Swagger documentation"]')?.getAttribute('src')).toBe('swagger.html');
        expect(container.textContent).toContain('engine.stop');
        await act(async () => Simulate.click([...tabs].find(button => button.textContent === 'Logs')));
        await act(async () => Promise.resolve());
        expect(window.vasio.getDiagnostics).toHaveBeenCalledWith(100);
        expect(container.textContent).toContain('Engine ready');
        expect(container.textContent).not.toContain('Start audio engine');
    } finally {
        await act(async () => { root.unmount(); });
        container.remove();
        delete window.vasio;
        delete window.electronAPI;
    }
});

test('active channels show meters and the Analyse and API views call documented commands', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const pair = { id: 'stereo:TimoxVasio:42:output:1-2', leftEndpointId: 'virtual:TimoxVasio:42:output:1',
        rightEndpointId: 'virtual:TimoxVasio:42:output:2', label: 'AudioApp.exe · Sorties 1–2' };
    const activeState = {
        ...state,
        engine: { ...state.engine, state: 'running', physicalDriverId: 'interface-1', sampleRate: 48000, bufferFrames: 256 },
        physicalDrivers: [{ ...state.physicalDrivers[0], outputEndpoints: [
            { id: 'physical:interface-1:output:1', name: 'Sortie 1', direction: 'output', channel: 1 },
            { id: 'physical:interface-1:output:2', name: 'Sortie 2', direction: 'output', channel: 2 }
        ] }],
        virtualDrivers: [{ ...state.virtualDrivers[0], clients: [{ ...state.virtualDrivers[0].clients[0], outputChannels: [1, 2] }],
            outputEndpoints: [
                { id: pair.leftEndpointId, name: 'TimoxVasio AudioApp.exe Out 1', direction: 'output', channel: 1 },
                { id: pair.rightEndpointId, name: 'TimoxVasio AudioApp.exe Out 2', direction: 'output', channel: 2 }
            ] }],
        routes: [
            { id: 'r1', sourceEndpointId: pair.leftEndpointId, destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false },
            { id: 'r2', sourceEndpointId: pair.rightEndpointId, destinationEndpointId: 'physical:interface-1:output:2', gainDb: 0, mute: false }
        ],
        stereoPairs: [pair]
    };
    let publishEvent;
    window.vasio = {
        getState: jest.fn().mockResolvedValue(activeState),
        subscribeEvents: jest.fn(callback => { publishEvent = callback; return () => {}; }),
        onDisconnect: jest.fn(() => () => {}),
        applyConfiguration: jest.fn(),
        startCorrelation: jest.fn().mockResolvedValue({ accepted: true }),
        stopCorrelation: jest.fn(),
        console: { executeCommand: jest.fn().mockResolvedValue({ accepted: true }),
            httpRequest: jest.fn().mockResolvedValue({ status: 200, body: {} }) }
    };
    window.electronAPI = {
        onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}),
        startEngine: jest.fn(), stopEngine: jest.fn()
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        const tabs = applicationSections(container).getAllByRole('button');
        await act(async () => Simulate.click(tabs[1]));
        await act(async () => Simulate.contextMenu(graph(container), { clientX: 100, clientY: 100 }));
        await act(async () => Simulate.click(within(getByRole(document.body, 'menu')).getByRole('menuitem', { name: 'Process and channel detail' })));
        await act(async () => publishEvent({ event: 'audio.meter', payload: { endpointId: pair.leftEndpointId, peakDbfs: -9, underruns: 0, overruns: 0 } }));
        expect(processDetail().getAllByRole('meter')).toHaveLength(2);
        expect(getByRole(document.body, 'dialog', { name: 'Process and channel detail' }).textContent).toContain('-9.0 dBFS');
        await act(async () => Simulate.click(processDetail().getByRole('button', { name: 'Close' })));

        await act(async () => Simulate.click([...tabs].find(button => button.textContent === 'Analysis')));
        await activateTab(container, 'Stereo correlation');
        expect(getByRole(container, 'img', { name: 'Correlation history from minus one to plus one' })).not.toBeNull();
        await act(async () => Simulate.change(getByRole(container, 'combobox', { name: 'L/R output pair' }), { target: { value: pair.id } }));
        await act(async () => button(container, 'Start analysis').click());
        expect(window.vasio.startCorrelation).toHaveBeenCalledWith(pair.id);
        await act(async () => publishEvent({ event: 'audio.correlation', payload: { stereoPairId: pair.id,
            leftEndpointId: pair.leftEndpointId, rightEndpointId: pair.rightEndpointId, correlation: -0.5, state: 'measuring' } }));
        expect(getByText(container, '-0.50').textContent).toBe('-0.50');

        await act(async () => Simulate.click([...tabs].find(button => button.textContent === 'API and Swagger')));
        expect(container.textContent).toContain('Console API');
        await activateTab(container, 'API console');
        await act(async () => button(container, 'Run').click());
        expect(window.vasio.console.executeCommand).toHaveBeenCalledWith(expect.objectContaining({ command: 'engine.start' }));
    } finally {
        await act(async () => { root.unmount(); });
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});
const measurementWindow = {
    durationMs: 5000,
    clients: [{ processId: 42, driverId: 'TimoxVasio',
        hostCallback: { samples: 4, meanNs: 43800, worstNs: 1120000 },
        ringWrite: { samples: 4, meanNs: 1000, worstNs: 2000 },
        ringWait: { samples: 3, meanNs: 2000000, worstNs: 3000000 },
        ringWaitDiscardedBlocks: 1 }],
    physical: { clientRead: { samples: 2, meanNs: 50000, worstNs: 70000 },
        routing: { samples: 2, meanNs: 100000, worstNs: 120000 },
        outputCopy: { samples: 2, meanNs: 30000, worstNs: 40000 } }
};

test.each([
    ['off', { enabled: false, sampleEveryCallbacks: 16, window: null }, 'Measurements off'],
    ['collecting', { enabled: true, sampleEveryCallbacks: 16, window: null }, 'Collecting first 5 s window'],
    ['no samples', { enabled: true, sampleEveryCallbacks: 16, window: {
        durationMs: 5000, clients: [{ processId: 42, driverId: 'TimoxVasio',
            hostCallback: null, ringWrite: null, ringWait: null, ringWaitDiscardedBlocks: 0 }],
        physical: { clientRead: null, routing: null, outputCopy: null } } }, 'No stage samples'],
    ['no application path', { enabled: true, sampleEveryCallbacks: 16, window: {
        durationMs: 5000, clients: [], physical: {
            clientRead: null, routing: { samples: 2, meanNs: 20000, worstNs: 30000 },
            outputCopy: { samples: 2, meanNs: 5000, worstNs: 7000 } } } }, 'No active ASIO application path']
])('performance measurements %s state', async (_name, measurements, message) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.vasio = { getState: jest.fn().mockResolvedValue({ ...state, performanceMeasurements: measurements }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        await activateTab(container, 'Stage measurements');
        expect(tabPanel(container, 'Stage measurements').textContent).toContain(message);
        expect(stageFirstStep(container).textContent).toContain('—');
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('performance measurements show stages and send documented toggle command', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const setPerformanceMeasurements = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = { getState: jest.fn().mockResolvedValue({ ...state, performanceMeasurements:
            { enabled: true, sampleEveryCallbacks: 16, window: measurementWindow } }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        setPerformanceMeasurements };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        await activateTab(container, 'Stage measurements');
        const flow = tabPanel(container, 'Stage measurements').textContent;
        expect(flow).toContain('43.8 µs');
        expect(flow).toContain('1.12 ms');
        expect(flow).toContain('4 samples');
        expect(flow).toContain('5 s window');
        expect(flow).toContain('Routing');
        expect(flow).toContain('Discarded blocks: 1');
        expect(flow).toContain('full work the application performs');
        expect(flow).toContain('same complete block; not acoustic latency');
        await act(async () => { Simulate.change(getByLabelText(container, 'Measure stages'), { target: { checked: false } }); await Promise.resolve(); });
        expect(setPerformanceMeasurements).toHaveBeenCalledWith(false);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});
test('performance measurements keep separate client observations', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const second = { ...measurementWindow.clients[0], processId: 99,
        hostCallback: { samples: 2, meanNs: 80000, worstNs: 90000 }, ringWaitDiscardedBlocks: 0 };
    window.vasio = { getState: jest.fn().mockResolvedValue({ ...state, performanceMeasurements:
            { enabled: true, sampleEveryCallbacks: 16, window: { ...measurementWindow,
                clients: [...measurementWindow.clients, second] } } }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        await activateTab(container, 'Stage measurements');
        expect(within(stageFirstStep(container)).getAllByRole('heading', { name: /PID/ })).toHaveLength(2);
        expect(stageFirstStep(container).textContent).toContain('PID 99');
        expect(stageFirstStep(container).textContent).toContain('80.0 µs');
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('performance measurements report rejected command and retain API state', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.vasio = { getState: jest.fn().mockResolvedValue({ ...state, performanceMeasurements:
            { enabled: false, sampleEveryCallbacks: 16, window: null } }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        setPerformanceMeasurements: jest.fn().mockRejectedValue(new Error('Measurement command rejected')) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}), onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        await activateTab(container, 'Stage measurements');
        await act(async () => { Simulate.change(getByLabelText(container, 'Measure stages'),
            { target: { checked: true } }); await Promise.resolve(); });
        expect(window.vasio.setPerformanceMeasurements).toHaveBeenCalledWith(true);
        expect(within(tabPanel(container, 'Stage measurements')).getByRole('alert').textContent)
            .toContain('Measurement command rejected');
        expect(getByLabelText(container, 'Measure stages').checked).toBe(false);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('routing retains configured process ports for cable actions without name-based profile groups', async () => {
    const deadRoute = { id: 'dead', sourceEndpointId: 'virtual:TimoxVasio:77@555:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    await withClockApp({ ...state, apiVersion: '2.0', configuredRoutes: [deadRoute], routes: [],
        routeHealth: [{ routeId: 'dead', state: 'dead', reason: 'Process 77 ended' }] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.textContent).not.toContain('(profile)');
        expect(container.textContent).not.toContain('Process not open');
        expect(container.textContent).not.toContain('Saved profile');
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:77@555:output:1"]')).not.toBeNull();
        expect(getByRole(container, 'group', { name: 'Graph health' }).textContent).toContain('Process 77 ended');
        expect(window.vasio.getApplicationProfiles).not.toHaveBeenCalled();
    }, { getApplicationProfiles: jest.fn() });
});

test('the routing background menu saves the graph as a profile and loads one from the catalog', async () => {
    const listProfiles = jest.fn().mockResolvedValue({ status: 200, body: { profiles: [] } });
    const saveProfile = jest.fn(async profile => ({ status: 200, body: profile }));
    await withClockApp({ ...state, apiVersion: '2.0' }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(applicationSections(container).queryByRole('button', { name: /profile/i })).toBeNull();
        await chooseContextAction(graph(container), 'Save graph as profile…');
        const save = within(getByRole(document.body, 'dialog', { name: 'Save graph as profile' }));
        await act(async () => Simulate.change(save.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'Set' } }));
        await act(async () => Simulate.click(save.getByRole('button', { name: 'Save profile' })));
        expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Set',
            nodes: expect.arrayContaining([expect.objectContaining({ id: 'asio-42', type: 'asio-client', targetApplication: 'AudioApp.exe' })]) }));
        await act(async () => Simulate.click(save.getByRole('button', { name: 'Close' })));
        await chooseContextAction(graph(container), 'Load a profile…');
        expect(getByRole(document.body, 'dialog', { name: 'Profile catalog' })).toBeTruthy();
        expect(listProfiles).toHaveBeenCalledWith('');
    }, { listProfiles, saveProfile });
});

test('the default ASIO client channel count is set in Audio setup and sent by configuration.apply', async () => {
    await withClockApp({ ...state, apiVersion: '2.0', configurationRevision: 4, defaultClientChannels: { inputs: 8, outputs: 8 } }, async container => {
        await act(async () => Simulate.change(getByLabelText(container, 'Default ASIO client inputs'), { target: { value: '16' } }));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            defaultClientChannels: { inputs: 16, outputs: 8 }, expectedConfigurationRevision: 4 }));
    });
});

test('the console configuration.apply template holds the current configuration and its revision', async () => {
    const route = { id: 'r', sourceEndpointId: 'physical:interface-1:input:1', destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    await withClockApp({ ...state, apiVersion: '2.0', configurationRevision: 9, configuredRoutes: [route], routes: [route] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'API and Swagger')));
        await activateTab(container, 'API console');
        await act(async () => Simulate.change(getByLabelText(container, 'Preset command'), { target: { value: 'configuration.apply' } }));
        const request = JSON.parse(getByLabelText(container, 'Message JSON').value);
        expect(request.payload).toEqual(expect.objectContaining({ physicalDriverId: 'interface-1', expectedConfigurationRevision: 9,
            routes: [route] }));
    });
});

test('Add a connection proposes only points the engine reports available', async () => {
    const point = (endpointId, direction, state, owner) => ({ owner, endpointId, direction, channel: 1, state,
        ...(state === 'unavailable' ? { reason: 'Channel closed' } : {}), routeIds: [] });
    await withClockApp({ ...state, apiVersion: '2.0', connectionPoints: [
        point('virtual:TimoxVasio:42:output:1', 'output', 'available', { pid: 42, processStart: '4200' }),
        point('virtual:TimoxVasio:42:input:1', 'input', 'available', { pid: 42, processStart: '4200' }),
        point('physical:interface-1:input:1', 'input', 'available', { physicalDriverId: 'interface-1' }),
        point('physical:interface-1:output:1', 'output', 'unavailable', { physicalDriverId: 'interface-1' })] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Create a new connection');
        const field = name => document.querySelector(`[aria-label="${name}"]`);
        await act(async () => Simulate.change(field('Quick route source'), { target: { value: 'TimoxVasio:42@4200:output' } }));
        expect([...field('Quick route destination').options].map(option => option.value)).not.toContain('interface-1:output');
    });
});

test('Add a connection recognizes an existing live PID cable and treats a repeated addition as success', async () => {
    const sourceEndpointId = 'virtual:TimoxVasio:42:output:1';
    const destinationEndpointId = 'physical:interface-1:output:1';
    const cable = { id: 'mon-l', sourceEndpointId, destinationEndpointId, gainDb: -3, mute: false };
    await withClockApp({ ...state, routes: [cable] }, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        await chooseContextAction(graph(container), 'Create a new connection');
        const dialog = addConnectionDialog();
        await act(async () => dialog.getByRole('button', { name: 'Mono' }).click());
        await act(async () => Simulate.change(dialog.getByLabelText('Quick route source'), {
            target: { value: 'TimoxVasio:42@4200:output' }
        }));
        await act(async () => Simulate.change(dialog.getByLabelText('Quick route destination'), {
            target: { value: 'interface-1:output' }
        }));
        expect(dialog.getByRole('status').textContent).toContain('Existing connections');
        expect(dialog.getByRole('button', { name: /Add routes?/ }).disabled).toBe(true);
    });
    await withClockApp(state, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        window.vasio.getState.mockResolvedValue({ ...state, routes: [cable] });
        await addFromMenu(container, sourceEndpointId, destinationEndpointId);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(container.textContent).toContain('Routing unchanged');
        expect(container.textContent).not.toContain('Routing change failed');
    });
});

test('Process copy discovers shared Firefox, idle audio and an executable without a session on selection', async () => {
    const getWindowsAudioApplications = jest.fn().mockResolvedValue({
        runningExecutableNames: ['cmd.exe', 'FIREFOX.EXE', 'player.exe'],
        windowsAudioApplications: [
            { displayName: 'firefox.exe', processId: 7, active: true, sharedSession: true, renderEndpoints: ['Speakers'] },
            { displayName: 'player.exe', processId: 9, active: false, renderEndpoints: ['Speakers'] }
        ]
    });
    await withClockApp({ ...state, apiVersion: '2.0', capabilities: { wasapiProcessLoopback: true },
        configuredWasapiBridges: [], wasapiBridges: [], wasapiDevices: [] }, async container => {
        await activateTab(container, 'WASAPI');
        expect(getWindowsAudioApplications).toHaveBeenCalledTimes(1);
        getWindowsAudioApplications.mockClear();
        await act(async () => Simulate.click(button(container, 'Create bridge')));
        await act(async () => Simulate.change(getByRole(document.body, 'radio', { name: /Process copy/ })));
        const picker = getByRole(document.body, 'combobox', { name: 'Executable group' });
        expect([...picker.options].map(item => item.value)).toEqual(['', 'firefox.exe', 'player.exe', 'cmd.exe']);
        expect(picker.options[1].textContent).toContain('Active · Shared session creator');
        expect(picker.options[2].textContent).toContain('Inactive');
        expect(picker.options[3].textContent).toContain('No audio session detected');
        expect(getWindowsAudioApplications).toHaveBeenCalledTimes(1);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
    }, { getWindowsAudioApplications });
});
