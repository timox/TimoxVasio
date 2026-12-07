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
    await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes? to draft/ })));
    const dialog = getByRole(document.body, 'dialog', { name: 'Add a connection' });
    await act(async () => Simulate.click(button(dialog, 'Close')));
};

const state = {
    apiVersion: '1.0',
    engine: { state: 'stopped', physicalDriverId: 'interface-1', sampleRate: 48000, bufferFrames: 512, lastError: null },
    physicalDrivers: [{
        id: 'interface-1', name: 'Interface réelle',
        inputEndpoints: [{ id: 'physical:interface-1:input:1', name: 'Entrée 1', direction: 'input', channel: 1 }],
        outputEndpoints: [{ id: 'physical:interface-1:output:1', name: 'Sortie 1', direction: 'output', channel: 1 }],
        sampleRates: [44100, 48000], bufferSizes: null, capabilitiesKnown: false
    }],
    virtualDrivers: [{
        id: 'TimoxVasio', channelsPerDirection: 256, sampleRate: null, bufferFrames: null,
        clients: [{ pid: 42, processName: 'AudioApp.exe', inputChannels: [1], outputChannels: [1] }],
        inputEndpoints: [{ id: 'virtual:TimoxVasio:42:input:1', name: 'TimoxVasio AudioApp.exe In 1', direction: 'input', channel: 1 }],
        outputEndpoints: [{ id: 'virtual:TimoxVasio:42:output:1', name: 'TimoxVasio AudioApp.exe Out 1', direction: 'output', channel: 1 }]
    }],
    routes: []
};

