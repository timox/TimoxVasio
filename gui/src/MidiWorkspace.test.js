import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, getByText, within } from '@testing-library/dom';
import MidiWorkspace from './MidiWorkspace';

// A light React Flow: renders node contents and exposes the callbacks so tests
// can right-click blocks and cables and draw connections.
jest.mock('@xyflow/react', () => ({
    ReactFlow: props => {
        globalThis.__midiFlow = props;
        return <div data-testid="flow" onContextMenu={props.onPaneContextMenu}>
            {props.nodes.map(node => <div key={node.id} data-flow-node={node.id}
                onContextMenu={event => { event.stopPropagation(); props.onNodeContextMenu(event, node); }}>
                {node.data.render()}</div>)}
            {props.edges.map(edge => <button type="button" key={edge.id} data-flow-edge={edge.id}
                data-id={edge.id} aria-roledescription="edge" className={edge.className}
                onContextMenu={event => { event.stopPropagation(); props.onEdgeContextMenu(event, edge); }}>{edge.ariaLabel}</button>)}
            {props.children}
        </div>;
    },
    ReactFlowProvider: ({ children }) => children,
    Background: () => null,
    Handle: ({ id }) => <span data-handle={id} />,
    Position: { Left: 'left', Right: 'right' },
    useReactFlow: () => ({ fitView: () => {}, getNodes: () => globalThis.__midiFlow?.nodes || [] }),
    useNodesState: nodes => {
        const [state, setState] = require('react').useState(nodes);
        return [state, setState, () => {}];
    }
}));

const NOW = 1_700_000_000_000;
const document_ = (configuration, extra = {}) => ({
    available: true, backend: 'windows-midi-services', error: null, configuration,
    ports: [
        ...configuration.virtualPorts.map(port => ({ id: `midi:virtual:${port.id}`, name: port.name, kind: 'virtual',
            source: port.input !== false, destination: port.output !== false, online: true, open: true,
            inputEndpointId: 'in', outputEndpointId: null })),
        { id: 'midi:port:1:usb', name: 'UM-ONE In', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 1,
            source: true, destination: false, online: true, open: true,
            activity: { messages: 0, lastUnixMs: null }, clock: { ticks: 0, running: false, bpm: null } },
        { id: 'midi:port:2:usb', name: 'UM-ONE Out', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 2,
            source: false, destination: true, online: true, open: true }
    ],
    routes: configuration.routes.map(route => ({ id: route.id, active: true, forwarded: 0, filtered: 0 })),
    ...extra
});

function memoryStorage() {
    const values = {};
    return { values, getItem: key => values[key] ?? null, setItem: (key, value) => { values[key] = value; } };
}

async function mount(api, storage = memoryStorage()) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<MidiWorkspace api={api} storage={storage} now={NOW} />));
    return { container, storage, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const menuItem = label => [...document.querySelectorAll('.patchbay-context-menu [role="menuitem"]')]
    .find(button => button.textContent === label);
const choose = async (target, label) => {
    await act(async () => Simulate.contextMenu(target, { clientX: 50, clientY: 60 }));
    const item = menuItem(label);
    expect(item).toBeDefined();
    await act(async () => Simulate.click(item));
};
const dialogButton = label => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === label);
const endpointCheckbox = (container, name) => {
    getByText(container, 'MIDI endpoints').closest('details').open = true;
    return getByRole(container, 'checkbox', { name });
};

function fakeApi(initial) {
    let current = initial;
    const listeners = [];
    const api = {
        setMidiClock: jest.fn(async settings => {
            current = { ...current, engineClock: { ...current.engineClock,
                ...(settings.bpm ? { bpm: settings.bpm } : {}),
                ...(settings.transport ? { running: settings.transport !== 'stop', transport: settings.transport } : {}) } };
            return current;
        }),
        getMidi: jest.fn(async () => current),
        replaceMidiConfiguration: jest.fn(async configuration => { current = document_(configuration); return current; }),
        subscribeEvents: jest.fn(callback => { listeners.push(callback); return () => {}; }),
        emit: payload => listeners.forEach(listener => listener({ event: 'supervision.observations', payload }))
    };
    return api;
}

afterEach(() => { document.body.innerHTML = ''; });

