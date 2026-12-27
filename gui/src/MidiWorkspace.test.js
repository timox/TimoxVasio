import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, getByText, within } from '@testing-library/dom';
import MidiWorkspace from './MidiWorkspace';
import { externalClockStatus } from './MidiGraphNodes';

test('clock loss preserves transport and explicit Stop wins even with continuing F8', () => {
    const input = { running: false, lastTickUnixMs: 200, transportUnixMs: 100 };
    expect(externalClockStatus({ transport: 'start' }, input)).toContain('transport still active');
    expect(externalClockStatus({ transport: 'continue' }, { ...input, transportUnixMs: 300 })).toBe('Waiting for F8');
    expect(externalClockStatus({ transport: 'stop' }, { ...input, running: true })).toBe('Transport stopped');
});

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
    useStore: selector => selector({ nodeLookup: new Map() }),
    useNodesState: nodes => {
        const [state, setState] = require('react').useState(nodes);
        return [state, setState, () => {}];
    }
}));

const NOW = 1_700_000_000_000;
const document_ = (configuration, extra = {}) => ({
    available: true, supportsRouteActions: true, backend: 'windows-midi-services', error: null, configuration,
    ports: [
        ...configuration.virtualPorts.map(port => ({ id: `midi:virtual:${port.id}`, name: port.name, kind: 'virtual',
            source: port.input !== false, destination: port.output !== false, online: true, open: true,
            inputEndpointId: 'in', outputEndpointId: null })),
        { id: 'midi:port:1:usb', name: 'UM-ONE In', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 1,
            source: true, destination: false, online: true, open: true,
            activity: { messages: 0, lastUnixMs: null }, clock: { ticks: 0, running: false, bpm: null } },
        { id: 'midi:port:2:usb', name: 'UM-ONE Out', kind: 'port', endpointId: 'usb', endpointName: 'UM-ONE', group: 2,
            source: false, destination: true, online: true, open: true },
        { id: 'midi:port:1:timox-bridge', name: 'TimoxVasio', kind: 'port', endpointId: 'timox-bridge',
            source: true, destination: true, online: true, open: true }
    ],
    routes: configuration.routes.map(route => ({ id: route.id, active: true, forwarded: 0, filtered: 0 })),
    ...extra
});

function memoryStorage() {
    const values = {};
    return { values, getItem: key => values[key] ?? null, setItem: (key, value) => { values[key] = value; } };
}