const withClockApp = async (initialState, check, bridge = {}) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.vasio = { getState: jest.fn().mockResolvedValue(initialState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        getDiagnostics: jest.fn().mockResolvedValue({ level: 'info', entries: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration: jest.fn().mockResolvedValue({ accepted: true }),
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

test('MIDI navigation is shown only when the engine advertises the patchbay', async () => {
    const getMidi = jest.fn().mockResolvedValue({
        available: false, error: 'Windows MIDI Services is not running',
        configuration: { virtualPorts: [], routes: [] }, ports: [], routes: []
    });
    await withClockApp(state, container => {
        expect(applicationSections(container).queryByRole('button', { name: 'MIDI' })).toBeNull();
        expect(getMidi).not.toHaveBeenCalled();
    }, { getMidi });
    await withClockApp({ ...state, apiVersion: '1.1', capabilities: { midiPatchbay: true } }, async container => {
        expect(getMidi).not.toHaveBeenCalled();
        await act(async () => sectionButton(container, 'MIDI').click());
        expect(getByRole(container, 'region', { name: 'MIDI patchbay' })).toBeTruthy();
        expect(getByText(container, 'MIDI is unavailable')).toBeTruthy();
        expect(getMidi).toHaveBeenCalledTimes(1);
    }, { getMidi });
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

test('removing a cable keyed by a legacy client PID removes it from the draft', async () => {
    const route = { id: 'legacy-pid-route', sourceEndpointId: state.virtualDrivers[0].outputEndpoints[0].id,
        destinationEndpointId: state.physicalDrivers[0].outputEndpoints[0].id, gainDb: 0, mute: false };
    await withClockApp({ ...state, apiVersion: '1.1', routes: [route] }, async container => {
        await act(async () => sectionButton(container, 'Routing').click());
        const cable = getByRole(graph(container), 'group', { name: /^ASIO: .*Sortie 1/ });
        await chooseContextAction(cable, 'Remove connection');
        expect(queryByRole(graph(container), 'group', { name: /^ASIO: .*Sortie 1/ })).toBeNull();
        expect(getByRole(container, 'status', { name: 'Routing configuration' }).textContent).toBe('1 change pending');
    });
});

test('the signal generator is added from the graph menu and started from its block', async () => {
    const sourceEndpointId = 'test-signal:source';
    const destinationEndpointId = 'physical:interface-1:output:1';
    await withClockApp({ ...state, apiVersion: '1.1', testSignal: { active: false, frequencyHz: 1000, levelDbfs: -30 } }, async container => {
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
        await act(async () => applyButton(container).click());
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
    await withClockApp({ ...state, apiVersion: '1.1', routes: [], configuredRoutes: [route], testSignal: { active: false } }, async container => {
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
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: [bridge], wasapiDevices: [],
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

test('legacy engine explains unavailable WASAPI features without restarting audio', async () => {
    await withClockApp(state, async container => {
        expect(container.querySelector('[aria-label="Engine compatibility"]').textContent).toContain('API 1.0');
        expect(container.textContent).toContain('Closing this window does not stop the background engine');
        expect(window.vasio.startTestSignal).not.toHaveBeenCalled();
        expect(window.vasio.stopAudio).not.toHaveBeenCalled();
    });
    await withClockApp({ ...state, apiVersion: '1.1' }, async container => {
        expect(container.querySelector('[aria-label="Engine compatibility"]')).toBeNull();
    });
});

test('native audio status opens only from graph menu and never sends configuration', async () => {
    const nativeAudio = { enabled: true, state: 'denied', attached: false, masterRunning: true,
        nativeFormat: { sampleRate: 48000, channels: 2, sampleType: 'pcm32' }, graphFormat: null,
        systemError: 5, health: {} };
    await withClockApp({ ...state, apiVersion: '1.1', nativeAudio }, async container => {
        expect(document.querySelector('[aria-label="Native Windows audio"]')).toBeNull();
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Native Windows audio status…');
        const dialog = document.querySelector('[role="dialog"][aria-label="Native Windows audio"]');
        expect(dialog).not.toBeNull();
        expect(dialog.textContent).toContain('Access denied');
        expect(dialog.textContent).toContain('48000 Hz');
        expect(dialog.textContent).toContain('Windows error: 5');
        expect(dialog.querySelectorAll('input,select')).toHaveLength(0);
        expect(window.vasio.applyConfiguration).not.toHaveBeenCalled();
        expect(window.vasio.startTestSignal).not.toHaveBeenCalled();
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(document.querySelector('[aria-label="Native Windows audio"]')).toBeNull();
    });
});

test('native status waits for a fresh snapshot after reconnection', async () => {
    const initial = { ...state, nativeAudio: { state: 'running', enabled: true,
        nativeFormat: { sampleRate: 48000, channels: 2 }, graphFormat: { sampleRate: 44100, channels: 2, maxQuantum: 128 } } };
    await withClockApp(initial, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Native Windows audio status…');
        const dialog = () => document.querySelector('[aria-label="Native Windows audio"]');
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

test('API 1.1 bridges create, edit, disable and remove through context actions and preserve routes', async () => {
    const initial = { ...state, apiVersion: '1.1', configurationRevision: 7, configuredWasapiBridges: [],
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
        await act(async () => Simulate.click(button('Save bridge to draft')));
        expect(container.querySelector('[data-node-key="wasapi:desk"]')).not.toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="wasapi:desk"]'), 'Configure Windows audio bridge…');
        await act(async () => Simulate.change(field('Bridge selection'), { target: { value: 'default' } }));
        await act(async () => Simulate.change(field('Default endpoint role'), { target: { value: 'communications' } }));
        await act(async () => Simulate.change(field('Bridge enabled'), { target: { checked: false } }));
        await act(async () => Simulate.click(button('Save bridge to draft')));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({ expectedConfigurationRevision: 7,
            wasapiBridges: [{ id: 'desk', kind: 'capture', enabled: false, defaultRole: 'communications', bufferDuration100ns: 0 }] }));
    });
    const bridge = { id: 'desk', kind: 'capture', endpointId: 'mic-device', enabled: false, bufferDuration100ns: 0 };
    const route = { id: 'saved', sourceEndpointId: 'wasapi:desk:input:1', destinationEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:input:1', gainDb: 0, mute: false };
    await withClockApp({ ...initial, configuredWasapiBridges: [bridge], configuredRoutes: [route] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(container.querySelector('[data-node-key="wasapi:desk"]'), 'Remove Windows audio bridge…');
        expect(document.querySelector('[role="dialog"]').textContent).toContain('1 saved connection');
        await act(async () => Simulate.click(button(document.body, 'Remove bridge and its connections')));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({ wasapiBridges: [], routes: [] }));
    });
});

test('Audio Setup separates ASIO, Clock and WASAPI and keeps pending clock edits between tabs', async () => {
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: [], wasapiBridges: [], wasapiDevices: [] }, async container => {
        const tabs = () => [...container.querySelectorAll('[role="tablist"][aria-label="Audio setup categories"] [role="tab"]')];
        expect(tabs().map(tab => tab.textContent)).toEqual(['ASIO', 'Clock', 'WASAPI']);
        expect(container.querySelector('#setup-asio').hidden).toBe(false);
        expect(container.querySelector('#setup-clock').hidden).toBe(true);
        await act(async () => Simulate.click(tabs()[1]));
        expect(container.querySelector('#setup-asio').hidden).toBe(true);
        expect(container.querySelector('#setup-clock').hidden).toBe(false);
        expect(container.querySelector('#setup-clock').textContent).not.toContain('Which clock should I choose');
        await act(async () => Simulate.click(container.querySelector('[aria-label="Help with Clock"]')));
        expect(helpDialog().textContent).toContain('not MIDI tempo');
        expect(helpDialog().textContent).toContain('WASAPI is not a selectable master');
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
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: [], wasapiBridges: [],
        wasapiDevices: [{ id: 'offline-output', name: 'Output 3/4 (Interface)', flow: 'render', state: 4, mixFormat: null }] }, async container => {
        await activateTab(container, 'WASAPI');
        await act(async () => Simulate.change(getByRole(container, 'checkbox', { name: /^Show unavailable endpoints/ }), { target: { checked: true } }));
        await act(async () => Simulate.click(container.querySelector('[data-endpoint-id="offline-output"] button')));
        const dialog = document.querySelector('[aria-label="Configure Windows audio bridge"]');
        const enabled = dialog.querySelector('[aria-label="Bridge enabled"]');
        const save = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Save bridge to draft');
        expect(enabled.checked).toBe(false);
        expect(dialog.textContent).toContain('save this endpoint offline');
        expect(save.disabled).toBe(false);
        await act(async () => Simulate.change(enabled, { target: { checked: true } }));
        expect(save.disabled).toBe(true);
        expect(dialog.textContent).toContain('Turn off Enabled');
        await act(async () => Simulate.change(enabled, { target: { checked: false } }));
        await act(async () => Simulate.click(save));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            wasapiBridges: [{ id: 'render_1', kind: 'render', endpointId: 'offline-output', enabled: false, bufferDuration100ns: 0 }]
        }));
    });
});

test.each(['render', 'endpointLoopback'])('Windows bridge %s selects render endpoints and supports default roles', async kind => {
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: [], wasapiBridges: [],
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
        await act(async () => Simulate.click(button(document.body, 'Save bridge to draft')));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration.mock.calls[0][0].wasapiBridges).toEqual([
            { id: kind, kind, enabled: true, defaultRole: 'multimedia', bufferDuration100ns: 0 }]);
    });
});

test.each([0, 1, 123456, 10000000])('Windows bridge duration shows milliseconds and preserves API precision (%i)', async duration => {
    const bridge = { id: 'speakers', kind: 'render', enabled: true, defaultRole: 'multimedia', bufferDuration100ns: duration };
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: [bridge], wasapiBridges: [], wasapiDevices: [] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const open = () => chooseContextAction(container.querySelector('[data-node-key="wasapi:speakers"]'), 'Configure Windows audio bridge…');
        const save = () => Simulate.click(button(document.body, 'Save bridge to draft'));
        await open();
        expect(document.querySelector('[aria-label="Bridge buffer duration (ms)"]').value).toBe(String(duration / 10000));
        await act(async () => save());
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration.mock.calls[0][0].wasapiBridges[0].bufferDuration100ns).toBe(duration);
        await open();
        const field = document.querySelector('[aria-label="Bridge buffer duration (ms)"]');
        await act(async () => Simulate.change(field, { target: { value: '1000.1' } }));
        expect(button(document.body, 'Save bridge to draft').disabled).toBe(true);
        await act(async () => Simulate.change(field, { target: { value: '10' } }));
        await act(async () => save());
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration.mock.calls[1][0].wasapiBridges[0].bufferDuration100ns).toBe(100000);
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
    await withClockApp({ ...state, apiVersion: '1.1', configuredWasapiBridges: desired, wasapiBridges: runtime, wasapiDevices: [] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await addFromMenu(container, 'wasapi:mic:input:1', 'virtual:TimoxVasio:42:input:1');
        await addFromMenu(container, 'virtual:TimoxVasio:42:output:1', 'wasapi:speakers:output:1');
        await chooseContextAction(getByRole(container, 'region', { name: 'Graphical connections' }), 'Create a new connection');
        const field = name => document.querySelector(`[aria-label="${name}"]`);
        await act(async () => Simulate.change(field('Quick route source'), { target: { value: 'wasapi:loop' } }));
        expect([...field('Quick route destination').options].map(option => option.value)).not.toContain('wasapi:speakers');
        await act(async () => Simulate.change(field('Quick route source'), { target: { value: 'wasapi:off' } }));
        expect(addConnectionDialog().getByRole('button', { name: /Add routes? to draft/ }).disabled).toBe(true);
        await act(async () => Simulate.click([...document.querySelector('[role="dialog"]').querySelectorAll('button')].find(button => button.textContent === 'Close')));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration.mock.calls[0][0]).toEqual(expect.objectContaining({ wasapiBridges: desired,
            routes: [expect.objectContaining({ sourceEndpointId: 'wasapi:mic:input:1', destinationEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:input:1' }),
                expect.objectContaining({ sourceEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:output:1', destinationEndpointId: 'wasapi:speakers:output:1' })] }));
    });
});

test.each(['open', 'ambiguous', 'missing-channel'])('saved ASIO ports identify an open client only when unambiguous (%s)', async scenario => {
    const ambiguous = scenario === 'ambiguous';
    const route = { id: 'saved-live', sourceEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    const driver = state.virtualDrivers[0];
    await withClockApp({ ...state, configuredRoutes: [route], routes: [{ ...route,
        sourceEndpointId: 'virtual:TimoxVasio:42:output:1' }], virtualDrivers: [{ ...driver,
        clients: ambiguous ? [...driver.clients, { ...driver.clients[0], pid: 43 }] : driver.clients,
        outputEndpoints: scenario === 'missing-channel' ? [] : ambiguous ? [...driver.outputEndpoints, { ...driver.outputEndpoints[0], id: 'virtual:TimoxVasio:43:output:1' }] : driver.outputEndpoints }] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const savedPort = [...graphPorts(graph(container))].find(port =>
            port.getAttribute('aria-label')?.includes('select as source'));
        expect(savedPort).toBeDefined();
        expect(savedPort.getAttribute('aria-label').includes('Process not open')).toBe(scenario !== 'open');
        if (scenario === 'open') expect(savedPort.getAttribute('aria-label')).toContain('PID 42');
    });
});

test('editing a durable route preserves its app ID alongside an existing PID route', async () => {
    const routes = [
        { id: 'durable', sourceEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:output:1', destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false },
        { id: 'pid-route', sourceEndpointId: 'virtual:TimoxVasio:42:output:1', destinationEndpointId: 'physical:interface-1:output:2', gainDb: 0, mute: false }
    ];
    await withClockApp({ ...state, configuredRoutes: routes,
        routes: routes.map(route => ({ ...route, sourceEndpointId: 'virtual:TimoxVasio:42:output:1' })),
        physicalDrivers: [{ ...state.physicalDrivers[0], outputEndpoints: [...state.physicalDrivers[0].outputEndpoints,
            { id: 'physical:interface-1:output:2', name: 'Output 2', direction: 'output', channel: 2 }] }] }, async container => {
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const process = container.querySelector('[data-node-key="process:TimoxVasio:42"]');
        expect(graphPorts(process)).toHaveLength(2);
        expect(process.textContent).not.toContain('Process not open');
        await chooseContextAction(process, 'Modify a connection…');
        const choices = processConnections().getAllByRole('button', { name: 'Edit…' });
        expect(choices).toHaveLength(2);
        await act(async () => Simulate.click(choices[0]));
        await act(async () => Simulate.change(getByRole(document.body, 'spinbutton', { name: 'Gain (dB)' }), { target: { value: '-3' } }));
        await act(async () => Simulate.click(applyButton(container)));
        expect(window.vasio.applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            routes: expect.arrayContaining([{ ...routes[0], gainDb: -3 }, routes[1]])
        }));
        expect(window.vasio.applyConfiguration.mock.calls[0][0].routes).toHaveLength(2);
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
        expect(document.querySelector('[aria-label="PWAR / PipeWire"]')).not.toBeNull();
        expect(window.vasio.getPwarSettings).toHaveBeenCalledWith();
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
        await activateTab(container, 'Clock');
        expect(button(container, /Reset (software clock|physical driver)|Restarting clock/)).not.toBeNull();
        await act(async () => { Simulate.click(button(container, /Reset (software clock|physical driver)|Restarting clock/)); await new Promise(resolve => setTimeout(resolve, 170)); });
        expect(window.vasio.resetAudio).toHaveBeenCalledWith();
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.querySelector('[data-port-id="physical:interface-1:output:1"]')).toBeNull();
        await act(async () => Simulate.click(sectionButton(container, 'Performance')));
        expect(getByText(container, /^Live observations/).parentElement.textContent).toContain('Software clock');
        expect(within(tabPanel(container, 'Audio callback')).getByRole('heading', { level: 2 }).textContent).toBe('Software clock callback');
        await act(async () => Simulate.click(sectionButton(container, 'Logs')));
        expect(getByRole(container, 'button', { name: 'Stop audio engine' })).not.toBeNull();
        await act(async () => { Simulate.click(getByRole(container, 'button', { name: 'Stop audio engine' })); await new Promise(resolve => setTimeout(resolve, 170)); });
        expect(window.vasio.stopAudio).toHaveBeenCalledTimes(1);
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

test('route updates from the engine keep unapplied edits available to Apply', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    let onEvent;
    const applyConfiguration = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = { getState: jest.fn().mockResolvedValue(state),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(callback => { onEvent = callback; return () => {}; }),
        onDisconnect: jest.fn(() => () => {}), applyConfiguration };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        await addFromMenu(container, 'virtual:TimoxVasio:42:output:1', 'physical:interface-1:output:1');
        expect(routingConfiguration(container).getByRole('button', { name: 'Apply configuration' }).disabled).toBe(false);
        await act(async () => { onEvent({ event: 'routes.changed', payload: { routes: [] } }); await Promise.resolve(); });
        expect(routingConfiguration(container).getByRole('button', { name: 'Apply configuration' }).disabled).toBe(false);
        expect(graph(container)).not.toBeNull();
        await act(async () => Simulate.click(routingConfiguration(container).getByRole('button', { name: 'Apply configuration' })));
        expect(applyConfiguration.mock.calls[0][0].routes).toHaveLength(1);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('pending edits can be discarded without applying or deleting saved connections', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const applyConfiguration = jest.fn();
    window.vasio = { getState: jest.fn().mockResolvedValue(state),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        await addFromMenu(container, 'virtual:TimoxVasio:42:output:1', 'physical:interface-1:output:1');
        expect(routingConfiguration(container).queryByRole('button', { name: /Discard/ })).not.toBeNull();
        await act(async () => Simulate.click(routingConfiguration(container).getByRole('button', { name: /Discard/ })));
        expect(applyConfiguration).not.toHaveBeenCalled();
        expect(routingConfiguration(container).queryByRole('button', { name: /Discard/ })).toBeNull();
        expect(container.textContent).toContain('Saved connections remain unchanged');
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});

test('routing graph retains saved application ports outside the live channel inventory', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const sourceId = 'virtual:TimoxVasio:app:traktor4.exe:output:9';
    const route = { id: 'saved-traktor', sourceEndpointId: sourceId,
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    const savedState = { ...state, configuredRoutes: [route], routes: [],
        virtualDrivers: [{ ...state.virtualDrivers[0], clients: [] }] };
    window.vasio = { getState: jest.fn().mockResolvedValue(savedState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.querySelector(`[data-port-id="${sourceId}"]`)).not.toBeNull();
        expect(container.textContent).toContain('traktor4.exe · Process not open');
        expect(container.textContent).not.toContain('Out 9 (saved)');
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});

test('quick routing suggests the next free stereo pair and stages both channels for apply', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const channels = [1, 2, 3, 4];
    const routedState = { ...state, physicalDrivers: [{ ...state.physicalDrivers[0],
        outputEndpoints: channels.map(channel => ({ id: `physical:interface-1:output:${channel}`,
            name: `Sortie ${channel}`, direction: 'output', channel })) }],
    virtualDrivers: [{ ...state.virtualDrivers[0],
        clients: [{ pid: 42, processName: 'AudioApp.exe', inputChannels: [], outputChannels: channels }],
        inputEndpoints: [],
        outputEndpoints: channels.map(channel => ({ id: `virtual:TimoxVasio:42:output:${channel}`,
            name: `AudioApp Out ${channel}`, direction: 'output', channel })) }] };
    const applyConfiguration = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = { getState: jest.fn().mockResolvedValue(routedState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        applyConfiguration };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.contextMenu(graph(container), { clientX: 100, clientY: 100 }));
        await act(async () => Simulate.click(within(getByRole(document.body, 'menu', { name: 'Graph actions' })).getByRole('menuitem', { name: 'Create a new connection' })));
        expect(queryByRole(document.body, 'dialog', { name: 'Add a connection' })).not.toBeNull();
        expect(addConnectionDialog().getByRole('status').textContent).toContain('1–2 → Interface réelle · Outputs 1–2');
        await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes? to draft/ })));
        expect(addConnectionDialog().getByRole('status').textContent).toContain('3–4 → Interface réelle · Outputs 3–4');
        await act(async () => Simulate.click(addConnectionDialog().getByRole('button', { name: /Add routes? to draft/ })));
        expect(getByRole(container, 'status', { name: 'Routing configuration' }).textContent).toMatch(/changes? pending/i);
        expect(applyConfiguration).not.toHaveBeenCalled();
        await act(async () => Simulate.click(applyButton(container)));
        expect(applyConfiguration.mock.calls[0][0].routes.map(route => [
            route.sourceEndpointId, route.destinationEndpointId
        ])).toEqual([
            ['virtual:TimoxVasio:app:audioapp.exe:output:1', 'physical:interface-1:output:1'],
            ['virtual:TimoxVasio:app:audioapp.exe:output:2', 'physical:interface-1:output:2'],
            ['virtual:TimoxVasio:app:audioapp.exe:output:3', 'physical:interface-1:output:3'],
            ['virtual:TimoxVasio:app:audioapp.exe:output:4', 'physical:interface-1:output:4']
        ]);
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});





test('profiled virtual ports can be routed before their applications open channels', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const idleState = {
        ...state,
        engine: { ...state.engine, sampleRate: 44100, state: 'stopped' },
        virtualDrivers: [{ ...state.virtualDrivers[0], clients: [], inputEndpoints: [], outputEndpoints: [] }],
        routes: []
    };
    const applyConfiguration = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = {
        getState: jest.fn().mockResolvedValue(idleState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [
            { processName: 'mixxx.exe', inputChannels: 0, outputChannels: 2 },
            { processName: 'scsynth.exe', inputChannels: 2, outputChannels: 0 }
        ] }),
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
        await act(async () => Simulate.click(button(container, /^Profiles/)));
        for (const name of ['mixxx.exe', 'scsynth.exe']) {
            const profile = within(getByRole(document.body, 'dialog', { name: 'Saved profiles' })).getAllByRole('listitem').find(item => item.textContent.includes(name));
            await act(async () => Simulate.click([...profile.querySelectorAll('button')].find(button => button.textContent === 'Add to routing')));
        }
        await act(async () => Simulate.click([...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === 'Close')));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        const sourceId = 'virtual:TimoxVasio:app:mixxx.exe:output:1';
        const destinationId = 'virtual:TimoxVasio:app:scsynth.exe:input:1';
        await addFromMenu(container, sourceId, destinationId);
        await act(async () => { await Simulate.click(applyButton(container)); });
        expect(applyConfiguration).toHaveBeenCalledWith(expect.objectContaining({
            sampleRate: 44100,
            routes: [expect.objectContaining({ sourceEndpointId: sourceId, destinationEndpointId: destinationId })]
        }));
        expect(container.textContent).toContain('Configured routes are waiting for their application channels to open.');
    } finally {
        await act(async () => root.unmount());
        container.remove(); delete window.vasio; delete window.electronAPI;
    }
});

test('engine controls are available from the header outside the logs view', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const startAudio = jest.fn().mockResolvedValue({ accepted: true });
    const stopAudio = jest.fn().mockResolvedValue({ accepted: true });
    window.vasio = {
        getState: jest.fn().mockResolvedValue({ ...state, virtualDrivers: [{ ...state.virtualDrivers[0], clients: [] }] }),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}),
        startAudio, stopAudio
    };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        const header = within(getByRole(container, 'banner'));
        const startButton = header.getByRole('button', { name: 'Start audio engine' });
        expect(startButton).not.toBeNull();
        await act(async () => { Simulate.click(startButton); await new Promise(resolve => setTimeout(resolve, 200)); });
        expect(startAudio).toHaveBeenCalledTimes(1);
        const stopButton = header.getByRole('button', { name: 'Stop audio engine' });
        expect(stopButton).not.toBeNull();
        await act(async () => { await Simulate.click(stopButton); });
        expect(stopAudio).toHaveBeenCalledTimes(1);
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await activateTab(container, 'Clock');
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
    let onEvent;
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        subscribeEvents: jest.fn(handler => { onEvent = handler; return () => {}; }), onDisconnect: jest.fn(() => () => {}) };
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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

test.each(['1.0', '1.1'])('failed hardware transfer restores software clock, dormant connections and bridges on API %s', async apiVersion => {
    const bridges = [{ id: 'keep', kind: 'capture', defaultRole: 'console', enabled: false, bufferDuration100ns: 0 }];
    const route = { id: 'dormant-right', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:2', gainDb: -3, mute: false };
    const target = { id: 'new-card', name: 'New card', inputEndpoints: [], outputEndpoints: [],
        sampleRates: [], bufferSizes: null, capabilitiesKnown: false };
    let current = { ...state, apiVersion, ...(apiVersion === '1.1' ? { configuredWasapiBridges: bridges, wasapiBridges: [], wasapiDevices: [] } : {}),
        engine: { ...state.engine, state: 'running', physicalDriverId: null,
        clockSource: { kind: 'software' }, sampleRate: 96000, bufferFrames: 128 },
        configuredRoutes: [route], routes: [], physicalDrivers: [target] };
    await withClockApp(current, async container => {
        window.vasio.getState.mockImplementation(async () => current);
        window.vasio.saveDriverBackup = jest.fn().mockResolvedValue('driver-backup.json');
        window.vasio.applyConfiguration.mockImplementation(async draft => {
            if (apiVersion === '1.1') expect(draft.wasapiBridges).toEqual(bridges);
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
        'application:audioapp.exe': { outgoing: 'level-meter' }
    }));
    const route = { id: 'saved-route', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'wasapi:speakers:output:1', gainDb: 0, mute: false };
    const right = { ...route, id: 'right', sourceEndpointId: 'virtual:TimoxVasio:42:output:2',
        destinationEndpointId: 'wasapi:speakers:output:2' };
    const driver = state.virtualDrivers[0];
    const bridge = { id: 'speakers', kind: 'render', endpointId: 'speaker', enabled: true, bufferDuration100ns: 0 };
    const savedState = { ...state, apiVersion: '1.1', routes: [route, right], configuredWasapiBridges: [bridge],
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        expect(container.textContent).toContain('Configuration applied');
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        expect(container.textContent).toContain('Configuration applied');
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
    let resolveProfiles;
    window.vasio = {
        getState: jest.fn(() => new Promise(resolve => { resolveState = resolve; })),
        getApplicationProfiles: jest.fn(() => new Promise(resolve => { resolveProfiles = resolve; })),
        replaceApplicationProfiles: jest.fn(),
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
        expect(within(getByRole(container, 'combobox', { name: 'Physical ASIO driver' })).getAllByRole('option').map(option => option.value)).toEqual(['']);
        expect(queryByRole(container, 'button', { name: 'Apply configuration' })).toBeNull();

        await act(async () => {
            resolveState(state);
            resolveProfiles({ profiles: [{ processName: 'mixxx.exe', inputChannels: 255, outputChannels: 255 }] });
            await Promise.resolve();
        });
        expect(container.textContent).toContain('Interface réelle');
        expect(container.textContent).toContain('Application channel profiles');
        expect(tabPanel(container, 'Clock').compareDocumentPosition(tabPanel(container, 'ASIO'))
            & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(tabPanel(container, 'ASIO').textContent).toContain('mixxx.exe');
        expect(tabPanel(container, 'ASIO').textContent).toContain('255');
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        expect(container.textContent).not.toContain('Process and channel detail');
        expect(graph(container)).not.toBeNull();
        expect(graphPorts(graph(container))).toHaveLength(0);
        const appNode = container.querySelector('[data-node-key="process:TimoxVasio:42"]');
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

test('Routing assigns a profile to an existing process and preserves other profiles', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const profiles = [{ processName: 'mixxx.exe', inputChannels: 255, outputChannels: 255 },
        { processName: 'AudioApp.exe', inputChannels: 2, outputChannels: 192 }];
    window.vasio = {
        getState: jest.fn().mockResolvedValue(state),
        getApplicationProfiles: jest.fn().mockResolvedValue({
            profiles: [{ processName: 'mixxx.exe', inputChannels: 255, outputChannels: 255 }]
        }),
        replaceApplicationProfiles: jest.fn().mockResolvedValue({
            profiles,
            restartRequiredClients: [{ pid: 42, processName: 'AudioApp.exe' }]
        }),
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
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        await chooseContextAction(container.querySelector('[data-node-key="process:TimoxVasio:42"]'), 'Configure process…');
        const outputChannels = document.querySelector('[aria-label="Process profile output channels"]');
        expect(document.querySelector('[aria-label="Process profile input channels"]').value).toBe('2');
        await act(async () => {
            Simulate.change(outputChannels, { target: { value: '192' } });
        });
        await act(async () => {
            Simulate.click(processDialog().getByRole('button', { name: 'Assign profile to this process' }));
            await Promise.resolve();
        });
        expect(window.vasio.replaceApplicationProfiles).toHaveBeenCalledWith(profiles);
        expect(document.body.textContent).toContain('Restart the application');
    } finally {
        await act(async () => { root.unmount(); });
        container.remove();
        delete window.vasio;
        delete window.electronAPI;
    }
});

test('a process profile cannot hide a channel used by a saved connection', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const source = { id: 'virtual:TimoxVasio:42:output:3', name: 'AudioApp Out 3', direction: 'output', channel: 3 };
    const route = { id: 'third', sourceEndpointId: source.id,
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    const routedState = { ...state, routes: [route], virtualDrivers: [{ ...state.virtualDrivers[0],
        clients: [{ ...state.virtualDrivers[0].clients[0], outputChannels: [1, 2, 3] }],
        outputEndpoints: [...state.virtualDrivers[0].outputEndpoints, source] }] };
    const replaceApplicationProfiles = jest.fn();
    window.vasio = { getState: jest.fn().mockResolvedValue(routedState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
        replaceApplicationProfiles, subscribeEvents: jest.fn(() => () => {}),
        onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(container.querySelector('[data-node-key="process:TimoxVasio:42"]'), 'Configure process…');
        await act(async () => { Simulate.click(processDialog().getByRole('button', { name: 'Assign profile to this process' }));
            await Promise.resolve(); });
        expect(replaceApplicationProfiles).not.toHaveBeenCalled();
        expect(getByRole(document.body, 'dialog', { name: 'Process configuration' }).textContent).toContain('Saved connection uses output channel 3');
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});

test('removing a process configuration removes its routes and profile while preserving other routes', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const profile = { processName: 'AudioApp.exe', inputChannels: 2, outputChannels: 2 };
    const processRoute = { id: 'process-out', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:interface-1:output:1', gainDb: 0, mute: false };
    const profileRoute = { id: 'profile-in', sourceEndpointId: 'physical:interface-1:input:1',
        destinationEndpointId: 'virtual:TimoxVasio:app:audioapp.exe:input:1', gainDb: 0, mute: false };
    const otherRoute = { id: 'other', sourceEndpointId: 'physical:interface-1:input:1',
        destinationEndpointId: 'virtual:TimoxVasio:99:input:1', gainDb: 0, mute: false };
    let currentState = { ...state, routes: [processRoute, profileRoute, otherRoute],
        virtualDrivers: [{ ...state.virtualDrivers[0],
            clients: [...state.virtualDrivers[0].clients,
                { pid: 99, processName: 'Other.exe', inputChannels: [1], outputChannels: [] }],
            inputEndpoints: [...state.virtualDrivers[0].inputEndpoints,
                { id: 'virtual:TimoxVasio:99:input:1', name: 'Other In 1', direction: 'input', channel: 1 }] }] };
    const applyConfiguration = jest.fn().mockImplementation(async draft => {
        currentState = { ...currentState, routes: draft.routes, configuredRoutes: draft.routes };
        return { accepted: true };
    });
    const replaceApplicationProfiles = jest.fn().mockResolvedValue({ profiles: [], restartRequiredClients: [] });
    window.vasio = { getState: jest.fn().mockImplementation(async () => currentState),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [profile] }),
        replaceApplicationProfiles, applyConfiguration,
        subscribeEvents: jest.fn(() => () => {}), onDisconnect: jest.fn(() => () => {}) };
    window.electronAPI = { onEngineConnection: jest.fn(() => () => {}),
        onEngineDiagnostic: jest.fn(() => () => {}) };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => { root.render(<App />); await Promise.resolve(); });
        await act(async () => Simulate.click(sectionButton(container, 'Routing')));
        await chooseContextAction(container.querySelector('[data-node-key="process:TimoxVasio:42"]'), 'Configure process…');
        expect(getByRole(document.body, 'dialog', { name: 'Process configuration' }).textContent).toContain('2 saved connections');
        await act(async () => Simulate.click(button(document.body, 'Remove this configuration…')));
        expect(processDialog().getByRole('alert').textContent).toContain('Windows process stays open');
        await act(async () => { Simulate.click(within(processDialog().getByRole('alert')).getAllByRole('button')[0]);
            await new Promise(resolve => setTimeout(resolve, 0)); });
        expect(applyConfiguration.mock.calls[0][0].routes).toEqual([otherRoute]);
        expect(replaceApplicationProfiles).toHaveBeenCalledWith([]);
        expect(container.textContent).toContain('2 saved connections removed and profile removed');
    } finally {
        await act(async () => root.unmount()); container.remove();
        delete window.vasio; delete window.electronAPI;
    }
});

test('the API and diagnostics views use local Swagger assets and the diagnostics API', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.vasio = {
        getState: jest.fn().mockResolvedValue(state),
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        expect(window.vasio.getDiagnostics).toHaveBeenCalledWith(300);
        expect(container.textContent).toContain('Engine ready');
        expect(container.textContent).toContain('Start audio engine');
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
        getApplicationProfiles: jest.fn().mockResolvedValue({ profiles: [] }),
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