test('the MIDI tab adds a MIDI loopback from the graph context menu', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api);
    try {
        expect(view.container.querySelector('[data-flow-node="midi-device:usb"]')).toBeNull();
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(view.container.querySelector('[data-flow-node="midi-device:usb"]').textContent).toContain('UM-ONE In');
        await choose(view.container.querySelector('[data-testid="flow"]'), 'Add MIDI loopback…');
        const name = document.querySelector('[role="dialog"] input:not([type])');
        await act(async () => Simulate.change(name, { target: { value: 'Bitwig' } }));
        const out = [...document.querySelectorAll('[role="dialog"] input[type="checkbox"]')][1];
        await act(async () => Simulate.change(out, { target: { checked: false } }));
        await act(async () => Simulate.click(dialogButton('Save')));
        expect(api.replaceMidiConfiguration).toHaveBeenCalledWith({ virtualPorts: [
            { id: 'bitwig', name: 'Bitwig', input: true, output: false }], routes: [] });
        const app = view.container.querySelector('[data-flow-node="midi-application:bitwig"]');
        expect(app.textContent).toContain('Bitwig In');
        expect(app.textContent).not.toContain('Bitwig Out');
    } finally { await view.unmount(); }
});

test('hidden MIDI endpoints do not push a newly selected device down the map', async () => {
    const positionWith = async count => {
        const doc = document_({ virtualPorts: [], routes: [] });
        const hidden = Array.from({ length: count }, (_, i) => ({ ...doc.ports[0],
            id: 'midi:port:1:other' + i, endpointId: 'other' + i, endpointName: 'AAA ' + i }));
        const view = await mount(fakeApi({ ...doc, ports: [...hidden, ...doc.ports] }));
        try {
            await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
            return globalThis.__midiFlow.nodes.find(node => node.id === 'midi-device:usb').position;
        } finally { await view.unmount(); }
    };
    expect(await positionWith(30)).toEqual(await positionWith(0));
});

test.each([false, true])('removing a virtual port checks bridge routes (connected: %s)', async connected => {
    const other = { id: 'keys', name: 'Keys', portId: 'midi:port:1:usb' };
    const configuration = {
        virtualPorts: [{ id: 'ret', name: 'Return', input: false, output: true }],
        bridge: { enabled: true, ports: [other, { id: 'return', name: 'Return', portId: 'midi:virtual:ret' }] },
        routes: connected ? [{ id: 'keep', source: 'midi:bridge:keys', destination: 'midi:bridge:return' }] : []
    };
    const api = fakeApi(document_(configuration));
    const view = await mount(api);
    try {
        await choose(view.container.querySelector('[data-flow-node="midi-application:ret"]'), 'Remove MIDI loopback');
        if (connected) {
            expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
            expect(getByRole(view.container, 'alert').textContent).toContain('Disconnect the MIDI route');
        } else {
            expect(api.replaceMidiConfiguration).toHaveBeenCalledWith({
                virtualPorts: [], routes: [], bridge: { enabled: true, ports: [other] }
            });
        }
    } finally { await view.unmount(); }
});

test('drawing a cable creates a MIDI route and its context menu deletes it', async () => {
    const api = fakeApi(document_({ virtualPorts: [{ id: 'bitwig', name: 'Bitwig', input: true, output: true }], routes: [] }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'Bitwig').click());
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const flow = globalThis.__midiFlow;
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:virtual:bitwig', targetHandle: 'in:midi:virtual:bitwig' })).toBe(false);
        await act(async () => flow.onConnect({ source: 'midi-application:bitwig', target: 'midi-device:usb',
            sourceHandle: 'out:midi:virtual:bitwig', targetHandle: 'in:midi:port:2:usb' }));
        const sent = api.replaceMidiConfiguration.mock.calls[0][0];
        expect(sent.routes).toEqual([expect.objectContaining({ source: 'midi:virtual:bitwig', destination: 'midi:port:2:usb', enabled: true })]);
        const edge = view.container.querySelector(`[data-flow-edge="route:${sent.routes[0].id}"]`);
        expect(edge).not.toBeNull();
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({
            type: 'circuit', data: { routeType: 'midi', label: 'MIDI' }
        });
        await act(async () => Simulate.click(edge));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => Simulate.keyDown(edge, { key: 'F10', shiftKey: true }));
        const properties = menuItem('Connection properties…');
        expect(properties).toBe(document.activeElement);
        await act(async () => Simulate.click(properties));
        expect(document.querySelector('[role="dialog"][aria-label="MIDI connection properties"]').textContent).toContain('Active · 0 messages');
        await act(async () => Simulate.click(dialogButton('Close')));
        await choose(edge, 'Delete connection');
        expect(api.replaceMidiConfiguration.mock.calls[1][0].routes).toEqual([]);
    } finally { await view.unmount(); }
});