async function mount(api, storage = memoryStorage(), view = 'Map') {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const display = active => act(async () => root.render(<MidiWorkspace active={active} api={api} storage={storage} now={NOW} />));
    await display(true);
    if (view === 'Map') await act(async () => getByRole(container, 'button', { name: 'Map' }).click());
    return { container, storage, display, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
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
const openClockView = view => act(async () => getByRole(view.container, 'button', { name: 'Clock' }).click());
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

test('only TimoxVasio appears initially, without test ports, aliases, loops or application nodes', async () => {
    const doc = document_({ virtualPorts: [{ id: 'proof', name: 'SDK Proof' }], routes: [] });
    doc.ports.push({ ...doc.ports[1], endpointId: 'test', id: 'midi:port:1:test', transport: 'BLOOP', name: 'Test' },
        { ...doc.ports[1], kind: 'bridge', id: 'midi:bridge:usb' });
    const view = await mount(fakeApi(doc));
    try {
        expect(globalThis.__midiFlow.nodes.map(node => node.id)).toEqual(['midi-router']);
        expect(globalThis.__midiFlow.edges).toEqual([]);
        expect(view.container.querySelector('.midi-endpoint-list').querySelectorAll('input[type=checkbox]')).toHaveLength(1);
        const block = getByRole(view.container, 'group', { name: 'TimoxVasio MIDI' });
        expect(block.querySelector('[data-handle="out:midi:port:1:timox-bridge"]').parentNode.textContent).toContain('From apps');
        expect(block.querySelector('[data-handle="in:midi:port:1:timox-bridge"]').parentNode.textContent).toContain('To apps');
        await act(async () => Simulate.contextMenu(view.container.querySelector('[data-testid="flow"]')));
        expect(menuItem('Add MIDI loopback…')).toBeUndefined();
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

test('drawing a cable creates a MIDI route and its context menu deletes it', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const flow = globalThis.__midiFlow;
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:port:1:timox-bridge', targetHandle: 'in:midi:port:1:timox-bridge' })).toBe(false);
        await act(async () => flow.onConnect({ source: 'midi-router', target: 'midi-device:usb',
            sourceHandle: 'out:midi:port:1:timox-bridge', targetHandle: 'in:midi:port:2:usb' }));
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => menuItem('Allow all messages').click());
        const sent = api.replaceMidiConfiguration.mock.calls[0][0];
        expect(sent.routes).toEqual([expect.objectContaining({ source: 'midi:port:1:timox-bridge', destination: 'midi:port:2:usb', enabled: true })]);
        const edge = view.container.querySelector(`[data-flow-edge="route:${sent.routes[0].id}"]`);
        expect(edge).not.toBeNull();
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({
            type: 'circuit', data: { routeType: 'midi', label: 'All messages' }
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
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const cable = getByRole(view.container, 'button', { name: /UM-ONE In to UM-ONE/ });
        await choose(cable, 'Connection properties…');
        const dialog = within(getByRole(document.body, 'dialog', { name: 'MIDI connection properties' }));
        expect(dialog.getByRole('checkbox', { name: 'Note off' }).checked).toBe(true);
        expect(dialog.getByRole('checkbox', { name: 'Start' }).checked).toBe(true);
        expect(dialog.getByRole('checkbox', { name: 'NRPN' }).checked).toBe(false);
        await act(async () => dialog.getByRole('button', { name: 'Clock + transport + position' }).click());
        for (const name of ['Clock', 'Start', 'Continue', 'Stop', 'Song position'])
            expect(dialog.getByRole('checkbox', { name }).checked).toBe(true);
        expect(dialog.getByRole('checkbox', { name: 'Note off' }).checked).toBe(false);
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
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const cable = getByRole(view.container, 'button', { name: /UM-ONE In to UM-ONE/ });
        await choose(cable, 'Appearance…');
        const cableForm = within(getByRole(document.body, 'dialog', { name: 'MIDI cable appearance' }));
        await act(async () => Simulate.change(cableForm.getByRole('textbox', { name: 'Cable label' }), { target: { value: 'Notes' } }));
        await act(async () => Simulate.change(cableForm.getByRole('combobox', { name: /Cable color/ }), { target: { value: '2' } }));
        await act(async () => Simulate.submit(cableForm.getByRole('button', { name: 'Save appearance' }).closest('form')));
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({
            style: { stroke: 'var(--palette-violet-cable-2)' }, data: { label: 'Notes · All messages' }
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
            style: { stroke: 'var(--palette-amber-cable-2)' }, data: { label: 'Notes · All messages', outgoingStyle: 'straight' }
        });
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('activity never changes placement and local graph profiles restore layout and selection', async () => {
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
        expect(endpointCheckbox(view.container, 'UM-ONE').checked).toBe(false);
        expect(globalThis.__midiFlow.nodes).toHaveLength(1);
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(globalThis.__midiFlow.nodes).toHaveLength(2);
        expect(globalThis.__midiFlow.edges).toHaveLength(0);
        await act(async () => api.emit({ midi: { ports: [] } }));
        await act(async () => getByRole(view.container, 'button', { name: 'Auto-arrange' }).click());
        const arrangedPosition = globalThis.__midiFlow.nodes.find(node => node.id === 'midi-device:usb').position;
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
        expect(view.container.querySelector('[data-flow-node="midi-router"]').textContent).toContain('unavailable');
        expect(view.container.querySelector('.midi-status').textContent).toContain('no legacy MIDI fallback');
    } finally { await view.unmount(); }
});

test('synchronization has its own view, where every arrow reads from sender to receiver', async () => {
    const app = 'midi:port:1:timox-bridge', out = 'midi:port:2:usb';
    const state = document_({ virtualPorts: [], routes: [
        { id: 'all', source: app, destination: out },
        { id: 'notes', source: app, destination: out, messages: ['noteOn', 'noteOff'] },
        { id: 'generated', source: 'midi:clock:engine', destination: out, messages: ['clock'] },
        { id: 'silent', source: 'midi:port:1:usb', destination: app }
    ] }, { engineClock: { mode: 'midi-clock', source: app, bpm: 135, running: true } });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    state.ports[2].clock = { running: true, bpm: 135, ticks: 48 };
    const api = fakeApi(state);
    const view = await mount(api);
    const ids = () => globalThis.__midiFlow.edges.map(edge => edge.id).sort();
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(view.container.querySelector('[data-flow-node="midi-router"]').textContent).toContain('135.0 BPM');
        expect(view.container.querySelector('[data-flow-node="midi-clock-block"]')).toBeNull();
        expect(ids()).toEqual(['route:all', 'route:notes', 'route:silent']);

        await openClockView(view);
        // An unfiltered route whose source sends no F8 is not a clock path.
        expect(ids()).toEqual(['clock-reference', 'route:all', 'route:generated']);
        const { nodes, edges } = globalThis.__midiFlow;
        const x = id => nodes.find(node => node.id === id).position.x;
        for (const edge of edges) expect(x(edge.source)).toBeLessThan(x(edge.target));
        const receiver = view.container.querySelector(`[data-flow-node="clock-receive:${out}"]`);
        expect(receiver.textContent).toContain('2 clocks at once');
        expect(view.container.querySelector(`[data-flow-node="clock-send:${app}"]`).textContent).toContain('135.0 BPM');
    } finally { await view.unmount(); }
    expect(api.setMidiClock).not.toHaveBeenCalled();
    expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
});

test('a displayed output without any clock accepts its first cable from the generator', async () => {
    const state = document_({ virtualPorts: [], routes: [
        { id: 'notes', source: 'midi:port:1:timox-bridge', destination: 'midi:port:2:usb', messages: ['noteOn'] }] },
    { referenceClock: { source: 'asio' }, engineClock: { mode: 'manual', bpm: 120, running: false } });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    const receiver = () => view.container.querySelector('[data-flow-node="clock-receive:midi:port:2:usb"]');
    try {
        await openClockView(view);
        expect(receiver()).toBeNull();
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(receiver().textContent).toContain('No clock sent');
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:midi:clock:engine', targetHandle: 'in:midi:port:2:usb' }));
        await act(async () => menuItem('Route clock to device…').click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[1]).toMatchObject({
            source: 'midi:clock:engine', destination: 'midi:port:2:usb', messages: ['clock'] });
    } finally { await view.unmount(); }
});

test('a clock counted twice too fast or too slow is corrected without changing the source', async () => {
    const source = 'midi:port:1:timox-bridge';
    const state = document_({ virtualPorts: [], routes: [] }, {
        engineClock: { mode: 'midi-clock', source, bpm: 174, running: true, ratio: 1 } });
    const api = fakeApi(state);
    const view = await mount(api);
    const open = async () => {
        await act(async () => getByRole(view.container, 'button', { name: 'Clock source…' }).click());
        return within(document.querySelector('[role="dialog"]'));
    };
    try {
        await openClockView(view);
        let dialog = await open();
        expect(dialog.getByText('Traktor: where to set the clock it sends')).toBeTruthy();
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'Generated tempo' }), { target: { value: '0.5' } }));
        await act(async () => dialogButton('Save').click());
        // Alone, the ratio does not interrupt the running clock.
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ ratio: 0.5 });
        dialog = await open();
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'Generated tempo' }), { target: { value: '2' } }));
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'MIDI input' }), { target: { value: 'midi:port:1:usb' } }));
        await act(async () => dialogButton('Save').click());
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ source: 'midi:port:1:usb', ratio: 2 });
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
        await openClockView(view);
        expect(view.container.querySelector('.midi-reference-clock').textContent)
            .toBe('Reference clock: sound card 48000.48 Hz (+10.0 ppm vs Windows counter)');
        expect(api.setMidiClock).not.toHaveBeenCalled();
        const block = view.container.querySelector('[data-flow-node="midi-clock-block"]');
        expect(block.textContent).toContain('Internal clock');
        expect(block.textContent).not.toContain('Clock in');
        expect(block.textContent).not.toContain('120.0');
        expect(block.querySelector('button')).toBeNull();
        await choose(block, 'Clock outputs…');
        expect(document.querySelector('[role="dialog"] select').value).toBe('midi:clock:engine');
        await act(async () => dialogButton('Cancel').click());
        await choose(block, 'Start clock');
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ transport: 'start' });
        expect(view.container.querySelector('[data-flow-node="midi-clock-block"]').textContent).toContain('Running');
        await choose(view.container.querySelector('[data-flow-node="midi-clock-block"]'), 'Set tempo…');
        await act(async () => Simulate.change(document.querySelector('[role="dialog"] input'), { target: { value: '98.5' } }));
        await act(async () => Simulate.click(dialogButton('Save')));
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ bpm: 98.5 });
        expect(view.container.querySelector('[data-flow-node="midi-clock-block"]').textContent).toContain('98.5');

        for (const [mode, source] of [['link', 'link'], ['mixxx-link', 'mixxx-link:midi:port:1:usb'],
            ['midi-clock', 'midi:port:1:usb'], ['manual', '']]) {
            await choose(block, 'MIDI clock source…');
            const dialog = within(document.querySelector('[role="dialog"]'));
            await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'Clock source' }), { target: { value: mode } }));
            if (mode === 'mixxx-link' || mode === 'midi-clock') {
                await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'MIDI input' }), { target: { value: 'midi:port:1:usb' } }));
            }
            await act(async () => Simulate.click(dialogButton('Save')));
            expect(api.setMidiClock).toHaveBeenLastCalledWith({ source });
        }

        // An incoming clock can be reclocked on the card from the connection properties.
        await act(async () => getByRole(view.container, 'button', { name: 'Map' }).click());
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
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
        expect(view.container.querySelector('.patchbay-port.source').textContent).toContain('Monitor');
        expect(getByRole(view.container, 'table', { name: 'Received MIDI messages' }).textContent).toMatch(/clock/i);
        expect(view.container.textContent).toContain('2 packets missed between reads');
        await act(async () => getByText(view.container, 'Display & statistics').click());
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
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const device = getByRole(view.container, 'group', { name: 'MIDI device UM-ONE' });
        expect(device.querySelector('.patchbay-port.destination').textContent).toContain('Clock route');
        expect(device.querySelector('.patchbay-port.source').textContent).not.toContain('Clock route');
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
        await openClockView(view);
        const master = getByText(view.container, /Selected clock input:/);
        expect(master.textContent).toContain('UM-ONE In');
        expect(master.textContent).not.toContain('Other input');
        expect(master.textContent).toContain(mode === 'midi-clock' ? 'waiting for clock ticks' : 'MIDI Learn');
        expect(getByRole(view.container, 'region', { name: 'Incoming MIDI Clock' }).textContent).not.toContain('Engine clock');
        expect(getByRole(view.container, 'region', { name: 'Incoming MIDI Clock' }).textContent).toContain('Other input');
        const block = view.container.querySelector('[data-flow-node="midi-clock-block"]');
        await act(async () => Simulate.contextMenu(block, { clientX: 10, clientY: 10 }));
        for (const action of ['Start clock', 'Continue clock', 'Stop clock', 'Set tempo…']) {
            expect(menuItem(action)).toBeUndefined();
        }
        expect(menuItem('MIDI clock source…').disabled).toBe(false);
    } finally { await view.unmount(); }
});

test.each(['link', 'mixxx-link'])('%s shows clock status without adding a device', async mode => {
    const base = document_({ virtualPorts: [], routes: [] });
    const input = base.ports[0];
    const api = fakeApi({ ...base,
        ports: [...base.ports, { id: 'midi:clock:engine', kind: 'engineClock', source: true }],
        engineClock: { mode, source: mode === 'link' ? null : input.id, linkPeers: 2, bpm: 128 } });
    const view = await mount(api);
    try {
        await openClockView(view);
        expect(view.container.querySelector('.midi-clock-master').textContent).toContain('Link peers: 2');
        if (mode === 'mixxx-link') {
            const block = getByRole(view.container, 'group', { name: 'MIDI clock' });
            expect(block.textContent).toContain('Generator off');
            expect(block.textContent).not.toContain('Stopped');
        }
        const linked = mode === 'mixxx-link';
        expect(globalThis.__midiFlow.nodes.map(node => node.id)).toEqual(
            [...(linked ? ['clock-send:' + input.id] : []), 'midi-clock-block', 'clock-receive:midi:port:1:timox-bridge']);
        expect(globalThis.__midiFlow.edges).toHaveLength(linked ? 1 : 0);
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
        await openClockView(view);
        expect(view.container.querySelector('.midi-reference-clock').textContent).toBe('Reference clock: not running (start audio)');
        const block = view.container.querySelector('[data-flow-node="midi-clock-block"]');
        expect(block.textContent).toContain('Waiting for the reference clock');
        await act(async () => Simulate.contextMenu(block, { clientX: 10, clientY: 10 }));
        expect(menuItem('Start clock').disabled).toBe(true);
    } finally { await view.unmount(); }
});