test('a connection can filter individual MIDI 1.0 messages and source channels', async () => {
    const route = { id: 'types', source: 'midi:port:1:usb', destination: 'midi:port:2:usb',
        messages: ['notes', 'systemRealtime'] };
    const api = fakeApi(document_({ virtualPorts: [], routes: [route] }));
    const view = await mount(api);
    try {
        const cable = getByRole(view.container, 'button', { name: /UM-ONE In to UM-ONE/ });
        await choose(cable, 'Connection properties…');
        const dialog = within(getByRole(document.body, 'dialog', { name: 'MIDI connection properties' }));
        expect(dialog.getByRole('checkbox', { name: 'Note off' }).checked).toBe(true);
        expect(dialog.getByRole('checkbox', { name: 'Start' }).checked).toBe(true);
        expect(dialog.getByRole('checkbox', { name: 'NRPN' }).checked).toBe(false);
        await act(async () => dialog.getByRole('button', { name: 'Clear message selection' }).click());
        expect(dialog.getByRole('button', { name: 'Save' }).disabled).toBe(true);
        await act(async () => dialog.getByRole('checkbox', { name: 'Clock' }).click());
        await act(async () => dialog.getByRole('checkbox', { name: 'RPN' }).click());
        await act(async () => dialog.getByRole('button', { name: 'Clear channel selection' }).click());
        await act(async () => dialog.getByRole('checkbox', { name: '4', exact: true }).click());
        await act(async () => dialog.getByRole('button', { name: 'Save' }).click());
        expect(api.replaceMidiConfiguration).toHaveBeenCalledWith(expect.objectContaining({ routes: [
            expect.objectContaining({ id: 'types', channels: [4], messages: ['clock', 'rpn'] })
        ] }));
    } finally { await view.unmount(); }
});

test('cable appearance follows its source palette without rewriting the MIDI route', async () => {
    const route = { id: 'colored', source: 'midi:port:1:usb', destination: 'midi:port:2:usb' };
    const api = fakeApi(document_({ virtualPorts: [], routes: [route] }));
    const view = await mount(api);
    try {
        const cable = getByRole(view.container, 'button', { name: /UM-ONE In to UM-ONE/ });
        await choose(cable, 'Appearance…');
        const cableForm = within(getByRole(document.body, 'dialog', { name: 'MIDI cable appearance' }));
        await act(async () => Simulate.change(cableForm.getByRole('textbox', { name: 'Cable label' }), { target: { value: 'Notes' } }));
        await act(async () => Simulate.change(cableForm.getByRole('combobox', { name: /Cable color/ }), { target: { value: '2' } }));
        await act(async () => Simulate.submit(cableForm.getByRole('button', { name: 'Save appearance' }).closest('form')));
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({
            style: { stroke: 'var(--palette-violet-cable-2)' }, data: { label: 'Notes' }
        });
        const endpoint = getByRole(view.container, 'group', { name: 'MIDI device UM-ONE' });
        await choose(endpoint, 'Appearance…');
        const blockForm = within(getByRole(document.body, 'dialog', { name: 'MIDI block appearance' }));
        await act(async () => Simulate.change(blockForm.getByRole('combobox', { name: 'Endpoint role' }), { target: { value: 'Passthru' } }));
        await act(async () => Simulate.change(blockForm.getByRole('combobox', { name: 'Block palette' }), { target: { value: 'amber' } }));
        await act(async () => Simulate.change(blockForm.getByRole('combobox', { name: 'Outgoing cable style' }), { target: { value: 'straight' } }));
        await act(async () => Simulate.submit(blockForm.getByRole('button', { name: 'Save appearance' }).closest('form')));
        expect(within(endpoint).getByText('Passthru')).toBeTruthy();
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({
            style: { stroke: 'var(--palette-amber-cable-2)' }, data: { label: 'Notes', outgoingStyle: 'straight' }
        });
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('a BPM display is assigned to a port and shows its clock, activity apart', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api);
    try {
        await choose(view.container.querySelector('[data-testid="flow"]'), 'Add BPM display…');
        const select = document.querySelector('[role="dialog"] select');
        await act(async () => Simulate.change(select, { target: { value: 'midi:port:1:usb' } }));
        await act(async () => Simulate.click(dialogButton('Save')));
        const widget = () => view.container.querySelector('.midi-bpm-widget');
        expect(widget().textContent).toContain('UM-ONE · UM-ONE In');
        expect(widget().textContent).toContain('No clock received');
        expect(JSON.parse(view.storage.values['timox-vssc.midi.bpmWidgets'])[0].portId).toBe('midi:port:1:usb');
        expect(view.container.querySelector('[data-flow-edge^="widget:"]')).not.toBeNull();

        // Clock ticks light the clock light and the BPM, not the activity light.
        await act(async () => api.emit({ midi: { ports: [{ portId: 'midi:port:1:usb', online: true, open: true,
            activity: { messages: 0, lastUnixMs: null },
            clock: { ticks: 96, running: true, bpm: 120, lastTickUnixMs: NOW - 10, echoSuspected: false, transport: 'start' } }] } }));
        expect(widget().querySelector('.midi-bpm-value').textContent).toBe('120.0');
        expect(widget().textContent).toContain('start');
        expect(widget().querySelector('.midi-led.clock').className).toContain('on');
        const device = view.container.querySelector('[data-flow-node="midi-device:usb"]');
        expect(device.querySelector('.midi-led').className).not.toContain('on');
        expect(device.textContent).toContain('♩ 120.0');

        // An echoed clock is shown as such.
        await act(async () => api.emit({ midi: { ports: [{ portId: 'midi:port:1:usb',
            activity: { messages: 3, lastUnixMs: NOW - 50 },
            clock: { ticks: 98, running: true, bpm: 120, lastTickUnixMs: NOW - 10, echoSuspected: true } }] } }));
        expect(widget().textContent).toContain('Possible echo');
        expect(device.querySelector('.midi-led').className).toContain('on');

        // Removing the display only affects the presentation.
        await choose(view.container.querySelector('[data-flow-node^="bpm:"]'), 'Remove BPM display');
        expect(widget()).toBeNull();
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('connecting a port to a BPM display assigns it without creating a route', async () => {
    const storage = memoryStorage();
    storage.setItem('timox-vssc.midi.bpmWidgets', JSON.stringify([{ id: 'w1', portId: '' }]));
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api, storage);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(view.container.querySelector('.midi-bpm-widget').textContent).toContain('Not assigned');
        await act(async () => globalThis.__midiFlow.onConnect({ source: 'midi-device:usb', target: 'bpm:w1',
            sourceHandle: 'out:midi:port:1:usb', targetHandle: 'in:widget' }));
        expect(view.container.querySelector('.midi-bpm-widget').textContent).toContain('UM-ONE In');
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('active endpoints are placed and local graph profiles restore layout and selection', async () => {
    const snapshot = document_({ virtualPorts: [], routes: [] });
    snapshot.ports[0].activeClients = 2;
    snapshot.ports[0].clients = [{ processName: 'Renoise.exe' }];
    snapshot.ports[1].clients = [{ processName: 'Renoise.exe' }, { processName: 'Traktor Pro 4.exe' }, { processName: 'mixxx.exe' }];
    const api = fakeApi(snapshot);
    const view = await mount(api);
    document.documentElement.style.setProperty('--length-320', '320px');
    try {
        expect(endpointCheckbox(view.container, 'UM-ONE').checked).toBe(false);
        await act(async () => api.emit({ midi: { ports: [{ portId: 'midi:port:1:usb', online: true,
            activity: { lastUnixMs: NOW - 10 } }] } }));
        const active = endpointCheckbox(view.container, /UM-ONE.*Active/);
        expect(active.checked).toBe(true);
        expect(active.disabled).toBe(true);
        for (const name of ['Renoise.exe', 'Traktor Pro 4.exe', 'mixxx.exe']) {
            const app = getByRole(view.container, 'group', { name: `MIDI application ${name}` });
            expect(within(app).getByText('App')).toBeTruthy();
            expect(within(app).getByText(name)).toBeTruthy();
            const capability = name === 'mixxx.exe' ? /Can send MIDI clock via a controller mapping/ : /Sends or follows MIDI clock/;
            expect(within(app).getByText(capability)).toBeTruthy();
            expect(globalThis.__midiFlow.edges.filter(edge => edge.ariaLabel === `${name} has UM-ONE open`)).toHaveLength(1);
        }
        await act(async () => api.emit({ midi: { ports: [] } }));
        await act(async () => getByRole(view.container, 'button', { name: 'Auto-arrange' }).click());
        const arrangedPosition = globalThis.__midiFlow.nodes.find(node => node.id === 'midi-device:usb').position;
        const domain = globalThis.__midiFlow.nodes.find(node => node.id === 'midi-synchronized-domain');
        expect(arrangedPosition.x + 240).toBeLessThan(domain.position.x);
        await act(async () => getByRole(view.container, 'button', { name: /MIDI profiles/ }).click());
        const profile = within(getByRole(document.body, 'dialog', { name: 'MIDI graph profiles' }));
        await act(async () => Simulate.change(profile.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'Studio' } }));
        await act(async () => Simulate.submit(profile.getByRole('button', { name: 'Save graph profile' }).closest('form')));
        await act(async () => profile.getByRole('button', { name: 'Close' }).click());
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(view.container.querySelector('[data-flow-node="midi-device:usb"]')).toBeNull();
        await act(async () => getByRole(view.container, 'button', { name: /MIDI profiles/ }).click());
        await act(async () => getByRole(document.body, 'button', { name: 'Load Studio' }).click());
        expect(globalThis.__midiFlow.nodes.find(node => node.id === 'midi-device:usb').position).toEqual(arrangedPosition);
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { document.documentElement.style.removeProperty('--length-320'); await view.unmount(); }
});

test('an unavailable MIDI engine is reported without blocking the tab', async () => {
    const api = fakeApi(null);
    api.getMidi.mockRejectedValue(new Error('The MIDI patchbay is not running in this engine'));
    const view = await mount(api);
    try {
        expect(view.container.querySelector('[role="alert"]').textContent).toContain('not running');
    } finally { await view.unmount(); }
});

test('missing Windows MIDI Services explains the required framework and no fallback', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }, {
        available: false, backend: '', error: 'Windows MIDI Services backend unavailable', ports: []
    }));
    const view = await mount(api);
    try {
        expect(view.container.querySelector('.midi-status').textContent)
            .toContain('Windows MIDI Services (Windows.Devices.Midi2) is not available');
        expect(view.container.querySelector('[data-flow-node="midi-router"]').textContent).toContain('Unavailable');
        expect(view.container.querySelector('.midi-status').textContent).toContain('no legacy MIDI fallback');
    } finally { await view.unmount(); }
});