test('a synchronized cable stays editable when an endpoint is hidden', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [], bridge: { enabled: true, ports: [] } }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await act(async () => globalThis.__midiFlow.onConnect({
            sourceHandle: 'out:midi:port:1:usb', targetHandle: 'in:midi:port:1:timox-bridge' }));
        await act(async () => menuItem('Allow all messages').click());
        expect(globalThis.__midiFlow.edges).toHaveLength(1);
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({ source: 'midi-device:usb', target: 'midi-router' });
        expect(api.replaceMidiConfiguration.mock.calls[0][0].bridge.ports).toHaveLength(2);
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        expect(globalThis.__midiFlow.edges).toHaveLength(0);
        await act(async () => getByRole(view.container, 'button', { name: 'MIDI routing table…' }).click());
        const item = within(getByRole(document.body, 'dialog')).getByRole('button', { name: /UM-ONE In → TimoxVasio/ });
        await act(async () => item.click());
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => menuItem('Connection properties…').click());
        expect(getByRole(document.body, 'dialog', { name: 'MIDI connection properties' })).toBeTruthy();
        expect(api.replaceMidiConfiguration).toHaveBeenCalledTimes(1);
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
        await openClockView(view);
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        expect(api.observeMidi).toHaveBeenLastCalledWith([source.id, 'midi:port:1:timox-bridge'].sort());
        const dialog = within(document.querySelector('[role="dialog"]'));
        const select = dialog.getByRole('combobox');
        expect(select.textContent).toContain('120.0 BPM');
        await act(async () => Simulate.change(select, { target: { value: source.id } }));
        for (const box of dialog.getAllByRole('checkbox', { name: /^(?!Include Start)/ })) await act(async () => box.click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => dialogButton('Route corrected clock').click());
        const saved = api.replaceMidiConfiguration.mock.calls[0][0];
        expect(saved.virtualPorts).toEqual([]);
        expect(saved.routes).toEqual([output, state.ports[2], second].map(target => expect.objectContaining({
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
        await openClockView(view);
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => Simulate.change(dialog.getByRole('combobox'), { target: { value: 'midi:clock:engine' } }));
        await act(async () => dialog.getByRole('checkbox', { name: /UM-ONE Out/ }).click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toMatchObject({
            source: 'midi:clock:engine', messages: ['clock'], reclock: false
        });
        expect(api.setMidiClock).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('an older MIDI module only offers allow lists', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }, { supportsRouteActions: undefined }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await act(async () => globalThis.__midiFlow.onConnect({
            sourceHandle: 'out:midi:port:1:usb', targetHandle: 'in:midi:port:1:timox-bridge' }));
        await act(async () => menuItem('Set message filter…').click());
        const editor = within(getByRole(document.body, 'dialog'));
        expect(editor.queryByRole('combobox', { name: 'Filter action' })).toBeNull();
        expect(editor.getByText(/Update the MIDI module/)).toBeTruthy();
    } finally { await view.unmount(); }
});

test('denying controllers on channel 4 starts with the filter already applied', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await act(async () => globalThis.__midiFlow.onConnect({
            sourceHandle: 'out:midi:port:1:usb', targetHandle: 'in:midi:port:1:timox-bridge' }));
        await act(async () => menuItem('Set message filter…').click());
        const editor = within(getByRole(document.body, 'dialog'));
        await act(async () => Simulate.change(editor.getByRole('combobox', { name: 'Filter action' }), { target: { value: 'deny' } }));
        await act(async () => dialogButton('Clock only').click());
        expect(editor.getByRole('checkbox', { name: /Reclock/ }).disabled).toBe(true);
        await act(async () => dialogButton('CC + RPN + NRPN').click());
        await act(async () => dialogButton('Clear channel selection').click());
        await act(async () => editor.getByRole('checkbox', { name: '4' }).click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => dialogButton('Save').click());
        expect(api.replaceMidiConfiguration).toHaveBeenCalledTimes(1);
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes).toEqual([expect.objectContaining({
            source: 'midi:port:1:usb', destination: 'midi:port:1:timox-bridge', action: 'deny',
            messages: ['ordinaryControlChange', 'rpn', 'nrpn'], channels: [4]
        })]);
        await act(async () => getByRole(view.container, 'button', { name: 'MIDI routing table…' }).click());
        const table = within(getByRole(document.body, 'table', { name: 'MIDI routing table' }));
        expect(table.getByText('Deny')).toBeTruthy();
        expect(table.getByText('Control change, RPN, NRPN')).toBeTruthy();
        expect(table.getByText('Direct')).toBeTruthy();
    } finally { await view.unmount(); }
});

test('Mixxx input shows the received clock separately from monitoring and Link', async () => {
    const doc = document_({ virtualPorts: [], routes: [] });
    const app = doc.ports.find(port => port.endpointId === 'timox-bridge');
    app.clock = { running: true, ticks: 64, bpm: 129.8 };
    doc.engineClock = { mode: 'mixxx-link', source: app.id, bpm: 120, linkPeers: 0 };
    const view = await mount(fakeApi(doc));
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        const hardware = view.container.querySelector('[data-flow-node="midi-device:usb"]');
        expect(hardware.textContent).not.toContain('Generator off');
        await choose(view.container.querySelector('[data-flow-node="midi-router"]'), 'Monitor incoming MIDI…');
        const block = getByRole(view.container, 'group', { name: 'TimoxVasio MIDI' });
                expect(block.querySelector('.midi-clock-badge').textContent).toBe('129.8 BPM');
        expect(block.querySelector('.source .midi-port-name').textContent).toBe('From apps');
        expect([...block.querySelectorAll('.source .midi-usage-tag')].map(tag => tag.textContent))
            .toEqual(['IN · Monitor', 'Mixxx beats']);
    } finally { await view.unmount(); }
});

test('the routing table creates a filtered route without placing the hardware or sending before Save', async () => {
    const api = fakeApi(document_({ routes: [], virtualPorts: [] }));
    const view = await mount(api);
    try {
        await act(async () => getByRole(view.container, 'button', { name: 'MIDI routing table…' }).click());
        const panel = within(getByRole(document.body, 'dialog', { name: 'MIDI routing table' }));
        expect(panel.getByRole('table').textContent).toContain('No routes yet');
        const select = async (name, value) => act(async () =>
            Simulate.change(panel.getByRole('combobox', { name }), { target: { value } }));
        await select('Source', 'midi:port:1:timox-bridge');
        await select('Destination', 'midi:port:2:usb');
        await act(async () => panel.getByRole('button', { name: 'Route options…' }).click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => menuItem('Set message filter…').click());
        await act(async () => dialogButton('Clock only').click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => dialogButton('Save').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes).toEqual([expect.objectContaining({
            source: 'midi:port:1:timox-bridge', destination: 'midi:port:2:usb', messages: ['clock']
        })]);
    } finally { await view.unmount(); }
});

test('clock activity names connected sessions without attributing individual ticks', async () => {
    const doc = document_({ routes: [], virtualPorts: [] });
    const port = doc.ports.find(item => item.endpointId === 'timox-bridge');
    port.clock = { running: true, bpm: 129.8, ticks: 52 };
    port.clients = [{ processName: 'TimoxMidiModule.exe' }, { processName: 'mixxx.exe', processId: 42 },
        { processName: 'mixxx.exe', processId: 42 }, { processName: 'C:\\Live\\Ableton Live.exe', processId: 51 }];
    const view = await mount(fakeApi(doc));
    try {
        await openClockView(view);
        const panel = getByRole(view.container, 'region', { name: 'Incoming MIDI Clock' });
        expect(panel.textContent).toContain('TimoxVasio · 129.8 BPM');
        expect(panel.textContent).toContain('mixxx.exe (PID 42), Ableton Live.exe (PID 51)');
        expect(panel.textContent).not.toContain('TimoxMidiModule');
        expect(panel.textContent).toContain('sender of each tick is unknown');
    } finally { await view.unmount(); }
});

test('clock paths distinguish Link, direct F8 and blocked routes even on hidden devices', async () => {
    const source = 'midi:clock:engine', destination = 'midi:port:2:usb';
    const state = document_({ virtualPorts: [], routes: [
        { id: 'out', source, destination, messages: ['clock'] },
        { id: 'off', source, destination: 'midi:port:1:timox-bridge', enabled: false },
        { id: 'blocked', source: 'midi:port:1:timox-bridge', destination, action: 'deny', messages: ['clock'] },
        { id: 'direct', source: 'midi:port:1:usb', destination: 'midi:port:1:timox-bridge', messages: ['systemRealtime'] }
    ] }, { engineClock: { mode: 'link', running: false, linkPeers: 0, bpm: 120 } });
    state.ports[0].clock = { running: true, bpm: 128 };
    state.routes[0].active = false;
    const view = await mount(fakeApi(state));
    try {
        await openClockView(view);
        const panel = getByRole(view.container, 'region', { name: 'MIDI clock paths' });
        expect(panel.firstChild.textContent).toContain('Ableton Link → Clock out');
        expect(panel.firstChild.textContent).toContain('Waiting for a Link peer');
        expect(panel.firstChild.textContent).toContain('UM-ONE Out (inactive)');
        expect(panel.firstChild.textContent).not.toContain('To apps');
        expect(panel.textContent.match(/UM-ONE Out/g)).toHaveLength(1);
        expect(panel.textContent).toContain('128.0 BPM→ TimoxVasio · To apps');
        await act(async () => getByRole(view.container, 'button', { name: 'Clock source…' }).click());
        expect(dialogButton('Save').disabled).toBe(false);
        expect(document.querySelector('[role="dialog"]').textContent).toContain('24 MIDI ticks per beat');
    } finally { await view.unmount(); }
});