test('the engine clock follows the reference clock and is driven from its block menu', async () => {
    const configuration = { virtualPorts: [], routes: [
        { id: 'keys-to-synth', source: 'midi:port:1:usb', destination: 'midi:port:2:usb', enabled: true }] };
    const base = document_(configuration);
    const api = fakeApi({ ...base,
        ports: [{ id: 'midi:clock:engine', name: 'Engine clock', kind: 'engineClock', source: true, destination: false,
            online: true, open: true, clock: { ticks: 0, running: false, bpm: null } }, ...base.ports],
        referenceClock: { source: 'asio', nominalSampleRate: 48000, measuredSampleRate: 48000.48, driftPpm: 10, measuredOverSeconds: 30 },
        engineClock: { bpm: 120, running: false, ticks: 0, transport: null } });
    const view = await mount(api);
    try {
        expect(view.container.querySelector('.midi-reference-clock').textContent)
            .toBe('Reference clock: sound card 48000.48 Hz (+10.0 ppm vs Windows counter)');
        await act(async () => endpointCheckbox(view.container, 'Engine clock').click());
        const block = view.container.querySelector('[data-flow-node="midi-engine-clock"]');
        expect(block.textContent).toContain('Counted in sound card samples');
        expect(block.textContent).toContain('120.0');
        await choose(block, 'Start clock');
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ transport: 'start' });
        expect(view.container.querySelector('[data-flow-node="midi-engine-clock"]').textContent).toContain('Running');
        await choose(view.container.querySelector('[data-flow-node="midi-engine-clock"]'), 'Set tempo…');
        await act(async () => Simulate.change(document.querySelector('[role="dialog"] input'), { target: { value: '98.5' } }));
        await act(async () => Simulate.click(dialogButton('Save')));
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ bpm: 98.5 });
        expect(view.container.querySelector('[data-flow-node="midi-engine-clock"]').textContent).toContain('98.5');

        for (const source of ['link', 'mixxx-link:midi:port:1:usb']) {
            await choose(block, 'MIDI clock source…');
            const select = document.querySelector('[role="dialog"] select');
            expect([...select.options].some(option => option.value === source)).toBe(true);
            await act(async () => Simulate.change(select, { target: { value: source } }));
            await act(async () => Simulate.click(dialogButton('Save')));
            expect(api.setMidiClock).toHaveBeenLastCalledWith({ source });
        }

        // An incoming clock can be reclocked on the card from the connection properties.
        await choose(view.container.querySelector('[data-flow-edge="route:keys-to-synth"]'), 'Connection properties…');
        const reclock = [...document.querySelectorAll('[role="dialog"] label.checkbox')]
            .find(label => label.textContent.startsWith('Reclock')).querySelector('input');
        await act(async () => Simulate.change(reclock, { target: { checked: true } }));
        await act(async () => Simulate.click(dialogButton('Save')));
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toEqual(
            { id: 'keys-to-synth', source: 'midi:port:1:usb', destination: 'midi:port:2:usb', enabled: true, reclock: true });
    } finally { await view.unmount(); }
});

test('opening an incoming monitor requests its source and displays incoming clock ticks', async () => {
    const state = document_({ virtualPorts: [], routes: [] });
    const source = state.ports[0];
    const api = fakeApi(state);
    api.observeMidi = jest.fn(async ids => ({ ...state, ports: [
        { ...source, open: ids.includes(source.id), recentMessages: ids.includes(source.id)
            ? [{ sequence: 3, unixMs: NOW, words: [0x10F80000], eventNs: '9007199254740993',
                timestampSource: 'service', frame: 0, generation: 2 }] : [] }, state.ports[1]
    ] }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await choose(view.container.querySelector('[data-flow-node="midi-device:usb"]'), 'Monitor incoming MIDI…');
        expect(api.observeMidi).toHaveBeenLastCalledWith([source.id], { [source.id]: 0 });
        expect(view.container.querySelector('.patchbay-port.source').textContent).toContain('Timox · Monitor');
        expect(getByRole(view.container, 'table', { name: 'Received MIDI messages' }).textContent).toMatch(/clock/i);
        expect(view.container.textContent).toContain('2 packets missed between reads');
        await act(async () => getByRole(view.container, 'checkbox', { name: 'Show timing' }).click());
        expect(view.container.textContent).toContain('9007199254740993 ns · service · Frame 0 · Generation 2');
        await act(async () => getByRole(view.container, 'button', { name: 'Remove monitor for UM-ONE In' }).click());
        expect(api.observeMidi).toHaveBeenLastCalledWith([]);
    } finally { await view.unmount(); }
});

test('engine-owned ports display usage tags instead of an engine process and attachment cable', async () => {
    const state = document_({ virtualPorts: [], routes: [{ id: 'clock', source: 'midi:clock:engine', destination: 'midi:port:2:usb' }] });
    for (const port of state.ports) port.clients = [{ processId: 99, processName: 'TimoxVirtualAsioEngine.exe' }];
    const view = await mount(fakeApi(state));
    try {
        const device = getByRole(view.container, 'group', { name: 'MIDI device UM-ONE' });
        expect(device.querySelector('.patchbay-port.destination').textContent).toContain('Timox · Clock route');
        expect(device.querySelector('.patchbay-port.source').textContent).not.toContain('Timox · Clock route');
        expect(view.container.querySelector('[data-flow-node="midi-process:99"]')).toBeNull();
        expect(globalThis.__midiFlow.edges.some(edge => edge.id.startsWith('session:'))).toBe(false);
    } finally { await view.unmount(); }
});

test.each([['midi-clock', false], ['midi-clock', true], ['midi-learn', true]])(
    '%s has one selected clock master when running is %s', async (mode, running) => {
    const base = document_({ virtualPorts: [], routes: [] });
    const masterId = base.ports[0].id;
    const api = fakeApi({ ...base,
        ports: [{ id: 'midi:clock:engine', name: 'Engine clock', kind: 'engineClock', source: true,
            online: true, open: true, clock: { running: true } }, ...base.ports,
            { ...base.ports[0], id: 'midi:port:1:other', endpointId: 'other', endpointName: 'Other input', clock: { running: true } }],
        referenceClock: { source: 'asio' }, engineClock: { mode, bpm: 120, running,
            source: mode === 'midi-clock' ? masterId : null, learnedSignals: { beat: { port: masterId } } } });
    const view = await mount(api);
    try {
        const master = getByText(view.container, /Selected clock input:/);
        expect(master.textContent).toContain('UM-ONE In');
        expect(master.textContent).not.toContain('Other input');
        expect(master.textContent).toContain(mode === 'midi-clock' ? 'waiting for clock ticks' : 'MIDI Learn');
        expect(getByText(view.container, /Clock ticks on other inputs:/).textContent).not.toContain('Engine clock');
        expect(getByText(view.container, /Clock ticks on other inputs:/).textContent).toContain('Other input');
        const block = view.container.querySelector('[data-flow-node="midi-engine-clock"]');
        await act(async () => Simulate.contextMenu(block, { clientX: 10, clientY: 10 }));
        for (const action of ['Start clock', 'Continue clock', 'Stop clock', 'Set tempo…']) {
            expect(menuItem(action).disabled).toBe(true);
        }
        expect(menuItem('MIDI clock source…').disabled).toBe(false);
    } finally { await view.unmount(); }
});

test.each(['link', 'mixxx-link'])('%s shows the bridge and its direction in the graph', async mode => {
    const base = document_({ virtualPorts: [], routes: [] });
    const input = base.ports[0];
    const api = fakeApi({ ...base,
        ports: [...base.ports, { id: 'midi:clock:engine', kind: 'engineClock', source: true }],
        engineClock: { mode, source: mode === 'link' ? null : input.id, linkPeers: 2, bpm: 128 } });
    const view = await mount(api);
    try {
        expect(getByRole(view.container, 'group', { name: 'Ableton Link bridge' }).textContent).toContain('Link peers: 2');
        const edge = globalThis.__midiFlow.edges.find(item => item.id === 'ableton-link-clock');
        expect(edge).toMatchObject(mode === 'link'
            ? { source: 'midi-link-bridge', target: 'midi-engine-clock' }
            : { source: 'midi-device:usb', target: 'midi-link-bridge', sourceHandle: `out:${input.id}` });
        for (const id of [edge.source, edge.target])
            expect(view.container.querySelector(`[data-flow-node="${id}"]`)).toBeTruthy();
    } finally { await view.unmount(); }
});

test('without a running reference clock the engine clock cannot be started and shows why', async () => {
    const base = document_({ virtualPorts: [], routes: [] });
    const api = fakeApi({ ...base,
        ports: [{ id: 'midi:clock:engine', name: 'Engine clock', kind: 'engineClock', source: true, destination: false,
            online: true, open: true, clock: { ticks: 0, running: false, bpm: null } }, ...base.ports],
        referenceClock: { source: 'none', nominalSampleRate: null, measuredSampleRate: null, driftPpm: null, measuredOverSeconds: 0 },
        engineClock: { bpm: 120, running: true, waitingForReferenceClock: true, ticks: 40, transport: 'start' } });
    const view = await mount(api);
    try {
        expect(view.container.querySelector('.midi-reference-clock').textContent).toBe('Reference clock: not running (start audio)');
        await act(async () => endpointCheckbox(view.container, 'Engine clock').click());
        const block = view.container.querySelector('[data-flow-node="midi-engine-clock"]');
        expect(block.textContent).toContain('Waiting for the reference clock');
        await act(async () => Simulate.contextMenu(block, { clientX: 10, clientY: 10 }));
        expect(menuItem('Start clock').disabled).toBe(true);
    } finally { await view.unmount(); }
});


test('router assignments and enable state persist through the MIDI configuration API', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api);
    try {
        const router = () => view.container.querySelector('[data-flow-node="midi-router"]');
        expect(router().textContent).toContain('Disabled');
        expect(view.container.querySelector('[aria-label="Synchronized MIDI domain"]')).not.toBeNull();
        await choose(router(), 'Assign ports…');
        const dialog = document.querySelector('[role="dialog"]');
        await act(async () => Simulate.keyDown(dialog, { key: 'Tab', shiftKey: true }));
        expect(document.activeElement).toBe(dialogButton('Apply'));
        await act(async () => Simulate.change(getByRole(dialog, 'textbox', { name: 'Internal name for UM-ONE · UM-ONE In' }), { target: { value: 'Controller' } }));
        await act(async () => getByRole(dialog, 'checkbox', { name: 'Assign UM-ONE · UM-ONE In' }).click());
        await act(async () => Simulate.click(dialogButton('Apply')));
        expect(api.replaceMidiConfiguration).toHaveBeenLastCalledWith({ virtualPorts: [], routes: [], bridge: {
            enabled: false, ports: [{ id: 'port', name: 'Controller', portId: 'midi:port:1:usb' }]
        } });
        expect(view.container.querySelector('[data-flow-node="midi-alias:port"]').textContent).toContain('Bound to UM-ONE · UM-ONE In');
        expect(view.container.querySelector('.midi-status').textContent).toContain('0 connections');
        const assignment = globalThis.__midiFlow.edges.find(edge => edge.id === 'assignment:midi:bridge:port:in');
        expect(assignment).toMatchObject({ selectable: false, deletable: false, source: 'midi-device:usb' });
        await choose(router(), 'Enable bridge');
        expect(api.replaceMidiConfiguration.mock.calls.at(-1)[0].bridge.enabled).toBe(true);
        expect(router().textContent).toContain('Waiting for the reference');
        await choose(router(), 'Disable bridge');
        expect(api.replaceMidiConfiguration.mock.calls.at(-1)[0].bridge.enabled).toBe(false);
        const flow = globalThis.__midiFlow;
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:port:1:usb', targetHandle: 'in:midi:bridge:port' })).toBe(false);
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:bridge:port', targetHandle: 'in:midi:port:2:usb' })).toBe(false);
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:clock:engine', targetHandle: 'in:midi:bridge:port' })).toBe(true);
        const calls = api.replaceMidiConfiguration.mock.calls.length;
        await act(async () => flow.onConnect({ sourceHandle: 'out:midi:bridge:port', targetHandle: 'in:midi:port:2:usb' }));
        expect(api.replaceMidiConfiguration).toHaveBeenCalledTimes(calls);
    } finally { await view.unmount(); }
});