test('two enabled F8 paths to one output warn without rewriting the routing table', async () => {
    const destination = 'midi:port:2:usb';
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'a', source: 'midi:clock:engine', destination, messages: ['clock'] },
        { id: 'b', source: 'midi:port:1:timox-bridge', destination, action: 'deny', messages: ['noteOn'] }
    ] }));
    const view = await mount(api);
    try {
        expect(getByRole(view.container, 'alert').textContent).toContain('Multiple F8 routes to UM-ONE');
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('Link can route Clock out without starting transport or selecting a MIDI input', async () => {
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'none' },
        engineClock: { mode: 'link', linkPeers: 1, running: true, bpm: 125 }
    });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        const dialog = within(document.querySelector('[role="dialog"]'));
        const option = dialog.getByRole('option', { name: 'Clock out · Ableton Link' });
        await act(async () => Simulate.change(dialog.getByRole('combobox'), { target: { value: option.value } }));
        await act(async () => dialog.getByRole('checkbox', { name: /UM-ONE Out/ }).click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toMatchObject({
            source: 'midi:clock:engine', destination: 'midi:port:2:usb', messages: ['clock'], reclock: false
        });
        expect(api.setMidiClock).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('Link routes Start and Stop, and its context menu starts and stops only the devices', async () => {
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'none' },
        engineClock: { mode: 'link', linkPeers: 1, running: true, bpm: 125, startPending: true }
    });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    const command = async name => {
        const block = view.container.querySelector('[data-node-id="midi-clock-block"]');
        await act(async () => Simulate.contextMenu(block, { clientX: 10, clientY: 10 }));
        await act(async () => menuItem(name).click());
    };
    try {
        await openClockView(view);
        expect(view.container.querySelector('.midi-engine-clock-state').textContent).toBe('Start on the next bar');
        await command('Start devices on the next bar');
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ transport: 'start' });
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => Simulate.change(dialog.getByRole('combobox'), { target: { value: 'midi:clock:engine' } }));
        expect(dialog.getByRole('checkbox', { name: /Send Start on the bar/ }).checked).toBe(true);
        await act(async () => dialog.getByRole('checkbox', { name: /UM-ONE Out/ }).click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0].messages).toEqual(['clock', 'start', 'stop']);
    } finally { await view.unmount(); }
});

test('the Link clock runs beside the generator and has its own outputs and transport', async () => {
    const link = { enabled: true, running: true, startPending: false, bpm: 128, peers: 1, ticks: 9, transport: 'start' };
    const state = document_({ virtualPorts: [], routes: [
        { id: 'link', source: 'midi:clock:link', destination: 'midi:port:2:usb', messages: ['clock', 'start', 'stop'] }] },
    { referenceClock: { source: 'none' }, engineClock: { mode: 'manual', bpm: 120, running: false }, linkClock: link });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true },
        { id: 'midi:clock:link', kind: 'linkClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    const block = () => view.container.querySelector('[data-node-id="midi-link-block"]');
    try {
        expect(block()).toBeNull();
        expect(globalThis.__midiFlow.edges).toHaveLength(0);
        await openClockView(view);
        expect(block().textContent).toContain('128.0 BPM');
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({ id: 'route:link', source: 'midi-link-block',
            target: 'clock-receive:midi:port:2:usb', className: 'midi-route-active' });
        expect(view.container.querySelector('.midi-clock-strip summary').textContent).toBe('Link clock · 128.0 BPM → UM-ONE · Group 2 · UM-ONE Out');
        await act(async () => Simulate.contextMenu(block(), { clientX: 10, clientY: 10 }));
        await act(async () => menuItem('Restart devices on the next bar').click());
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ clock: 'link', transport: 'start' });

        // Its output is taken. Another one opens the menu, then the dialog.
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:midi:clock:link', targetHandle: 'in:midi:port:2:usb' }));
        expect(document.querySelector('[role="menu"]')).toBeNull();
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:midi:clock:link', targetHandle: 'in:midi:port:1:timox-bridge' }));
        await act(async () => menuItem('Route clock to device…').click());
        await act(async () => dialogButton('Route Link clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[1]).toMatchObject({
            source: 'midi:clock:link', destination: 'midi:port:1:timox-bridge', messages: ['clock', 'start', 'stop'] });
    } finally { await view.unmount(); }
});

test.each([false, true])('Mixxx is an ASIO clock with optional Link publishing (%s)', async publish => {
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'asio', nominalSampleRate: 48000 },
        engineClock: { mode: 'manual', bpm: 120, running: false }
    });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        await act(async () => getByRole(view.container, 'button', { name: 'Clock source…' }).click());
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => Simulate.change(dialog.getByRole('combobox'), { target: { value: 'mixxx' } }));
        const link = dialog.getByRole('checkbox', { name: /Ableton Link/ });
        expect(link.checked).toBe(false);
        expect(dialogButton('Save').disabled).toBe(true);
        if (publish) await act(async () => link.click());
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: 'MIDI input' }),
            { target: { value: 'midi:port:1:timox-bridge' } }));
        await act(async () => dialogButton('Save').click());
        expect(api.setMidiClock).toHaveBeenCalledWith({ source: (publish ? 'mixxx-sync:' : 'mixxx:') + 'midi:port:1:timox-bridge' });
    } finally { await view.unmount(); }
});

test('Mixxx runs without Link peers and sends ticks through Clock out', async () => {
    const state = document_({ virtualPorts: [], routes: [
        { id: 'to-drum-machine', source: 'midi:clock:engine', destination: 'midi:port:2:usb', messages: ['clock'] }
    ] }, { engineClock: { mode: 'mixxx-sync', source: 'midi:port:1:timox-bridge', running: true, bpm: 129.8, linkPeers: 0 } });
    const view = await mount(fakeApi(state));
    try {
        await openClockView(view);
        const panel = getByRole(view.container, 'region', { name: 'MIDI clock paths' });
        expect(panel.textContent).toContain('Mixxx · TimoxVasio → Clock out');
        expect(panel.textContent).toContain('129.8 BPM');
        expect(panel.textContent).toContain('UM-ONE Out');
        expect(panel.textContent).not.toContain('Waiting for a Link peer');
    } finally { await view.unmount(); }
});

test('signal paths show processing for hidden endpoints and edit the original rule', async () => {
    const route = { id: 'notes', source: 'midi:port:1:usb', destination: 'midi:port:1:timox-bridge',
        messages: ['notes'], channels: [4], transpose: 2, outputChannel: 7 };
    const api = fakeApi(document_({ virtualPorts: [], routes: [route] }));
    const view = await mount(api);
    try {
        const panel = within(view.container);
        await act(async () => panel.getByRole('button', { name: 'Signal paths' }).click());
        const path = panel.getByRole('group', { name: 'notes' });
        expect(path.textContent).toContain('Group 1 · UM-ONE In');
        expect(path.textContent).toContain('Allow · Ch 4');
        expect(path.textContent).toContain('Output ch 7 · +2 semitones');
        expect(path.textContent).toContain('F8 blocked');
        expect(path.textContent).toContain('TimoxVasio · To apps');
        await act(async () => within(path).getByRole('button').click());
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => menuItem('Connection properties…').click());
        expect(getByRole(document.body, 'dialog', { name: 'MIDI connection properties' })).toBeTruthy();
        await act(async () => dialogButton('Close').click());
        await act(async () => panel.getByRole('button', { name: 'Map' }).click());
        expect(globalThis.__midiFlow.nodes.map(node => node.id)).toEqual(['midi-router']);
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('drag From apps to Clock in and Clock out to hardware without forwarding notes', async () => {
    const source = 'midi:port:1:timox-bridge';
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'asio' }, engineClock: { mode: 'midi-clock', source, bpm: 120, running: true }
    });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    const api = fakeApi(state);
    api.replaceMidiConfiguration.mockImplementation(async configuration => {
        state.configuration = configuration;
        return { ...state };
    });
    const view = await mount(api);
    try {
        await openClockView(view);
        const flow = globalThis.__midiFlow;
        expect(flow.edges[0]).toMatchObject({ source: 'clock-send:' + source, target: 'midi-clock-block' });
        expect(flow.isValidConnection({ sourceHandle: 'out:midi:clock:engine', targetHandle: 'clock-reference' })).toBe(false);
        await act(async () => flow.onConnect({ sourceHandle: 'out:' + source, targetHandle: 'clock-reference' }));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => menuItem('Use as clock source…').click());
        await act(async () => dialogButton('Save').click());
        expect(api.setMidiClock).toHaveBeenCalledWith({ source });
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:midi:clock:engine', targetHandle: 'in:midi:port:2:usb' }));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await act(async () => menuItem('Route clock to device…').click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toMatchObject({
            source: 'midi:clock:engine', destination: 'midi:port:2:usb', messages: ['clock', 'start', 'continue', 'stop', 'songPosition']
        });
        expect(globalThis.__midiFlow.edges.some(edge => edge.source === 'midi-clock-block' && edge.target === 'clock-receive:midi:port:2:usb')).toBe(true);
    } finally { await view.unmount(); }
});

test('one cable keeps its filters and transport when clock correction changes', async () => {
    const route = { id: 'to-device', source: 'midi:port:1:timox-bridge', destination: 'midi:port:2:usb',
        messages: ['clock', 'start', 'continue', 'stop', 'noteOn', 'noteOff'], channels: [2], transpose: 3 };
    const state = document_({ virtualPorts: [], routes: [route] }, { engineClock: { mode: 'manual', bpm: 120, running: false } });
    state.ports[2].clock = { running: true, bpm: 159.8 };
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        const details = view.container.querySelector('.midi-clock-strip details');
        expect(details.open).toBe(false);
        expect(details.querySelector('summary').textContent).toMatch(/^From apps · 159.8 BPM → UM-ONE/);
        for (const reclock of [true, false]) {
            const edge = view.container.querySelector('[data-flow-edge="route:to-device"]');
            await choose(edge, reclock ? 'Turn on clock correction' : 'Turn off clock correction');
            expect(api.replaceMidiConfiguration.mock.calls.at(-1)[0].routes).toEqual([{ ...route, reclock }]);
        }
    } finally { await view.unmount(); }
});

test('a direct clock cannot double an engine clock already sent to the same hardware', async () => {
    const destination = 'midi:port:2:usb';
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'existing', source: 'midi:clock:engine', destination, messages: ['clock'] }
    ] }));
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await act(async () => globalThis.__midiFlow.onConnect({
            sourceHandle: 'out:midi:port:1:timox-bridge', targetHandle: 'in:' + destination }));
        await act(async () => menuItem('Allow all messages').click());
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        expect(getByRole(view.container, 'alert').textContent).toContain('already has a clock');
    } finally { await view.unmount(); }
});

test('each TimoxVasio group has its own block and a Beat does not require F8', async () => {
    const state = document_({ virtualPorts: [], routes: [] }, { supportsMidiGroups: true });
    const main = state.ports.find(p => p.endpointId === 'timox-bridge');
    main.group = 1;
    state.ports.push({ ...main, id: 'midi:port:2:timox-bridge', group: 2, name: 'TimoxVasio Mixxx',
        clock: { running: false, lastLightBeatUnixMs: NOW - 50 } });
    const api = fakeApi(state);
    api.midiVirtualEnabled = jest.fn(async () => false);
    api.enableMidiVirtual = jest.fn(async () => {});
    api.restartMidiService = jest.fn();
    api.restartMidiModule = jest.fn(async () => { throw new Error("Error invoking remote method 'midi:restart-module': Error: MidiSrv STOP_PENDING"); });
    api.getMidiGroups = jest.fn(async () => ['Mixxx']);
    api.saveMidiGroups = jest.fn(async () => {});
    const view = await mount(api);
    try {
        const router = view.container.querySelector('[data-flow-node="midi-router"]');
        expect(router.textContent).not.toContain('Mixxx');
        const mixxx = view.container.querySelector('[data-flow-node="midi-group:midi:port:2:timox-bridge"]');
        expect(mixxx.textContent).toContain('MIDI for light · Beat');
        expect(mixxx.textContent).toContain('Mixxx · Group 2');
        await choose(router, 'MIDI ports and groups…');
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => Simulate.change(dialog.getByRole('textbox'), { target: { value: 'Renoise' } }));
        await act(async () => dialogButton('Add port').click());
        expect(api.saveMidiGroups).toHaveBeenCalledWith(['Mixxx', 'Renoise']);
        expect(api.restartMidiService).not.toHaveBeenCalled();
        await act(async () => dialogButton('Restart Windows MIDI Services…').click());
        expect(api.restartMidiService).toHaveBeenCalledTimes(1);
        expect(api.restartMidiModule).not.toHaveBeenCalled();
        await act(async () => dialog.getByRole('checkbox').click());
        expect(api.enableMidiVirtual).toHaveBeenCalledWith(true);
        await act(async () => dialogButton('Restart MIDI module').click());
        expect(dialog.getByRole('alert').textContent).toBe('MidiSrv STOP_PENDING');
        await act(async () => dialogButton('Remove Mixxx').click());
        await act(async () => dialogButton('Confirm removal').click());
        expect(api.saveMidiGroups).toHaveBeenLastCalledWith([null, 'Renoise']);
        expect(dialog.getByText(/TimoxVasio Renoise · Group 3/)).toBeTruthy();
        expect(dialog.getByRole('status').textContent).toContain('restart');
    } finally { await view.unmount(); }
});

test('a clock scan follows new shared ports and module restarts once, ignoring order and traffic', async () => {
    let state = document_({ virtualPorts: [], routes: [] });
    const api = fakeApi(state);
    let deliver;
    api.watchMidi = (kind, audio, callback) => { deliver = callback; };
    api.observeMidi = jest.fn(async () => state);
    const view = await mount(api);
    try {
        await openClockView(view);
        await act(async () => deliver({ ...state, streamInstance: 'a' }));
        await act(async () => getByRole(view.container, 'button', { name: 'Detect MIDI clocks…' }).click());
        expect(api.observeMidi).toHaveBeenCalledTimes(1);
        state = { ...state, ports: [...state.ports, { ...state.ports[0], id: 'midi:port:2:new', supportsMultiClient: true }] };
        await act(async () => deliver({ ...state, streamInstance: 'a' }));
        expect(api.observeMidi).toHaveBeenLastCalledWith(expect.arrayContaining(['midi:port:2:new']));
        await act(async () => deliver({ ...state, ports: [...state.ports].reverse(), streamInstance: 'a' }));
        expect(api.observeMidi).toHaveBeenCalledTimes(2);
        await act(async () => deliver({ ...state, streamInstance: 'b' }));
        await act(async () => deliver({ ...state, streamInstance: 'b' }));
        expect(api.observeMidi).toHaveBeenCalledTimes(3);
    } finally { await view.unmount(); }
});

test('a late monitor response cannot rewind a newer MIDI capture', async () => {
    const state = document_({ virtualPorts: [], routes: [] });
    const source = state.ports[0];
    const api = fakeApi(state);
    let resolve, deliver;
    api.observeMidi = jest.fn(() => new Promise(done => { resolve = done; }));
    api.watchMidi = (kind, audio, callback) => { deliver = callback; };
    const snapshot = sequence => ({ ...state, ports: [{ ...source, open: true,
        recentMessages: [{ sequence, unixMs: NOW, words: [0x10F80000] }] }, ...state.ports.slice(1)] });
    const view = await mount(api);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await choose(view.container.querySelector('[data-flow-node="midi-device:usb"]'), 'Monitor incoming MIDI…');
        await act(async () => deliver(snapshot(3)));
        await act(async () => resolve(snapshot(1)));
        expect(view.container.textContent).toContain('2 packets missed between reads');
        expect(api.observeMidi).toHaveBeenCalledTimes(1);
    } finally { await view.unmount(); }
});

test('idle time and incoming MIDI snapshots never schedule a read or a write', async () => {
    jest.useFakeTimers();
    const snapshot = document_({ virtualPorts: [], routes: [] });
    const api = fakeApi(snapshot);
    let deliver;
    const stop = jest.fn();
    api.observeMidi = jest.fn(async () => snapshot);
    api.watchMidi = jest.fn((kind, audio, callback) => { deliver = callback; return stop; });
    const view = await mount(api);
    try {
        await act(async () => { jest.advanceTimersByTime(60000); });
        for (let i = 0; i < 10; ++i) await act(async () => deliver({ ...snapshot }));
        await act(async () => { jest.advanceTimersByTime(60000); });
        expect(api.getMidi).toHaveBeenCalledTimes(1);
        expect(api.watchMidi).toHaveBeenCalledTimes(1);
        expect(api.observeMidi).not.toHaveBeenCalled();
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); jest.useRealTimers(); }
    expect(stop).toHaveBeenCalledTimes(1);
});

test('refusals are visible once on the destination of a duplex port', async () => {
    const doc = document_({ virtualPorts: [], routes: [] });
    doc.ports.find(p => p.id === 'midi:port:1:timox-bridge').refused = 9;
    const { container, unmount } = await mount(fakeApi(doc));
    try {
        expect(getByText(container, '9 refused').closest('.destination')).toBeTruthy();
    } finally { await unmount(); }
});