test('router stays unavailable and assignments with internal routes cannot be removed', async () => {
    const bridge = { enabled: true, ports: [{ id: 'in', name: 'Controller', portId: 'midi:port:1:usb' }] };
    const api = fakeApi(document_({ virtualPorts: [], bridge,
        routes: [{ id: 'internal', source: 'midi:clock:engine', destination: 'midi:bridge:in' }] }));
    const view = await mount(api);
    try {
        await choose(view.container.querySelector('[data-flow-node="midi-router"]'), 'Assign ports…');
        const dialog = document.querySelector('[role="dialog"]');
        expect(getByRole(dialog, 'checkbox', { name: 'Assign UM-ONE · UM-ONE In' }).disabled).toBe(true);
        expect(dialog.textContent).toContain('In use by 1 connection');
        expect(dialog.textContent).toContain('Disconnect an internal port before removing its assignment');
    } finally { await view.unmount(); }
    const unavailable = await mount(fakeApi(document_({ virtualPorts: [], routes: [], bridge }, { available: false })));
    try {
        expect(unavailable.container.querySelector('[data-flow-node="midi-router"]').textContent).toContain('Unavailable');
        await act(async () => Simulate.contextMenu(unavailable.container.querySelector('[data-flow-node="midi-router"]')));
        expect(menuItem('Disable bridge').disabled).toBe(true);
    } finally { await unavailable.unmount(); }
});