test('Traktor to Renoise connects two groups and independent monitors separate received notes from sent ticks', async () => {
    const source = 'midi:port:2:timox-bridge', destination = 'midi:port:3:timox-bridge';
    const state = document_({ virtualPorts: [], routes: [{ id: 'ticks', source, destination, enabled: true }] });
    const main = state.ports.find(port => port.endpointId === 'timox-bridge');
    main.group = 1;
    const target = { ...main, id: destination, group: 3, name: 'TimoxVasio Renoise', sent: 9, refused: 1 };
    state.ports.push({ ...main, id: source, group: 2, name: 'TimoxVasio Traktor' }, target);
    const api = fakeApi(state);
    const sentKey = 'sent:' + destination;
    api.observeMidi = jest.fn(async ids => ({ ...state, ports: state.ports.map(port => port !== target ? port : {
        ...target, recentMessages: ids.includes(destination) ? [{ sequence: 1, unixMs: NOW, words: [0x22903c40] }] : [],
        recentSentMessages: ids.includes(sentKey) ? [0x12fa0000, 0x12f80000, 0x12fb0000, 0x12fc0000]
            .map((word, i) => ({ sequence: i + 1, unixMs: NOW, words: [word] })) : []
    }) }));
    const view = await mount(api);
    try {
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({ source: 'midi-group:' + source, target: 'midi-group:' + destination });
        const block = view.container.querySelector('[data-flow-node="midi-group:' + destination + '"]');
        await choose(block, 'Monitor sent MIDI…');
        expect(api.observeMidi).toHaveBeenLastCalledWith([sentKey], { [sentKey]: 0 });
        await choose(block, 'Monitor incoming MIDI…');
        expect(api.observeMidi).toHaveBeenLastCalledWith([sentKey, destination], { [sentKey]: 4, [destination]: 0 });
        const sent = getByRole(view.container, 'table', { name: 'Sent MIDI messages' });
        expect(sent.textContent).toContain('Timing clock');
        expect(sent.textContent).not.toContain('Note on');
        const panel = within(sent.closest('section'));
        await act(async () => getByText(view.container, 'Collapse monitor').click());
        await act(async () => within(block).getByRole('button', { name: 'Show sent trace for TimoxVasio Renoise' }).click());
        expect(document.activeElement).toBe(panel.getByRole('table').closest('section'));
        expect(document.activeElement.dataset.selectedMonitor).toBe('true');
        await act(async () => Simulate.change(panel.getByRole('searchbox'), { target: { value: 'message!=clock' } }));
        const filtered = panel.getByRole('table');
        expect(filtered.textContent).not.toContain('Timing clock');
        for (const type of ['Start', 'Continue', 'Stop']) expect(filtered.textContent).toContain(type);
        const writeText = jest.fn(async () => {});
        const previous = navigator.clipboard;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        try {
            await act(async () => panel.getByText('Copy displayed rows').click());
            const copied = writeText.mock.calls[0][0];
            expect(copied).toContain('Sent\tTimoxVasio Renoise');
            expect(copied).toContain('12FA0000');
            expect(copied).not.toContain('Timing clock');
        } finally { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous }); }
        expect(api.observeMidi).toHaveBeenCalledTimes(2);
        expect(getByRole(view.container, 'table', { name: 'Received MIDI messages' }).textContent).toContain('Note on');
        expect(view.container.textContent).toContain('9 accepted · 1 refused');
        await act(async () => getByRole(view.container, 'button', { name: 'Remove sent monitor for TimoxVasio Renoise' }).click());
        expect(api.observeMidi).toHaveBeenLastCalledWith([destination], { [destination]: 1 });
    } finally { await view.unmount(); }
});

test('two incoming tempos remain independent when only Renoise feeds the TD-3', async () => {
    const source = 'midi:port:3:timox-bridge', destination = 'midi:port:2:usb';
    const state = document_({ virtualPorts: [], routes: [{ id: 'td', source, destination, enabled: true, reclock: true }] });
    const main = state.ports.find(port => port.endpointId === 'timox-bridge');
    main.group = 1;
    for (const port of state.ports.filter(item => item.endpointId === 'usb')) port.endpointName = 'TD-3-MO';
    state.ports.push({ ...main, id: 'midi:port:2:timox-bridge', group: 2, name: 'TimoxVasio Traktor',
        clock: { running: true, bpm: 158 } }, { ...main, id: source, group: 3, name: 'TimoxVasio Renoise',
        clock: { running: true, bpm: 129.8 } });
    const view = await mount(fakeApi(state));
    try {
        await act(async () => endpointCheckbox(view.container, 'TD-3-MO').click());
        const traktor = view.container.querySelector('[data-flow-node="midi-group:midi:port:2:timox-bridge"]');
        const renoise = view.container.querySelector('[data-flow-node="midi-group:midi:port:3:timox-bridge"]');
        expect(traktor.textContent).toContain('158.0 BPM');
        expect(renoise.textContent).toContain('129.8 BPM');
        expect(traktor.textContent).not.toContain('Route source');
        expect(renoise.textContent).toContain('Route source');
        expect(globalThis.__midiFlow.edges).toHaveLength(1);
        expect(globalThis.__midiFlow.edges[0]).toMatchObject({ source: 'midi-group:' + source, target: 'midi-device:usb' });
    } finally { await view.unmount(); }
});

test.each([true, false])('Mixxx transport is optional per new destination (%s)', async transport => {
    const state = document_({ virtualPorts: [], routes: [] }, {
        referenceClock: { source: 'asio' },
        engineClock: { mode: 'mixxx', source: 'midi:port:1:timox-bridge', running: true, bpm: 125 }
    });
    state.ports.push({ id: 'midi:clock:engine', kind: 'engineClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        const node = view.container.querySelector('[data-flow-node="midi-clock-block"]');
        await choose(node, 'Restart patterns on next Mixxx beat');
        expect(api.setMidiClock).toHaveBeenCalledWith({ transport: 'start' });
        await choose(node, 'Clock outputs…');
        const dialog = within(document.querySelector('[role="dialog"]'));
        const box = dialog.getByRole('checkbox', { name: /Send Start on beat lock/ });
        expect(box.checked).toBe(true);
        if (!transport) await act(async () => box.click());
        await act(async () => dialog.getByRole('checkbox', { name: /UM-ONE Out/ }).click());
        await act(async () => dialogButton('Route engine clock').click());
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[0]).toMatchObject({
            source: 'midi:clock:engine', destination: 'midi:port:2:usb',
            messages: transport ? ['clock', 'start', 'stop'] : ['clock']
        });
    } finally { await view.unmount(); }
});

test('pattern restart splits only the displayed cable and edits its one underlying route', async () => {
    const route = { id: 'pattern', source: 'midi:port:1:usb', destination: 'midi:port:2:usb', messages: ['clock'] };
    const api = fakeApi(document_({ virtualPorts: [], routes: [route] }));
    const view = await mount(api);
    try {
        await openClockView(view);
        await choose(view.container.querySelector('[data-flow-edge="route:pattern"]'), 'Add pattern restart…');
        const dialog = within(getByRole(document.body, 'dialog', { name: 'MIDI connection properties' }));
        const save = dialog.getByRole('button', { name: 'Save' });
        expect(save.disabled).toBe(true);
        await act(async () => dialog.getByRole('button', { name: 'Clock + Start + Stop' }).click());
        const ticks = dialog.getByRole('spinbutton', { name: 'Every N ticks' });
        expect(ticks.value).toBe('96');
        await act(async () => Simulate.change(ticks, { target: { value: '8' } }));
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: /Count from/ }), { target: { value: 'first' } }));
        await act(async () => Simulate.change(dialog.getByRole('combobox', { name: /Send at each/ }), { target: { value: 'start' } }));
        await act(async () => save.click());
        expect(api.replaceMidiConfiguration).toHaveBeenCalledWith(expect.objectContaining({ routes: [
            expect.objectContaining({ restartTicks: 8, startOnFirstTick: true, startOnly: true })
        ] }));
        expect(globalThis.__midiFlow.edges).toHaveLength(2);
        await choose(view.container.querySelector('[data-flow-node="restart:pattern"]'), 'Edit pattern restart…');
        await act(async () => dialogButton('Save').click());
        expect(api.replaceMidiConfiguration).toHaveBeenLastCalledWith(expect.objectContaining({ routes: [
            expect.objectContaining({ restartTicks: 8, startOnFirstTick: true, startOnly: true })
        ] }));
        await choose(view.container.querySelector('[data-flow-edge="restart:pattern"]'), 'Connection properties…');
        await act(async () => getByRole(document.body, 'checkbox', { name: /Pattern restart on/ }).click());
        await act(async () => dialogButton('Save').click());
        expect(globalThis.__midiFlow.edges).toHaveLength(1);
    } finally { await view.unmount(); }
});