test('bridge module shows its real reference and opens contextual help', async () => {
    const view = await mount(fakeApi(document_({ virtualPorts: [], routes: [], bridge: { enabled: true, ports: [] } }, {
        referenceClock: { source: 'asio', nominalSampleRate: 48000 }
    })));
    try {
        const module = view.container.querySelector('[data-flow-node="midi-router"]');
        expect(module.textContent).toContain('ModuleMIDI bridgeEnabled');
        expect(module.textContent).toContain('Reference · ASIO · 48000 Hz');
        expect(module.textContent).toContain('0 ports assigned');
        await choose(module, 'Help: MIDI time bridge');
        expect(document.querySelector('[role="dialog"]').textContent).toContain('Timing is automatic');
        await act(async () => Simulate.click(dialogButton('Close')));
        await choose(module, 'Assign ports…');
        const dialog = document.querySelector('[role="dialog"]');
        expect([...dialog.querySelectorAll('th')].map(cell => cell.textContent)).toEqual([
            'Ordinary port', 'Capability', 'Internal name', 'Assigned', 'Connections'
        ]);
        await act(async () => getByRole(dialog, 'checkbox', { name: 'Assign UM-ONE · UM-ONE In' }).click());
        expect(getByRole(dialog, 'textbox', { name: 'Internal name for UM-ONE · UM-ONE In' }).value).toBe('UM-ONE In');
        await act(async () => Simulate.click(dialogButton('Cancel')));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally { await view.unmount(); }
});

test('clock discovery temporarily listens to shared sources and only routes F8 to selected outputs', async () => {
    const state = document_({ virtualPorts: [], routes: [] }, { referenceClock: { source: 'asio', nominalSampleRate: 48000 } });
    const [source, output] = state.ports;
    Object.assign(source, { open: false, supportsMultiClient: true });
    const second = { ...output, id: 'midi:port:1:synth', name: 'Synth', endpointName: 'Synthesizer' };
    state.ports.push(second, { ...source, id: 'midi:port:1:exclusive', name: 'Private', supportsMultiClient: false });
    const api = fakeApi(state);
    api.observeMidi = jest.fn(async ids => ids.includes(source.id) ? { ...state, ports: [
        { ...source, open: true, clock: { running: true, bpm: 120, ticks: 48 } }, ...state.ports.slice(1)] } : state);
    const view = await mount(api);
    try {
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        expect(api.observeMidi).toHaveBeenLastCalledWith([source.id]);
        const dialog = within(document.querySelector('[role="dialog"]'));
        const select = dialog.getByRole('combobox');
        expect(select.textContent).toContain('120.0 BPM');
        await act(async () => Simulate.change(select, { target: { value: source.id } }));
        for (const box of dialog.getAllByRole('checkbox')) await act(async () => box.click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => dialogButton('Route corrected clock').click());
        const saved = api.replaceMidiConfiguration.mock.calls[0][0];
        expect(saved.virtualPorts).toEqual([]);
        expect(saved.routes).toEqual([output, second].map(target => expect.objectContaining({
            source: source.id, destination: target.id, messages: ['clock'], enabled: true, reclock: true
        })));
        expect(api.observeMidi).toHaveBeenLastCalledWith([]);
    } finally { await view.unmount(); }
});

test('routing the existing engine clock never starts transport or doubles an existing clock', async () => {
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'software', nominalSampleRate: 48000 },
        engineClock: { mode: 'manual', bpm: 110, running: false }
    });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true, name: 'Engine clock' });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => Simulate.change(dialog.getByRole('combobox'), { target: { value: 'midi:clock:engine' } }));
        await act(async () => dialog.getByRole('checkbox').click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toMatchObject({
            source: 'midi:clock:engine', messages: ['clock'], reclock: false
        });
        expect(api.setMidiClock).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});