test('stop remains available on the live map and excludes simultaneous restarts', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [] }));
    let finish;
    api.stopMidiModule = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    api.restartMidiModule = jest.fn();
    api.restartMidiService = jest.fn();
    const view = await mount(api);
    try {
        const panel = within(view.container);
        await act(async () => panel.getByText('Stop MIDI module…').click());
        expect(panel.getByText('Restart MIDI module').disabled).toBe(true);
        expect(panel.getByText('Restart Windows MIDI Services…').disabled).toBe(true);
        await act(async () => finish(true));
        expect(panel.getByText('Restart MIDI module').disabled).toBe(false);
        expect(api.restartMidiModule).not.toHaveBeenCalled();
        expect(api.restartMidiService).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('a monitor keeps capturing across navigation, retains its filters and resizes to the left', async () => {
    const state = document_({ virtualPorts: [], routes: [] });
    const [source] = state.ports;
    const api = fakeApi(state);
    let deliver;
    const stop = jest.fn();
    api.watchMidi = jest.fn((_kind, _input, receive) => { deliver = receive; return stop; });
    const snapshot = (sequence, word) => ({ ...state, ports: [
        { ...source, open: true, recentMessages: [{ sequence, unixMs: NOW, words: [word] }] }, state.ports[1]
    ] });
    api.observeMidi = jest.fn(async () => snapshot(1, 0x10FA0000));
    const view = await mount(api);
    const ui = within(view.container);
    try {
        await act(async () => endpointCheckbox(view.container, 'UM-ONE').click());
        await choose(view.container.querySelector('[data-flow-node="midi-device:usb"]'), 'Monitor incoming MIDI…');
        await act(async () => ui.getByText('Show raw UMP').click());
        const divider = ui.getByRole('separator', { name: 'MIDI monitor width' });
        divider.parentElement.getBoundingClientRect = () => ({ width: 1000, right: 1100 });
        divider.hasPointerCapture = () => true;
        await act(async () => Simulate.pointerMove(divider, { clientX: 400 }));
        expect(view.container.querySelector('.midi-monitor-panel').style.flexBasis).toBe('70%');
        await act(async () => Simulate.keyDown(divider, { key: 'End' }));
        expect(view.container.querySelector('.midi-monitor-panel').style.flexBasis).toBe('85%');
        await view.display(false);
        expect(stop).not.toHaveBeenCalled();
        await act(async () => deliver(snapshot(2, 0x10FC0000)));
        await view.display(true);
        expect(api.observeMidi).toHaveBeenCalledTimes(1);
        const table = ui.getByRole('table', { name: 'Received MIDI messages' });
        expect(table.textContent).toContain('10FA0000');
        expect(table.textContent).toContain('10FC0000');
        await act(async () => ui.getByRole('button', { name: 'Show incoming trace for UM-ONE In' }).click());
        expect(document.activeElement).toBe(table.closest('section'));
        await act(async () => ui.getByText('Remove').click());
        await view.display(false);
        expect(stop).toHaveBeenCalledTimes(1);
    } finally { await view.unmount(); }
});

test('conversation taps copy IN and SEND across navigation without filtering the recorder or editing routes', async () => {
    const state = document_({ virtualPorts: [], routes: [] });
    const api = fakeApi(state);
    let deliver;
    api.watchMidi = jest.fn((_kind, _input, receive) => { deliver = receive; return jest.fn(); });
    api.observeMidi = jest.fn(async () => state);
    api.recordMidi = jest.fn(async action => ({ id: 'test', name: 'test.csv', bytes: 42, running: action !== 'finish' }));
    const view = await mount(api);
    const ui = within(view.container);
    try {
        const block = view.container.querySelector('[data-flow-node="midi-router"]');
        await choose(block, 'Monitor incoming MIDI…');
        await choose(block, 'Monitor sent MIDI…');
        expect(view.container.querySelectorAll('.trace-device')).toHaveLength(1);
        expect(globalThis.__midiFlow.edges.filter(e => e.target === 'midi-conversation')).toHaveLength(2);
        await act(async () => ui.getByText('Conversation').click());
        const panel = within(view.container.querySelector('aside'));
        await act(async () => Simulate.change(panel.getByRole('searchbox'), { target: { value: 'message=cc' } }));
        await act(async () => panel.getByText('Record CSV…').click());
        await view.display(false);
        const snapshot = { ...state, ports: [{ ...state.ports[2],
            recentSentMessages: [{ sequence: 1, unixMs: NOW, words: [0x10f80000] }],
            recentMessages: [{ sequence: 1, unixMs: NOW + 1, words: [0x20b04a60] }]
        }] };
        await act(async () => { deliver(snapshot); deliver(snapshot); });
        expect(api.recordMidi.mock.calls).toHaveLength(2);
        expect(api.recordMidi.mock.calls[1]).toEqual(['append', 'test', [
            expect.stringContaining('"Sent"'), expect.stringContaining('"Incoming"')
        ]]);
        await view.display(true);
        const table = panel.getByRole('table', { name: 'MIDI conversation' });
        expect(table.textContent).toContain('Control change');
        expect(table.textContent).not.toContain('Timing clock');
        await act(async () => panel.getByText('Stop').click());
        await act(async () => panel.getByRole('checkbox', { name: /SEND/ }).click());
        expect(globalThis.__midiFlow.edges.filter(e => e.target === 'midi-conversation')).toHaveLength(1);
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('Link Lead has one input and separate hardware and Mixxx outputs', async () => {
    const source = 'midi:port:1:usb';
    const state = document_({ virtualPorts: [], routes: [
        { id: 'phase', source: 'midi:clock:link-mixxx', destination: 'midi:port:1:timox-bridge', messages: ['ordinaryControlChange'] },
        { id: 'synth', source: 'midi:clock:link', destination: 'midi:port:2:usb', messages: ['clock', 'start', 'stop'] }
    ] }, { engineClock: { mode: 'link-lead', source, locked: true }, linkClock: { enabled: true, running: true, bpm: 128, peers: 1 } });
    for (const id of ['midi:clock:link', 'midi:clock:link-mixxx'])
        state.ports.push({ id, kind: 'linkClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        expect(globalThis.__midiFlow.edges.map(edge => edge.id)).toEqual(['route:synth', 'route:phase', 'link-lead-input']);
        expect(globalThis.__midiFlow.nodes.some(node => node.id === 'midi-clock-block')).toBe(false);
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:' + source, targetHandle: 'link-lead-input' }));
        await act(async () => menuItem('Use as Link Lead…').click());
        await act(async () => dialogButton('Save').click());
        expect(api.setMidiClock).toHaveBeenLastCalledWith({ source: 'link-lead:' + source });
    } finally { await view.unmount(); }
});

test('overview filters in place, shows live peers and remembers local checks without rewriting routing', async () => {
    const destination = 'midi:port:2:usb';
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'out', source: 'midi:clock:link', destination, messages: ['clock'] }
    ] }, { linkClock: { enabled: true, running: true, bpm: 128, peers: 1 } }));
    const view = await mount(api, memoryStorage(), 'Overview');
    try {
        const ui = within(getByRole(view.container, 'region', { name: 'Unified MIDI routing' }));
        const click = name => act(async () => ui.getByRole('button', { name }).click());
        const table = ui.getByRole('table');
        const dest = view.container.querySelector('.mo-card.destination');
        const position = dest.style.top;
        await click(/Issues/);
        expect(table.textContent).toContain('Filtered out');
        expect(table.textContent).not.toContain('Clock · F8');
        expect(dest.style.top).toBe(position);
        expect(ui.getByRole('button', { name: /Link · 1 peer/ })).toBeTruthy();
        await act(async () => api.emit({ midi: { linkClock: { enabled: true, running: true, peers: 3 },
            ports: [{ portId: destination, online: false }] } }));
        expect(ui.getByRole('button', { name: /Link · 3 peers/ })).toBeTruthy();
        expect(table.textContent).toContain('Offline');
        await click(/Expected signals/);
        const dialog = within(getByRole(document.body, 'dialog'));
        const group = within(dialog.getByRole('group', { name: /UM-ONE Out/ }));
        await act(async () => group.getByRole('checkbox', { name: 'Start' }).click());
        expect(JSON.parse(view.storage.values['timox.midi.expected.v1'])[destination]).toEqual(['clock', 'stop']);
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('focusing Link traces Clock out to hardware and excludes unrelated inputs', async () => {
    const destination = 'midi:port:2:usb';
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'clock', source: 'midi:clock:engine', destination, messages: ['clock'] },
        { id: 'keys', source: 'midi:port:1:usb', destination, messages: ['notes'] }
    ] }, { engineClock: { mode: 'link', running: true, bpm: 123, linkPeers: 1 } }));
    const view = await mount(api, memoryStorage(), 'Overview');
    try {
        const ui = within(getByRole(view.container, 'region', { name: 'Unified MIDI routing' }));
        const table = ui.getByRole('table');
        expect(table.textContent).toContain('Notes');
        await act(async () => ui.getByRole('button', { name: /local Ableton Link/ }).click());
        expect(table.textContent).toContain('Tempo + phase');
        expect(table.textContent).toContain('Clock · F8');
        expect(table.textContent).toContain('UM-ONE Out');
        expect(table.textContent).not.toContain('Notes');
        await act(async () => ui.getByRole('button', { name: /Receives.*UM-ONE Out/ }).click());
        expect(table.textContent).toContain('Tempo + phase');
    } finally { await view.unmount(); }
});

test('Link notes stay unverified and bridge focus isolates CC without changing MIDI configuration', async () => {
    const destination = 'midi:port:2:usb';
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'phase', source: 'midi:clock:link-mixxx', destination, messages: ['ordinaryControlChange'] },
        { id: 'clock', source: 'midi:clock:link', destination, messages: ['clock', 'start', 'stop'] }
    ] }, { linkClock: { enabled: true, running: true, bpm: 125, peers: 2 } }));
    const storage = memoryStorage();
    const view = await mount(api, storage, 'Overview');
    try {
        const ui = within(getByRole(view.container, 'region', { name: 'Unified MIDI routing' }));
        const click = name => act(async () => ui.getByRole('button', { name }).click());
        await click(/Link · 2 peers/);
        const panel = within(getByRole(view.container, 'region', { name: 'Ableton Link session' }));
        await act(async () => panel.getByText('History and manual notes').click());
        expect(panel.getByText(/remote peers/)).toBeTruthy();
        const box = panel.getByRole('textbox', { name: /Possible peers · unverified/ });
        await act(async () => Simulate.change(box, { target: { value: 'Studio laptop' } }));
        await act(async () => api.emit({ midi: { linkClock: { enabled: true, running: true, peers: 1 } } }));
        expect(box.value).toBe('Studio laptop');
        expect(panel.getByText('2 → 1')).toBeTruthy();
        await act(async () => panel.getByRole('button', { name: /View bridges/ }).click());
        const overview = within(getByRole(view.container, 'region', { name: 'Unified MIDI routing' }));
        expect(overview.getByRole('button', { name: /Link · 1 peer/ })).toBeTruthy();
        await act(async () => overview.getByRole('button', { name: /Link → CC Mixxx follow/ }).click());
        expect(overview.getByRole('table').textContent).toContain('CC 20–24');
        expect(overview.getByRole('table').textContent).not.toContain('Clock · F8');
        await act(async () => overview.getByRole('button', { name: /Expected signals/ }).click());
        const dialog = within(getByRole(document.body, 'dialog'));
        const group = within(dialog.getByRole('group', { name: /UM-ONE Out/ }));
        await act(async () => group.getByRole('checkbox', { name: /Uses Link directly/ }).click());
        expect(group.getByRole('checkbox', { name: 'Clock' }).checked).toBe(false);
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
    const restored = await mount(api, storage, 'Overview');
    try {
        const ui = within(restored.container);
        expect(ui.getByRole('table').textContent).toContain('Check Link + MIDI clock');
        await act(async () => ui.getByRole('button', { name: /Link · 2 peers/ }).click());
        await act(async () => ui.getByText('History and manual notes').click());
        expect(ui.getByRole('textbox', { name: /Possible peers/ }).value).toBe('Studio laptop');
    } finally { await restored.unmount(); }
});

test('Link session logs changes across MIDI views, keeps roles local and separates the MIDI paths', async () => {
    const api = fakeApi(document_({ virtualPorts: [], routes: [
        { id: 'phase', source: 'midi:clock:link-mixxx', destination: 'midi:port:2:usb' }
    ] }, { linkClock: { enabled: true, running: true, bpm: 125, peers: 2 } }));
    const view = await mount(api);
    try {
        const ui = within(view.container);
        const click = name => act(async () => ui.getByRole('button', { name }).click());
        for (const bpm of [130, 125, 130])
            await act(async () => api.emit({ midi: { linkClock: { enabled: true, running: true, bpm, peers: 2 } } }));
        await click('Link session');
        await act(async () => ui.getByText('History and manual notes').click());
        expect(ui.getByText(/possible competing sources/)).toBeTruthy();
        expect(ui.queryByRole('button', { name: /MIDI routing table/ })).toBeNull();
        await click(/Edit roles/);
        const dialog = within(getByRole(document.body, 'dialog'));
        await act(async () => dialog.getByRole('button', { name: 'Add participant' }).click());
        await act(async () => Simulate.change(dialog.getByLabelText('Name'), { target: { value: 'Studio A' } }));
        await act(async () => Simulate.change(dialog.getByLabelText('Intended role'), { target: { value: 'Tempo source' } }));
        await act(async () => dialog.getByRole('button', { name: 'Save roles' }).click());
        expect(ui.getByRole('table', { name: 'Link events' }).textContent).not.toContain('Studio A');
        await click('Signal paths');
        expect(ui.getByText('CC source · Ch 16')).toBeTruthy();
        expect(view.container.textContent).not.toContain('Generated F8');
        await click('Link session');
        await act(async () => ui.getByText('History and manual notes').click());
        expect(ui.getByText('Studio A')).toBeTruthy();
        await click('Clear history');
        expect(ui.queryByText(/possible competing sources/)).toBeNull();
        expect(api.setMidiClock).not.toHaveBeenCalled();
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
});

test('Mixxx Peer converts only its cable and preserves other synchronized destinations', async () => {
    const source = 'midi:clock:link-mixxx', destination = 'midi:port:1:timox-bridge';
    const binding = { id: 'renoise', portId: 'midi:port:2:usb' };
    const bridge = { enabled: true, ports: [{ id: 'mixxx', portId: destination }, binding] };
    const phase = { id: 'phase', source, destination: 'midi:bridge:mixxx', channels: [1], outputChannel: 3,
        action: 'deny', messages: ['noteOn'], transpose: 2 };
    const hardware = { id: 'hardware', source: 'midi:clock:link', destination: 'midi:bridge:renoise', messages: ['clock'] };
    const state = document_({ virtualPorts: [], routes: [phase, hardware], bridge },
        { linkClock: { enabled: true, running: true, bpm: 155 } });
    state.ports.push({ id: source, name: 'Link to Mixxx', kind: 'linkClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        await choose(view.container.querySelector('[data-flow-edge="route:phase"]'), 'Connection properties…');
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => dialog.getByRole('checkbox', { name: 'Mixxx Link Peer' }).click());
        expect(dialog.queryByText('Filter action')).toBeNull();
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await act(async () => dialogButton('Save').click());
        expect(api.replaceMidiConfiguration).toHaveBeenCalledTimes(1);
        expect(api.replaceMidiConfiguration.mock.calls[0][0]).toEqual({
            virtualPorts: [], bridge: { enabled: true, ports: [binding] }, routes: [
                { id: 'phase', source, destination, enabled: true, mixxxPeer: true, channels: [16], messages: ['ordinaryControlChange'] },
                hardware
            ]
        });
    } finally { await view.unmount(); }
});

test('new Mixxx Peer bypasses audio sync without leaving a virtual binding', async () => {
    const source = 'midi:clock:link-mixxx', destination = 'midi:port:1:timox-bridge';
    const bridge = { enabled: true, ports: [] };
    const state = document_({ virtualPorts: [], routes: [], bridge }, { linkClock: { enabled: true, running: true } });
    state.ports.push({ id: source, kind: 'linkClock', source: true, online: true });
    const api = fakeApi(state);
    const view = await mount(api);
    try {
        await openClockView(view);
        await act(async () => globalThis.__midiFlow.onConnect({ sourceHandle: 'out:' + source, targetHandle: 'in:' + destination }));
        await act(async () => menuItem('Mixxx Link Peer · bidirectional').click());
        expect(api.replaceMidiConfiguration).toHaveBeenCalledWith({ virtualPorts: [], bridge, routes: [
            { id: expect.any(String), source, destination, enabled: true, mixxxPeer: true, channels: [16], messages: ['ordinaryControlChange'] }
        ] });
    } finally { await view.unmount(); }
});

test('Mixxx Peer keeps the draft on engine rejection and prevents concurrent deletion', async () => {
    const destination = 'midi:port:1:timox-bridge';
    const state = document_({ virtualPorts: [], routes: [
        { id: 'phase', source: 'midi:clock:link-mixxx', destination, messages: ['ordinaryControlChange'] },
        { id: 'ticks', source: 'midi:clock:link', destination, messages: ['clock'] }
    ] }, { linkClock: { enabled: true, running: true, bpm: 155 } });
    const api = fakeApi(state);
    let reject;
    api.replaceMidiConfiguration.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const view = await mount(api);
    try {
        await openClockView(view);
        await choose(view.container.querySelector('[data-flow-edge="route:phase"]'), 'Connection properties…');
        const dialog = within(document.querySelector('[role="dialog"]'));
        await act(async () => dialog.getByRole('checkbox', { name: 'Mixxx Link Peer' }).click());
        await act(async () => dialogButton('Save').click());
        expect(dialogButton('Save').disabled).toBe(true);
        expect(dialogButton('Delete connection').disabled).toBe(true);
        expect(api.replaceMidiConfiguration.mock.calls[0][0].routes[1]).toEqual(state.configuration.routes[1]);
        const message = 'Mixxx Link Peer conflicts with route ticks';
        await act(async () => reject(new Error(message)));
        expect(dialog.getByRole('alert').textContent).toBe(message);
        expect(dialog.getByRole('checkbox', { name: 'Mixxx Link Peer' }).checked).toBe(true);
        expect(dialogButton('Save').disabled).toBe(false);
        expect(api.replaceMidiConfiguration).toHaveBeenCalledTimes(1);
    } finally { await view.unmount(); }
});
