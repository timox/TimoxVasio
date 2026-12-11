import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByLabelText, getByRole, getByText, getByTitle, queryByRole, queryByText, within } from '@testing-library/dom';
import RoutingPatchbay, { clientRoutingGraph } from './RoutingPatchbay';
import { blockPalette, cableVariant, cableVariants } from './routing-appearance';
import { installPatchbayTestLayout } from './patchbay-test-layout';

installPatchbayTestLayout();

afterEach(() => window.localStorage.removeItem('timoxvasio.patchbay.appearance.v1'));

const chooseContextAction = async (target, label) => {
    await act(async () => Simulate.contextMenu(target, { clientX: 100, clientY: 100 }));
    const action = within(getByRole(document.body, 'menu')).getByRole('menuitem', { name: label });
    expect(action).toBeDefined();
    await act(async () => Simulate.click(action));
};

const sourceGroups = [
    { id: 'app', label: 'AudioApp.exe', kind: 'virtual-output', endpoints: [
        { id: 'virtual:TimoxVasio:42:output:1', name: 'Out 1' }
    ] },
    { id: 'hardware-in', label: 'Interface input', kind: 'physical-input', endpoints: [
        { id: 'physical:device:input:1', name: 'Input 1' }
    ] }
];
const destinationGroups = [
    { id: 'hardware-out', label: 'Interface output', kind: 'physical-output', endpoints: [
        { id: 'physical:device:output:1', name: 'Output 1' }
    ] },
    { id: 'app-in', label: 'AudioApp.exe', kind: 'virtual-input', endpoints: [
        { id: 'virtual:TimoxVasio:42:input:1', name: 'In 1' }
    ] }
];

test('a manual API port name remains visible until a client publication replaces it', () => {
    const port = { ...sourceGroups[0].endpoints[0], channel: 1, name: 'My master', nameSource: 'manual' };
    const groups = [{ ...sourceGroups[0], clientPid: 42, endpoints: [port] }];
    const report = { processId: 42, sources: [], outputs: [{ name: 'Master', outputChannels: [1] }] };
    expect(clientRoutingGraph([report], groups, []).sources[0].endpoints[0].name).toBe('My master');
    const published = [{ ...groups[0], endpoints: [{ ...port, name: 'Master', nameSource: 'client' }] }];
    expect(clientRoutingGraph([report], published, []).sources[0].endpoints[0].name).toBe('Master · Out 1');
});

test('one physical ASIO block stacks hardware outputs above inputs and keeps its saved appearance', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const hardware = { physicalDriverId: 'device', physicalDriverName: 'SSL 12' };
    const input = { ...sourceGroups[1], ...hardware, id: 'device:input' };
    const output = { ...destinationGroups[0], ...hardware, id: 'device:output',
        endpoints: [{ ...destinationGroups[0].endpoints[0], name: 'SSL 12 · Output 1' }] };
    const routes = [
        { id: 'record', sourceEndpointId: input.endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id },
        { id: 'monitor', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: output.endpoints[0].id }
    ];
    const storageKey = 'timoxvasio.patchbay.appearance.v1';
    const previousAppearance = window.localStorage.getItem(storageKey);
    window.localStorage.setItem(storageKey, JSON.stringify({
        'physical:device:input': { palette: 'ocean', outgoing: 'circuit' }
    }));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={[sourceGroups[0], input]}
            destinationGroups={[output, destinationGroups[1]]} routes={routes} />));
        const block = within(getByRole(container, 'region', { name: 'SSL 12' }));
        const [hardwareOutputs, hardwareInputs] = block.getAllByRole('group');
        expect(hardwareOutputs.getAttribute('aria-label')).toBe('Hardware outputs');
        expect(hardwareInputs.getAttribute('aria-label')).toBe('Hardware inputs');
        expect(within(hardwareInputs).getByRole('button', { name: /Input 1, select as source/ })).toBeTruthy();
        const outputPort = within(hardwareOutputs).getByRole('button', { name: /SSL 12 · Output 1/ });
        expect(within(outputPort).getByText('Output 1')).toBeTruthy();
        expect(block.getByText('2 links')).toBeTruthy();
        expect(getByRole(container, 'region', { name: 'SSL 12' }).dataset.blockPalette).toBe('ocean');
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousAppearance === null) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, previousAppearance);
    }
});

test('Routing help explains ASIO and WASAPI while preserving the mounted graph and draft', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wasapi = { id: 'wasapi:speaker:input', bridgeId: 'speaker', label: 'Windows speaker', kind: 'wasapi-render',
        endpoints: [{ id: 'wasapi:speaker:output:1', name: 'Speaker 1' }] };
    const routes = [destinationGroups[0], wasapi].map((group, index) => ({ id: `route-${index}`,
        sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: group.endpoints[0].id }));
    const onToggleRoute = jest.fn(), onEditRoute = jest.fn();
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={[...destinationGroups, wasapi]} routes={routes}
            onToggleRoute={onToggleRoute} onEditRoute={onEditRoute} />));
        const graph = getByRole(container, 'region', { name: 'Graphical connections' });
        expect(within(graph).getAllByTitle('Physical ASIO audio interface')).not.toHaveLength(0);
        expect(getByTitle(graph, /existing Windows audio endpoint/)).toBeTruthy();
        expect(within(graph).getAllByTitle('Direct ASIO client: this application opened the TimoxVasio driver').length).toBeGreaterThan(0);
        const tabs = [...container.querySelectorAll('[role="tablist"][aria-label="Routing views"] [role="tab"]')];
        expect(tabs.map(tab => tab.textContent)).toEqual(['Graph', 'Help']);
        await act(async () => Simulate.change(getByLabelText(container, 'Search sources'), { target: { value: 'Out 1' } }));
        await act(async () => Simulate.click(tabs[1]));
        const graphPanel = document.getElementById(tabs[0].getAttribute('aria-controls'));
        const helpPanel = document.getElementById(tabs[1].getAttribute('aria-controls'));
        expect(graphPanel.hidden).toBe(true);
        expect(helpPanel.hidden).toBe(false);
        expect(helpPanel.textContent).toContain('physical ASIO interface remains selected independently');
        expect(helpPanel.textContent).toContain('A bridge to a Windows endpoint');
        expect(helpPanel.textContent).toContain('Cable colors remain customizable');
        await act(async () => Simulate.keyDown(tabs[1], { key: 'Home' }));
        expect(graphPanel.hidden).toBe(false);
        expect(helpPanel.hidden).toBe(true);
        expect(getByRole(container, 'region', { name: 'Graphical connections' })).toBe(graph);
        expect(getByLabelText(container, 'Search sources').value).toBe('Out 1');
        expect(queryByRole(document.body, 'dialog', { name: /^(Process configuration|Group connection appearance|Connection properties)$/ })).toBeNull();
        expect(onToggleRoute).not.toHaveBeenCalled();
        expect(onEditRoute).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('graph toolbar groups filters and view options', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const route = { id: 'configured', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[route]} />));
        const toolbar = container.querySelector('[aria-label="Routing graph controls"]');
        const sections = [...toolbar.querySelectorAll('details')];
        expect(sections.map(section => section.querySelector('summary').textContent)).toEqual(['Search & filters', 'Graph view']);
        const [filters, view] = sections;
        expect(filters.open).toBe(false);
        expect(filters.querySelector('select')).not.toBeNull();
        expect(view.textContent).toContain('Collapse all');
        await act(async () => filters.querySelector('summary').click());
        expect(filters.open).toBe(true);
        const [searchSource, searchDestination] = filters.querySelectorAll('input');
        const suggestions = input => [...input.list.options].map(option => option.value);
        expect(suggestions(searchSource)).toEqual(['AudioApp.exe', 'AudioApp.exe Out 1']);
        expect(suggestions(searchDestination)).toEqual(['Interface output', 'Interface output Output 1']);
        await act(async () => Simulate.change(searchSource, { target: { value: searchSource.list.options[1].value } }));
        await act(async () => Simulate.change(searchDestination, { target: { value: searchDestination.list.options[1].value } }));
        expect(container.querySelector(`[data-port-id="${route.sourceEndpointId}"]`)).not.toBeNull();
        expect(container.querySelector(`[data-port-id="${route.destinationEndpointId}"]`)).not.toBeNull();
        await act(async () => filters.querySelector('summary').click());
        expect(filters.open).toBe(false);
        expect(filters.querySelector('summary').textContent).toContain('Filters active');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('the fixed test source is a graph node and starts without client routing reports', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const testSource = { id: 'test-signal:source', label: 'Signal generator', kind: 'virtual-output', badgeType: 'testSignal', alwaysVisible: true,
        endpoints: [{ id: 'test-signal:source', name: 'Fixed sine · 1 kHz / −30 dBFS', direction: 'output', channel: 1 }] };
    const nativeInput = { id: 'native:windows:output', label: 'Windows audio input', kind: 'native-destination', alwaysVisible: true,
        endpoints: [{ id: 'native:windows:output:1', name: 'Windows In 1', direction: 'input', channel: 1 }] };
    const onStartTestSignal = jest.fn();
    const onStopTestSignal = jest.fn();
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        const render = active => act(async () => root.render(<RoutingPatchbay sourceGroups={[...sourceGroups, testSource]}
            destinationGroups={[...destinationGroups, nativeInput]} routes={[]} clientRoutings={[]}
            testSignal={{ active }} onStartTestSignal={onStartTestSignal} onStopTestSignal={onStopTestSignal} />));
        await render(false);
        expect(container.textContent).toContain('Fixed sine · 1 kHz / −30 dBFS');
        const generatorButton = getByRole(container, 'button', { name: 'Start test signal' });
        expect(generatorButton.textContent).toBe('Start test signal');
        generatorButton.focus();
        await act(async () => generatorButton.click());
        expect(onStartTestSignal).toHaveBeenCalledTimes(1);
        await render(true);
        expect(document.activeElement).toBe(generatorButton);
        expect(generatorButton.textContent).toBe('Stop test signal');
        await act(async () => generatorButton.click());
        expect(onStopTestSignal).toHaveBeenCalledTimes(1);
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('the test signal is traced on an active WASAPI cable while the generator runs', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const source = { id: 'test-signal:source', label: 'Signal generator', kind: 'virtual-output', badgeType: 'testSignal',
        endpoints: [{ id: 'test-signal:source', name: 'Sine' }] };
    const speaker = { id: 'wasapi:speaker', label: 'Speaker', kind: 'wasapi-render',
        endpoints: [{ id: 'wasapi:speaker:output:1', name: 'Speaker 1' }] };
    const route = { id: 'test-route', sourceEndpointId: source.endpoints[0].id,
        destinationEndpointId: speaker.endpoints[0].id, gainDb: 0, mute: false };
    const originalObserver = global.ResizeObserver;
    const measureNodes = [];
    global.ResizeObserver = class extends originalObserver {
        constructor(callback) { super(); this.callback = callback; }
        observe(target) {
            if (target.matches('[data-testid^="rf__node-"]')) measureNodes.push(() => this.callback([{ target }]));
        }
    };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const render = (active, draft = route, confirmed = route) => act(async () => root.render(<RoutingPatchbay
        sourceGroups={[source]} destinationGroups={[speaker]} routes={[draft]}
        confirmedRoutes={[confirmed]} activeRoutes={[confirmed]} testSignal={{ active }} />));
    // The animation and its SVG path are presentational and have no accessible role.
    const marker = () => container.querySelector('[data-testid="test-signal-motion"] animateMotion');
    try {
        await render(true);
        const nodes = [...container.querySelectorAll('[data-testid^="rf__node-"]')];
        expect(nodes).toHaveLength(2);
        for (const node of nodes) Object.defineProperties(node, { offsetWidth: { value: 160 }, offsetHeight: { value: 80 } });
        await act(async () => measureNodes.forEach(measure => measure()));
        const cable = container.querySelector('path[id="test-route"]');
        expect(cable.style.strokeDasharray).toBe('none');
        expect(marker()?.getAttribute('path')).toBe(cable.getAttribute('d'));
        expect(marker().getAttribute('rotate')).toBe('auto');
        expect(container.querySelector('[data-label-text="WASAPI · Test signal"]').textContent).toBe('WASAPI · Test signal');
        const muted = { ...route, mute: true };
        await render(true, muted, muted);
        expect(marker()).toBeNull();
        expect(container.textContent).toContain('No active test route visible');
        await render(true, { ...route, gainDb: -6 });
        expect(marker()).toBeNull();
        await render(false);
        expect(marker()).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
        global.ResizeObserver = originalObserver;
    }
});

test('block appearance saves a palette and styles only outgoing links', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const storageKey = 'timoxvasio.patchbay.appearance.v1';
    const [runtimeOutput] = sourceGroups[0].endpoints;
    const appSource = { ...sourceGroups[0], id: 'TimoxVasio:42:output', endpoints: [
        { ...runtimeOutput, id: 'virtual:TimoxVasio:42@7:output:1' }
    ] };
    const appInput = { ...destinationGroups[1], id: 'TimoxVasio:42:input' };
    const wasapi = { id: 'wasapi:render', bridgeId: 'render', label: 'Windows output', kind: 'wasapi-render',
        endpoints: [{ id: 'wasapi:render:output:1', name: 'Speaker 1' }] };
    const inbound = { id: 'inbound', sourceEndpointId: sourceGroups[1].endpoints[0].id,
        destinationEndpointId: appInput.endpoints[0].id, gainDb: 0, mute: false };
    const outbound = { id: 'outbound', sourceEndpointId: appSource.endpoints[0].id,
        destinationEndpointId: wasapi.endpoints[0].id, gainDb: 0, mute: false };
    const routes = [inbound, outbound];
    const routeKey = JSON.stringify([outbound.sourceEndpointId, outbound.destinationEndpointId]);
    let routeVisuals = {};
    const originalObserver = global.ResizeObserver;
    const measureNodes = [];
    global.ResizeObserver = class extends originalObserver {
        constructor(callback) { super(); this.callback = callback; }
        observe(target) {
            if (target.matches('[data-testid^="rf__node-"]')) measureNodes.push(() => this.callback([{ target }]));
        }
    };
    const onEditRoute = jest.fn();
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const preset = name => getByRole(document.body, 'menuitemradio', { name: accessibleName => accessibleName.startsWith(name) });
    // Renderer assertions on aria-hidden cable geometry, animation and VU SVG internals.
    const edge = id => container.querySelector(`[data-testid="rf__edge-${id}"] path[id]`);
    const levelDots = id => [...container.querySelectorAll(`[data-testid="rf__edge-${id}"] [data-testid="cable-level-dot"]`)];
    const renderGraph = (shortTermLufs, changes, peakDbfs = -12) => {
        const currentRoutes = [inbound, { ...outbound, ...changes }];
        return act(async () => root.render(<RoutingPatchbay sourceGroups={[appSource, sourceGroups[1]]}
            destinationGroups={[appInput, wasapi]} routes={currentRoutes} confirmedRoutes={currentRoutes}
            activeRoutes={[inbound, { ...currentRoutes[1], sourceEndpointId: runtimeOutput.id }]}
            meters={{ [runtimeOutput.id]: { peakDbfs, shortTermLufs },
                [inbound.sourceEndpointId]: { peakDbfs: -12, shortTermLufs: -18 } }} routeVisuals={routeVisuals} onEditRoute={onEditRoute} />));
    };
    try {
        await renderGraph(-30);
        const nodes = [...container.querySelectorAll('[data-testid^="rf__node-"]')];
        for (const node of nodes) Object.defineProperties(node, { offsetWidth: { value: 160 }, offsetHeight: { value: 80 } });
        await act(async () => measureNodes.forEach(measure => measure()));
        expect(getByRole(container, 'group', { name: /^ASIO.*→/ })).not.toBeNull();
        expect(getByRole(container, 'group', { name: /^WASAPI bridge.*→/ })).not.toBeNull();
        const block = container.querySelector('[data-node-key="process:TimoxVasio:42"]');
        await chooseContextAction(block, 'Appearance…');
        await act(async () => preset('Ocean').click());
        expect(block.dataset.blockPalette).toBe('ocean');
        expect(preset('Ocean').getAttribute('aria-checked')).toBe('true');
        await act(async () => preset('Flow').click());
        expect(edge('inbound').hasAttribute('marker-end')).toBe(false);
        expect(edge('outbound').getAttribute('marker-end')).toMatch(/^url\(/);
        expect(edge('outbound').style.strokeDasharray).toBe('none');
        expect(edge('outbound').style.stroke).toBe(blockPalette('ocean').cable);
        routeVisuals = { [routeKey]: { variant: 4, label: 'Headphone', outgoing: 'arc' } };
        await renderGraph(-30);
        expect(edge('outbound').style.stroke).toBe(cableVariants(blockPalette('ocean'))[4]);
        const savedAppearance = window.localStorage.getItem(storageKey);
        expect(cableVariant({ color: '#2c6572' })).toBe(null);
        expect(cableVariant({ color: '#23515b' })).toBe(4);
        expect(block.dataset.blockPalette).toBe('ocean');
        expect(block.style.getPropertyValue('--block-header')).toBe('var(--palette-ocean-header)');
        expect(edge('outbound').style.stroke).toBe('var(--palette-ocean-cable-4)');
        expect(edge('inbound').style.stroke).toBe(blockPalette('default').cable);
        expect(window.localStorage.getItem(storageKey)).toBe(savedAppearance);
        await renderGraph(-30);
        expect(edge('outbound').style.stroke).toBe(cableVariants(blockPalette('ocean'))[4]);
        expect(edge('outbound').getAttribute('d')).toMatch(/ Q/);
        expect(getByText(container, 'Headphone', { exact: true })).not.toBeNull();
        await act(async () => preset('Amber').click());
        expect(edge('outbound').style.stroke).toBe(cableVariants(blockPalette('amber'))[4]);
        expect(edge('inbound').style.stroke).toBe(blockPalette('default').cable);
        await act(async () => preset('Ocean').click());
        routeVisuals = {};
        await renderGraph(-30);
        expect(container.querySelector('[data-cable-label="outbound"]').dataset.labelText).toBe('WASAPI');
        expect(container.querySelector('[data-testid="rf__edge-outbound"] [data-testid="cable-flow-motion"] animateMotion').getAttribute('path'))
            .toBe(edge('outbound').getAttribute('d'));
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:TimoxVasio:42']).toEqual({ palette: 'ocean', outgoing: 'flow' });
        await act(async () => preset('Circuit').click());
        expect(edge('outbound').getAttribute('d')).toMatch(/[LQ]/);
        expect(edge('inbound').getAttribute('d')).toMatch(/C/);
        expect(edge('outbound').style.strokeDasharray).toBe('none');
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:TimoxVasio:42'].outgoing).toBe('circuit');
        await act(async () => preset('Level').click());
        const cableWidth = edge('outbound').style.strokeWidth;
        const dots = levelDots('outbound');
        expect(dots).toHaveLength(2);
        expect(levelDots('inbound')).toHaveLength(0);
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:TimoxVasio:42'].outgoing).toBe('level');
        expect(dots.map(dot => dot.querySelector('animateMotion').getAttribute('path')))
            .toEqual([edge('outbound').getAttribute('d'), edge('outbound').getAttribute('d')]);
        const radiusAtMinus30 = Number(dots[0].getAttribute('r'));
        await renderGraph(-12);
        const radiusAtMinus12 = Number(levelDots('outbound')[0].getAttribute('r'));
        expect(radiusAtMinus12).toBeGreaterThan(radiusAtMinus30);
        expect(edge('outbound').style.strokeWidth).toBe(cableWidth);
        await renderGraph(-12, undefined, -30);
        expect(Number(levelDots('outbound')[0].getAttribute('r'))).toBeCloseTo(radiusAtMinus12);
        await renderGraph(-12, { gainDb: -18 });
        expect(Number(levelDots('outbound')[0].getAttribute('r'))).toBeCloseTo(radiusAtMinus30);
        await renderGraph(null);
        expect(Number(levelDots('outbound')[0].getAttribute('r'))).toBeLessThan(radiusAtMinus30);
        await renderGraph(-12, undefined, -120);
        expect(levelDots('outbound')).toHaveLength(0);
        await renderGraph(-12, { mute: true });
        expect(levelDots('outbound')).toHaveLength(0);
        expect(edge('outbound').style.strokeDasharray).toBe('none');
        const segment = () => container.querySelector('[data-testid="rf__edge-outbound"] [data-testid="cable-level-segments"]');
        await act(async () => preset('Segments').click());
        await renderGraph(-30);
        const quietDash = parseFloat(segment().getAttribute('stroke-dasharray'));
        expect(segment().getAttribute('d')).toBe(edge('outbound').getAttribute('d'));
        expect(segment().querySelector('animate').getAttribute('attributeName')).toBe('stroke-dashoffset');
        await renderGraph(-12);
        expect(parseFloat(segment().getAttribute('stroke-dasharray'))).toBeGreaterThan(quietDash);
        expect(edge('outbound').style.strokeDasharray).toBe('none');
        expect(levelDots('outbound')).toHaveLength(0);
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:TimoxVasio:42'].outgoing).toBe('level-segments');
        await renderGraph(-12, { mute: true });
        expect(segment()).toBeNull();
        await act(async () => preset('VU meter').click());
        const meter = () => container.querySelector('[data-testid="cable-meter"]');
        const barHeight = () => Number(meter().querySelector('[data-testid="cable-meter-fill"]').getAttribute('height'));
        await renderGraph(-30);
        const meterPosition = meter().style.offsetDistance;
        expect(meterPosition).toBe('50%');
        expect(meter().getAttribute('viewBox')).toBe('0 0 44 44');
        expect(container.querySelector('[data-cable-label="outbound"][data-label-text]')).toBeNull();
        expect(meter().querySelector('[data-testid="cable-meter"] text').textContent).toBe('WA');
        const quietBar = barHeight();
        await renderGraph(-12);
        expect(barHeight()).toBeGreaterThan(quietBar);
        expect(meter().style.offsetDistance).toBe(meterPosition);
        await renderGraph(-12, { mute: true });
        expect(barHeight()).toBe(0);
        expect(container.querySelectorAll('[data-testid="cable-meter"]')).toHaveLength(1);
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:TimoxVasio:42'].outgoing).toBe('level-meter');
        await act(async () => Simulate.keyDown(preset('VU meter'), { key: 'ArrowLeft' }));
        expect(document.activeElement.textContent).toBe('Appearance…');
        await act(async () => root.render(<RoutingPatchbay sourceGroups={[{ ...appSource, id: 'TimoxVasio:99:output' }, sourceGroups[1]]}
            destinationGroups={[{ ...appInput, id: 'TimoxVasio:99:input' }, wasapi]} routes={routes} />));
        // Another process of the same executable is another block: it does not inherit this appearance.
        expect(container.querySelector('[data-node-key="process:TimoxVasio:99"]').dataset.blockPalette).toBeUndefined();
        expect(onEditRoute).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        container.remove();
        window.localStorage.removeItem(storageKey);
        global.ResizeObserver = originalObserver;
    }
});

test('SCMixer pair labels share an ASIO port and follow a renamed or moved pair', () => {
    const report = { clientId: 'scmixer', processId: 99, revision: 1, sources: [
        { id: 'src-10.in1', name: 'Renoise · Master', inputChannels: [9, 10] },
        { id: 'src-11.in1', name: 'Mixxx · Batterie', inputChannels: [9, 10] },
    ] };
    const ids = [9, 10, 13, 14].map(channel => `virtual:TimoxVasio:99:input:${channel}`);
    const inputs = { kind: 'virtual-input', clientPid: 99, endpoints: ids.map((id, index) => {
        const channel = [9, 10, 13, 14][index];
        return { id, channel, name: `In ${channel}` };
    }) };
    const renderNames = publication => clientRoutingGraph([publication], [], [inputs]).destinations[0].endpoints;
    expect(renderNames(report).map(({ id, name }) => [id, name])).toEqual([
        [ids[0], 'Renoise · Master / Mixxx · Batterie · In 9'],
        [ids[1], 'Renoise · Master / Mixxx · Batterie · In 10'],
        [ids[2], 'In 13'], [ids[3], 'In 14'],
    ]);
    const refreshed = { ...report, revision: 2,
        sources: [report.sources[0], { ...report.sources[1], name: 'Mixxx · Deck A', inputChannels: [13, 14] }] };
    expect(renderNames(refreshed).map(({ id, name }) => [id, name])).toEqual([
        [ids[0], 'Renoise · Master · In 9'], [ids[1], 'Renoise · Master · In 10'],
        [ids[2], 'Mixxx · Deck A · In 13'], [ids[3], 'Mixxx · Deck A · In 14'],
    ]);
});

test('SCMixer ConAPI annotates scsynth ports without adding endpoints', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const report = { clientId: 'scmixer', processId: 99, processName: 'scsynth.exe', revision: 1,
        sources: [{ id: 'renoise', name: 'Renoise', inputChannels: [1, 2], gain: 0.8, mute: false }],
        outputs: [{ id: 'master', name: 'Master', outputChannels: [1, 2], gain: 1 },
            { id: 'cue', name: 'Cue', outputChannels: [3, 4], gain: 1 }],
        routes: [{ sourceId: 'renoise', outputId: 'master', gain: 1 },
            { sourceId: 'renoise', outputId: 'cue', gain: 0.5 }] };
    const withChannels = groups => groups.map(group => ({ ...group,
        endpoints: group.endpoints.map((endpoint, index) => ({ ...endpoint, channel: index + 1 })) }));
    const scsynthOutput = { id: 'virtual:TimoxVasio:99:output', label: 'scsynth.exe · PID 99', kind: 'virtual-output', endpoints:
        [1, 2, 3, 4].map(channel => ({ id: `virtual:TimoxVasio:99:output:${channel}`, name: `Out ${channel}`, channel })) };
    const scsynthInput = { id: 'virtual:TimoxVasio:99:input', label: 'scsynth.exe · PID 99', kind: 'virtual-input', endpoints:
        [1, 2].map(channel => ({ id: `virtual:TimoxVasio:99:input:${channel}`, name: `In ${channel}`, channel })) };
    const graphSources = [...withChannels(sourceGroups), scsynthOutput];
    const graphDestinations = [...withChannels(destinationGroups), scsynthInput];
    const reportGraph = clientRoutingGraph([report], graphSources, graphDestinations);
    expect(reportGraph.sources).toHaveLength(graphSources.length);
    expect(reportGraph.destinations).toHaveLength(graphDestinations.length);
    expect(reportGraph.destinations.find(group => group.id === scsynthInput.id).endpoints[0].name).toBe('Renoise · In 1');
    expect(reportGraph.sources.find(group => group.id === scsynthOutput.id).endpoints.map(endpoint => endpoint.id))
        .toEqual(scsynthOutput.endpoints.map(endpoint => endpoint.id));
    expect(reportGraph.sources.find(group => group.id === scsynthOutput.id).alwaysVisible).toBe(true);
    expect(reportGraph.destinations.find(group => group.id === scsynthInput.id).alwaysVisible).toBe(true);
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={graphSources}
            destinationGroups={graphDestinations} routes={[]} clientRoutings={[report]} />));
        expect(container.textContent).toContain('Renoise');
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:99:input:1"]')).not.toBeNull();
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:99:output:3"]')).not.toBeNull();
        expect(container.textContent).toContain('Master · Out 1');
        expect(container.textContent).toContain('Cue · Out 3');
        const refreshedReport = { ...report, revision: 2,
            sources: [{ ...report.sources[0], name: 'Renoise refreshed', gain: 0.6 }] };
        await act(async () => root.render(<RoutingPatchbay sourceGroups={graphSources}
            destinationGroups={graphDestinations} routes={[]} clientRoutings={[refreshedReport]} />));
        expect(container.textContent).toContain('Renoise refreshed');
        await act(async () => root.render(<RoutingPatchbay sourceGroups={graphSources}
            destinationGroups={graphDestinations} routes={[]} clientRoutings={[]} />));
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:99:input:1"]')).toBeNull();
        expect(container.textContent).not.toContain('Renoise');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('inserts of one host are cards in one zone under the host block, without blocks of their own', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const previousBBox = SVGElement.prototype.getBBox;
    SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 90, height: 14 });
    const reports = [31, 32].map(pid => ({
        clientId: String(pid), processId: pid, processName: 'Relay.exe', displayName: `Insert ${pid}`,
        attachment: { kind: 'pluginInsert', label: `Track ${pid}`, transport: 'sharedMemory', verified: true,
            pluginProcess: { processId: 40 + pid, processStart: '2', processName: 'Plugin.exe' },
            hostApplication: { processId: 20, processStart: '1', processName: 'Host.exe' } },
        sources: pid === 31 ? [{ id: 'in', name: 'Copy', inputChannels: [1, 2], gain: 1, mute: false }] : [],
        outputs: [{ name: 'Return', outputChannels: [1, 2], hostSide: 'replacesTrackOutput', active: false }]
    }));
    const group = (pid, side) => ({ id: `virtual:TimoxVasio:${pid}:${side}`, clientPid: pid,
        kind: `virtual-${side}`, label: `Process · PID ${pid}`, endpoints: [1, 2].map(channel =>
            ({ id: `virtual:TimoxVasio:${pid}:${side}:${channel}`, name: `${side} ${channel}`, channel })) });
    const route = { id: 'feed', sourceEndpointId: 'virtual:TimoxVasio:20:output:1',
        destinationEndpointId: 'virtual:TimoxVasio:31:input:1' };
    const render = (pids, routes = [], routeVisuals = {}) => act(async () => root.render(<RoutingPatchbay routes={routes} routeVisuals={routeVisuals}
        sourceGroups={pids.map(pid => group(pid, 'output'))} destinationGroups={pids.map(pid => group(pid, 'input'))}
        clientRoutings={reports} />));
    try {
        // The host has no block yet: no zone.
        await render([31, 32]);
        expect(container.querySelectorAll('.patchbay-attachment-zone')).toHaveLength(0);
        // The host block appears: one zone, child of that block, holding one card per insert, and no edge.
        await render([31, 32, 20]);
        const zones = container.querySelectorAll('.react-flow__node-attachment-zone');
        expect(zones).toHaveLength(1);
        expect(zones[0].getAttribute('data-id')).toBe('attachment-zone:process:virtual:TimoxVasio:20');
        expect(zones[0].querySelector('.patchbay-attachment-zone.process')).not.toBeNull();
        expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(0);
        // The host block stays an ordinary block; the inserts have no block of their own.
        expect(container.querySelector('.patchbay-interface[data-node-key="process:virtual:TimoxVasio:20"]')).not.toBeNull();
        expect(container.querySelectorAll('.patchbay-interface:not(.plugin-card)')).toHaveLength(1);
        const cards = [...container.querySelectorAll('.plugin-card')];
        expect(cards.map(card => card.textContent)).toEqual([
            'RELAIPlugin.exePID 71RELAI-inRELAI-out', 'RELAIPlugin.exePID 72RELAI-inRELAI-out']);
        expect(cards[0].getAttribute('title')).toBe('Track 31 · Relay.exe · PID 31');
        // Routed points accept cables; points left in the host are grey and do not.
        expect(cards[0].querySelectorAll('.plugin-card-handle.in-host')).toHaveLength(2);
        expect(cards[0].querySelector('[data-handleid="virtual:TimoxVasio:31:input:1"]').classList.contains('connectable')).toBe(true);
        expect(cards[1].querySelector('[data-handleid="virtual:TimoxVasio:32:input:1"]').classList.contains('connectable')).toBe(false);
        // A route to a card is an ordinary cable to its point.
        await render([31, 32, 20], [route]);
        expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(1);
        // No default label on a card's cable; a label given in Appearance is shown.
        expect(container.querySelector('.routing-cable-label')).toBeNull();
        await render([31, 32, 20], [route], { [JSON.stringify([route.sourceEndpointId, route.destinationEndpointId])]: { label: 'Feed' } });
        expect(container.querySelector('.routing-cable-label')?.textContent).toBe('Feed');
        // Every insert gone: the zone and its cards are removed.
        await act(async () => root.render(<RoutingPatchbay routes={[]} sourceGroups={[group(20, 'output')]} clientRoutings={[]} />));
        expect(container.querySelectorAll('.patchbay-attachment-zone, .plugin-card')).toHaveLength(0);
    } finally {
        await act(async () => root.unmount()); container.remove();
        if (previousBBox) SVGElement.prototype.getBBox = previousBBox;
        else delete SVGElement.prototype.getBBox;
    }
});

test('a process context menu opens creation for that process', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const routes = [{ id: 'first', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id },
    { id: 'second', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[1].endpoints[0].id }];
    const onCreateConnection = jest.fn();
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={routes}
            onCreateConnection={onCreateConnection} onToggleRoute={onToggleRoute} />));
        await act(async () => Simulate.contextMenu(container.querySelector('[data-node-key="process:app"]'),
            { clientX: 100, clientY: 100 }));
        expect(document.querySelector('[role="menu"]').getAttribute('aria-label')).toBe('Process actions');
        await act(async () => Simulate.click([...document.querySelectorAll('[role="menuitem"]')]
            .find(button => button.textContent === 'Add a connection…')));
        expect(onCreateConnection).toHaveBeenCalledWith(['app']);
        await act(async () => Simulate.contextMenu(container.querySelector('[data-node-key="process:app"]'),
            { clientX: 100, clientY: 100 }));
        await act(async () => Simulate.click([...document.querySelectorAll('[role="menuitem"]')]
            .find(button => button.textContent === 'Remove a connection…')));
        expect(within(getByRole(document.body, 'dialog', { name: 'Process connections' })).getAllByRole('button', { name: 'Edit…' })).toHaveLength(2);
        await act(async () => Simulate.click(within(getByRole(document.body, 'dialog', { name: 'Process connections' })).getAllByRole('button', { name: 'Remove' })[1]));
        expect(onToggleRoute).toHaveBeenCalledWith(routes[1].sourceEndpointId, routes[1].destinationEndpointId);
        expect(onToggleRoute).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('removing a process from the graph removes all its connections in one change', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const routes = [{ id: 'first', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id },
    { id: 'second', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[1].endpoints[0].id }];
    const onRemoveRoutes = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={routes} onToggleRoute={jest.fn()} onRemoveRoutes={onRemoveRoutes} />));
        await act(async () => Simulate.contextMenu(container.querySelector('[data-node-key="process:app"]'),
            { clientX: 100, clientY: 100 }));
        await act(async () => Simulate.click([...document.querySelectorAll('[role="menuitem"]')]
            .find(button => button.textContent.startsWith('Remove process from graph'))));
        expect(onRemoveRoutes).toHaveBeenCalledTimes(1);
        expect(onRemoveRoutes.mock.calls[0][0].sort()).toEqual(['first', 'second']);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('channel matrix opens in a dialog and closes with Escape', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const route = { id: 'route-1', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id };
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[route]} selectedRouteId={route.id} onToggleRoute={onToggleRoute} />));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="process:app"]'), 'Modify a connection…');
        await act(async () => Simulate.click(within(getByRole(document.body, 'dialog', { name: 'Process connections' })).getByRole('button', { name: 'Edit…' })));
        await act(async () => Simulate.click(getByRole(document.body, 'button', { name: 'Inspect channel matrix' })));
        const dialog = queryByRole(document.body, 'dialog', { name: 'Channel matrix' });
        expect(dialog.getAttribute('aria-modal')).toBe('true');
        expect(dialog.textContent).toContain('AudioApp.exe');
        expect(dialog.textContent).toContain('Interface output');
        await act(async () => Simulate.click(within(dialog).getByRole('button', { name: /Add|Remove/ })));
        expect(onToggleRoute).toHaveBeenCalledWith(route.sourceEndpointId, route.destinationEndpointId);
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(queryByRole(document.body, 'dialog', { name: 'Channel matrix' })).toBeNull();
        expect(document.activeElement).toBe(getByRole(document.body, 'button', { name: 'Inspect channel matrix' }));
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a focused cable opens its menu and supports keyboard muting and reconnection', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const route = { id: 'keyboard-route', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id, mute: false };
    const edit = jest.fn();
    const reconnect = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[route]} selectedRouteId={route.id}
            onEditRoute={edit} onReconnectRoute={reconnect} />));
        const cable = getByRole(container, 'group', { name: /^ASIO.*→/ });
        await act(async () => Simulate.click(cable));
        expect(queryByRole(document.body, 'dialog')).toBeNull();
        cable.focus();
        await act(async () => Simulate.keyDown(cable, { key: 'F10', shiftKey: true }));
        const menu = within(getByRole(document.body, 'menu', { name: 'Connection actions' }));
        expect(document.activeElement).toBe(menu.getByRole('menuitem', { name: 'Modify connection…' }));
        expect(menu.getByRole('menuitem', { name: 'Channel matrix…' })).not.toBeNull();
        await act(async () => Simulate.keyDown(document.activeElement, { key: 'm' }));
        expect(edit).toHaveBeenCalledWith(route.id, 'mute', true);
        expect(queryByRole(document.body, 'menu')).toBeNull();
        cable.focus();
        await act(async () => Simulate.keyDown(cable, { key: 'ContextMenu' }));
        await act(async () => Simulate.click(getByRole(document.body, 'menuitem', { name: 'Modify connection…' })));
        const editor = within(getByRole(document.body, 'dialog', { name: 'Connection properties' }));
        const disclosure = editor.getByText('Reconnect cable');
        await act(async () => disclosure.click());
        const destination = editor.getByRole('combobox', { name: 'Destination channel' });
        destination.value = destinationGroups[1].endpoints[0].id;
        await act(async () => Simulate.change(destination));
        await act(async () => Simulate.submit(editor.getByRole('button', { name: 'Reconnect' }).form));
        expect(reconnect).toHaveBeenCalledWith(route.id, route.sourceEndpointId, destination.value);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a selected source connects to a compatible destination and existing links are visible', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id }, { id: 'two', sourceEndpointId: sourceGroups[1].endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id }]} onToggleRoute={onToggleRoute} />));
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'))).toHaveLength(4);
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        expect(container.textContent).toContain('AudioApp.exe');
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'))).toHaveLength(4);
        await act(async () => Simulate.click(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')));
        await act(async () => Simulate.click(container.querySelector('[data-port-id="physical:device:output:1"]')));
        expect(onToggleRoute).toHaveBeenCalledWith('virtual:TimoxVasio:42:output:1', 'physical:device:output:1');
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[{ id: 'route-1',
                sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
                destinationEndpointId: 'physical:device:output:1' }]} onToggleRoute={onToggleRoute} />));
        expect(container.querySelector('[data-port-id="physical:device:output:1"]').getAttribute('aria-label')).toContain('connected');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a physical input cannot connect to a physical output', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id }, { id: 'two', sourceEndpointId: sourceGroups[1].endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id }]} onToggleRoute={onToggleRoute} />));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        await act(async () => Simulate.click(container.querySelector('[data-port-id="physical:device:input:1"]')));
        expect(container.querySelector('[data-port-id="physical:device:output:1"]').disabled).toBe(true);
        await act(async () => Simulate.click(container.querySelector('[data-port-id="virtual:TimoxVasio:42:input:1"]')));
        expect(onToggleRoute).toHaveBeenCalledWith('physical:device:input:1', 'virtual:TimoxVasio:42:input:1');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('ports expose native graph handles and click routing remains available', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id }, { id: 'two', sourceEndpointId: sourceGroups[1].endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id }]} onToggleRoute={onToggleRoute} />));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        const source = container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]');
        const destination = container.querySelector('[data-port-id="physical:device:output:1"]');
        // React Flow presents these handles visually; the port buttons carry the accessible action.
        expect(source.querySelector('[data-handlepos="right"]')).not.toBeNull();
        expect(destination.querySelector('[data-handlepos="left"]')).not.toBeNull();
        await act(async () => Simulate.click(source));
        await act(async () => Simulate.click(destination));
        expect(onToggleRoute).toHaveBeenCalledTimes(1);
        expect(onToggleRoute).toHaveBeenCalledWith(source.dataset.portId, destination.dataset.portId);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('selecting a connection exposes its properties without editing audio', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const onSelectRoute = jest.fn();
    const onEditRoute = jest.fn();
    const routes = [{ id: 'route-1', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:device:output:1', gainDb: 0, mute: false }];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={routes}
            selectedRouteId={null} onSelectRoute={onSelectRoute} onToggleRoute={onToggleRoute}
            onEditRoute={onEditRoute} />));
        expect(queryByRole(document.body, 'dialog', { name: /^(Process configuration|Group connection appearance|Connection properties)$/ })).toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="process:app"]'), 'Modify a connection…');
        await act(async () => Simulate.click(within(getByRole(document.body, 'dialog', { name: 'Process connections' })).getByRole('button', { name: 'Edit…' })));
        expect(onSelectRoute).toHaveBeenCalledWith('route-1');
        expect(onToggleRoute).not.toHaveBeenCalled();
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={routes}
            selectedRouteId="route-1" onSelectRoute={onSelectRoute} onToggleRoute={onToggleRoute}
            onEditRoute={onEditRoute} />));
        expect(queryByRole(document.body, 'dialog', { name: /^(Process configuration|Group connection appearance|Connection properties)$/ })).not.toBeNull();
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]').classList.contains('route-selected')).toBe(true);
        expect(container.querySelector('[data-port-id="physical:device:output:1"]').classList.contains('route-selected')).toBe(true);
        expect(document.body.textContent).toContain('Selected connection: Out 1 → Output 1');
        await act(async () => Simulate.change(getByRole(document.body, 'spinbutton', { name: 'Gain (dB)' }), { target: { value: '-6' } }));
        await act(async () => Simulate.change(getByRole(document.body, 'checkbox', { name: 'Mute' }), { target: { checked: true } }));
        expect(onEditRoute).toHaveBeenCalledWith('route-1', 'gainDb', -6);
        expect(onEditRoute).toHaveBeenCalledWith('route-1', 'mute', true);
        await act(async () => Simulate.click(getByRole(document.body, 'button', { name: 'Remove selected connection' })));
        expect(onToggleRoute).toHaveBeenCalledWith('virtual:TimoxVasio:42:output:1', 'physical:device:output:1');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('large port groups collapse and a selected connection can reveal them', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const manySources = [{ ...sourceGroups[0], endpoints: [sourceGroups[0].endpoints[0],
        ...Array.from({ length: 9 }, (_, index) => ({ id: `virtual:extra:${index}`, name: `Out ${index + 2}` }))] }];
    const routes = [{ id: 'route-1', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id }];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={manySources}
            destinationGroups={destinationGroups} routes={routes} selectedRouteId="route-1" onToggleRoute={jest.fn()} />));
        await act(async () => Simulate.click(within(getByRole(container, 'group', { name: 'Routing graph controls' })).getByRole('button', { name: 'Expand all' })));
        const groupButton = container.querySelector('[data-group-key="process:app"]');
        expect(groupButton.getAttribute('aria-expanded')).toBe('true');
        await act(async () => Simulate.click(groupButton));
        expect(groupButton.getAttribute('aria-expanded')).toBe('false');
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).toBeNull();
        await act(async () => getByText(container, 'Graph view').click());
        await act(async () => Simulate.click(getByRole(container, 'button', { name: 'Show a configured connection' })));
        expect(container.querySelector('[data-group-key="process:app"]').getAttribute('aria-expanded')).toBe('true');
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).not.toBeNull();
        for (const input of ['Search sources', 'Search destinations'].map(name => getByLabelText(container, name))) {
            await act(async () => Simulate.change(input, { target: { value: '' } }));
        }
        await act(async () => Simulate.click(container.querySelector('[data-group-key="process:app"]')));
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).toBeNull();
        await act(async () => Simulate.change(getByLabelText(container, 'Search sources'), { target: { value: 'Out 1' } }));
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).not.toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('patchbay shows all saved pairs first and can focus one pair', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const secondSource = { id: 'other-app', label: 'Other.exe', kind: 'virtual-output',
        endpoints: [{ id: 'virtual:TimoxVasio:99:output:1', name: 'Other Out 1' }] };
    const secondDestination = { id: 'other-output', label: 'Other interface', kind: 'physical-output',
        endpoints: [{ id: 'physical:other:output:1', name: 'Other Output 1' }] };
    const routes = [
        { id: 'first', sourceEndpointId: sourceGroups[0].endpoints[0].id,
            destinationEndpointId: destinationGroups[0].endpoints[0].id },
        { id: 'second', sourceEndpointId: secondSource.endpoints[0].id,
            destinationEndpointId: secondDestination.endpoints[0].id }
    ];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={[...sourceGroups, secondSource]}
            destinationGroups={[...destinationGroups, secondDestination]} routes={routes} />));
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'))).toHaveLength(4);
        expect(container.textContent).toContain('AudioApp.exe');
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:99:output:1"]')).not.toBeNull();
        const focus = getByLabelText(container, 'Connection pair');
        await act(async () => Simulate.change(focus, { target: { value: focus.options[2].value } }));
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:99:output:1"]')).not.toBeNull();
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).toBeNull();
        await act(async () => Simulate.change(focus, { target: { value: '' } }));
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'))).toHaveLength(4);
        await act(async () => Simulate.change(focus, { target: { value: focus.options[2].value } }));
        await act(async () => root.render(<RoutingPatchbay sourceGroups={[...sourceGroups, secondSource]}
            destinationGroups={[...destinationGroups, secondDestination]} routes={[routes[0]]} />));
        expect(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')).not.toBeNull();
        expect(queryByText(container, 'No visible connections')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('unconnected processes offer creation and reveal unused ports when expanded globally', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[]} />));
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).queryAllByRole('button').filter(port => port.hasAttribute('data-port-id'))).toHaveLength(0);
        await act(async () => Simulate.contextMenu(getByRole(container, 'region', { name: 'Graphical connections' }),
            { clientX: 100, clientY: 100 }));
        expect(document.querySelector('[role="menu"]').textContent).toContain('Create a new connection');
        await act(async () => Simulate.click(getByRole(container, 'button', { name: 'Expand all' })));
        const graph = getByRole(container, 'region', { name: 'Graphical connections' });
        expect(within(graph).getByRole('button', { name: /AudioApp\.exe, Out 1, select as source/ })).toBeTruthy();
        expect(queryByText(container, 'No visible connections')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a block can be given a local display name with its layout persisted', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.removeItem('timoxvasio.patchbay.layout.v1');
    const routes = [{ id: 'route-1', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id }];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={routes} />));
        expect(getByRole(container.querySelector('[data-node-key="process:app"]'), 'button', { name: 'Collapse AudioApp.exe' })).not.toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="process:app"]'), 'Rename block…');
        await act(async () => Simulate.change(getByRole(document.body, 'textbox', { name: /Display name for/ }),
            { target: { value: 'Studio source' } }));
        await act(async () => getByRole(document.body, 'button', { name: 'Save' }).click());
        expect(getByText(container, 'Studio source').textContent).toContain('Studio source');
        expect(window.localStorage.getItem('timoxvasio.patchbay.layout.v1')).toContain('Studio source');
    } finally {
        await act(async () => root.unmount());
        window.localStorage.removeItem('timoxvasio.patchbay.layout.v1');
        container.remove();
    }
});

test('auto-arrange persists positions, preserves names and does not edit audio connections', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const key = 'timoxvasio.patchbay.layout.v1';
    window.localStorage.setItem(key, JSON.stringify({
        'process:app': { x: -900, y: -800, label: 'Studio source' },
        'hidden-block': { x: 10, y: 20, label: 'Hidden' }
    }));
    const onToggleRoute = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[]} onToggleRoute={onToggleRoute} />));
        const button = getByRole(container, 'button', { name: 'Auto-arrange' });
        expect(button.disabled).toBe(false);
        await act(async () => Simulate.click(button));
        const layout = JSON.parse(window.localStorage.getItem(key));
        expect(layout['process:app'].x).toBeGreaterThan(0);
        expect(layout['process:app'].label).toBe('Studio source');
        expect(layout['hidden-block']).toEqual({ x: 10, y: 20, label: 'Hidden' });
        expect(onToggleRoute).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        window.localStorage.removeItem(key);
        container.remove();
    }
});

test('auto-arrange keeps the direction of routes hidden by collapsed blocks', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const key = 'timoxvasio.patchbay.layout.v1'; window.localStorage.clear();
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups.slice(0, 1)} destinationGroups={destinationGroups.slice(0, 1)}
            routes={[{ id: 'route', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id }]} />));
        await act(async () => Simulate.click(getByRole(container.querySelector('[data-node-key="process:app"]'), 'button', { name: /^(Expand|Collapse) AudioApp.exe$/ })));
        await act(async () => Simulate.click(getByRole(container, 'button', { name: 'Auto-arrange' })));
        const layout = JSON.parse(window.localStorage.getItem(key));
        expect(layout['physical:hardware-out'].x).toBeGreaterThan(layout['process:app'].x);
    } finally { await act(async () => root.unmount()); container.remove(); window.localStorage.clear(); }
});

test('a selected saved connection exposes its state, gain, mute and scoped matrix', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const route = { id: 'route-1', sourceEndpointId: sourceGroups[0].endpoints[0].id,
        destinationEndpointId: destinationGroups[0].endpoints[0].id, gainDb: 3, mute: true };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[route]} confirmedRoutes={[route]}
            selectedRouteId={route.id} />));
        expect(within(getByRole(container, 'region', { name: 'Graphical connections' })).getAllByRole('region', { name: 'AudioApp.exe' }).length).toBeGreaterThan(0);
        expect(getByRole(container, 'region', { name: 'Interface output' })).not.toBeNull();
        expect(queryByRole(document.body, 'dialog', { name: /^(Process configuration|Group connection appearance|Connection properties)$/ })).toBeNull();
        await chooseContextAction(container.querySelector('[data-node-key="process:app"]'), 'Modify a connection…');
        await act(async () => Simulate.click(within(getByRole(document.body, 'dialog', { name: 'Process connections' })).getByRole('button', { name: 'Edit…' })));
        expect(getByLabelText(document.body, 'Selected connection state').textContent).toContain('Saved');
        expect(getByLabelText(document.body, 'Selected connection state').textContent).toContain('Muted');
        expect(getByLabelText(document.body, 'Selected connection state').textContent).toContain('+3 dB');
        expect(queryByRole(document.body, 'dialog', { name: 'Channel matrix' })).toBeNull();
        await act(async () => Simulate.click(getByRole(document.body, 'button', { name: 'Inspect channel matrix' })));
        expect(queryByRole(document.body, 'dialog', { name: 'Channel matrix' }).textContent).toContain('Out 1');
        expect(queryByRole(document.body, 'dialog', { name: 'Channel matrix' }).textContent).toContain('Output 1');
        expect(within(getByRole(document.body, 'dialog', { name: 'Channel matrix' })).getAllByRole('row').slice(1)).toHaveLength(1);
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups}
            destinationGroups={destinationGroups} routes={[route]} confirmedRoutes={[]}
            selectedRouteId={route.id} />));
        expect(getByLabelText(document.body, 'Selected connection state').textContent).toContain('Pending application');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('global expansion shows unused ports and counts capacity independently of fan-out and filters', async () => {
    const sources = [{ ...sourceGroups[0], endpoints: [...sourceGroups[0].endpoints,
        { id: 'virtual:TimoxVasio:42:output:2', name: 'Unused output' }] }];
    const routes = destinationGroups.map((group, index) => ({ id: `route-${index}`,
        sourceEndpointId: sources[0].endpoints[0].id, destinationEndpointId: group.endpoints[0].id }));
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const click = async label => act(async () => Simulate.click(getByRole(container, 'button', { name: label })));
    const capacity = () => getByText(container.querySelector('[data-node-key="process:app"]'), /^In /).textContent;
    const unused = () => container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:2"]');
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sources} destinationGroups={destinationGroups} routes={routes} />));
        expect(capacity()).toBe('In 0/0 · Out 1/2 used');
        expect(unused()).toBeNull();
        await click('Expand all');
        expect(unused()).not.toBeNull();
        expect(container.querySelector('[data-group-key="process:app"]').getAttribute('aria-expanded')).toBe('true');
        await act(async () => Simulate.change(getByLabelText(container, 'Search sources'), { target: { value: 'Out 1' } }));
        expect(unused()).toBeNull();
        expect(capacity()).toBe('In 0/0 · Out 1/2 used');
        await click('Expand all');
        expect(unused()).not.toBeNull();
        expect(capacity()).toBe('In 0/0 · Out 1/2 used');
        expect(getByLabelText(container, 'Search sources').value).toBe('');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('a large block can reveal its unused ports without hiding connected ports', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const storageKey = 'timoxvasio.patchbay.appearance.v1';
    const storedAppearance = window.localStorage.getItem(storageKey);
    const linked = sourceGroups[0].endpoints[0];
    const extras = Array.from({ length: 10 }, (_, index) => ({
        id: `virtual:TimoxVasio:42:output:${index + 2}`, name: `Out ${index + 2}`
    }));
    const sources = [{ ...sourceGroups[0], alwaysVisible: true, endpoints: [linked, ...extras] }];
    const route = { id: 'route', sourceEndpointId: linked.id, destinationEndpointId: destinationGroups[0].endpoints[0].id };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const port = endpoint => container.querySelector(`[data-port-id="${endpoint.id}"]`);
    const toggle = () => getByRole(container.querySelector('[data-node-key="process:app"]'), 'button', { name: /unused ports on AudioApp.exe/ });
    const header = () => getByRole(container.querySelector('[data-node-key="process:app"]'), 'button', { name: /^(Expand|Collapse) AudioApp.exe$/ });
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sources} destinationGroups={[destinationGroups[0]]} routes={[route]} />));
        expect(port(linked)).not.toBeNull();
        expect(port(extras[0])).toBeNull();
        expect(toggle().textContent).toBe('+10 unused ports');
        await act(async () => Simulate.click(toggle()));
        expect(toggle().getAttribute('aria-expanded')).toBe('true');
        expect(JSON.parse(window.localStorage.getItem(storageKey))['process:app'].showUnusedPorts).toBe(true);
        expect(port(extras[0])).not.toBeNull();
        await act(async () => Simulate.click(toggle()));
        expect(port(extras[0])).toBeNull();
        expect(port(linked)).not.toBeNull();
        await act(async () => Simulate.click(toggle()));
        await act(async () => Simulate.click(header()));
        expect(header().getAttribute('aria-expanded')).toBe('false');
        expect(port(linked)).toBeNull();
        await act(async () => Simulate.click(header()));
        expect(port(linked)).not.toBeNull();
        expect(port(extras[0])).toBeNull();
        expect(toggle().getAttribute('aria-expanded')).toBe('false');
        const expandAll = getByRole(container, 'button', { name: 'Expand all' });
        await act(async () => Simulate.click(expandAll));
        expect(port(linked)).not.toBeNull();
        expect(port(extras[0])).not.toBeNull();
    } finally {
        await act(async () => root.unmount()); container.remove();
        if (storedAppearance === null) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, storedAppearance);
    }
});

const pointsFor = (unavailable = []) => [...sourceGroups, ...destinationGroups].flatMap(group => group.endpoints.map(endpoint => ({
    owner: { physicalDriverId: 'device' }, endpointId: endpoint.id, direction: 'output', channel: 1,
    ...(unavailable.includes(endpoint.id) ? { state: 'unavailable', reason: 'The channel is not open' } : { state: 'available' }),
    routeIds: [] })));

test('an unavailable connection point is never a drop target', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const routes = [{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id },
        { id: 'two', sourceEndpointId: sourceGroups[1].endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id }];
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups} destinationGroups={destinationGroups}
            routes={routes} onToggleRoute={onToggleRoute} connectionPoints={pointsFor(['virtual:TimoxVasio:42:input:1'])} />));
        await act(async () => Simulate.click(container.querySelector('[data-port-id="physical:device:input:1"]')));
        const unavailable = container.querySelector('[data-port-id="virtual:TimoxVasio:42:input:1"]');
        expect(unavailable.disabled).toBe(true);
        await act(async () => Simulate.click(unavailable));
        expect(onToggleRoute).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('an available point that already carries a connection stays a drop target', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const onToggleRoute = jest.fn();
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const routes = [{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id },
        { id: 'two', sourceEndpointId: sourceGroups[1].endpoints[0].id, destinationEndpointId: destinationGroups[1].endpoints[0].id }];
    const points = pointsFor().map(point => point.endpointId === 'virtual:TimoxVasio:42:input:1' ? { ...point, routeIds: ['two'] } : point);
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups} destinationGroups={destinationGroups}
            routes={routes} onToggleRoute={onToggleRoute} connectionPoints={points} />));
        await act(async () => Simulate.click(container.querySelector('[data-port-id="virtual:TimoxVasio:42:output:1"]')));
        const busy = container.querySelector('[data-port-id="virtual:TimoxVasio:42:input:1"]');
        expect(busy.disabled).toBe(false);
        await act(async () => Simulate.click(busy));
        expect(onToggleRoute).toHaveBeenCalledWith('virtual:TimoxVasio:42:output:1', 'virtual:TimoxVasio:42:input:1');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('an orphan connection is shown as orphan with the engine reason, and loops and disputes as reported', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const routes = [{ id: 'one', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: destinationGroups[0].endpoints[0].id },
        { id: 'lost', sourceEndpointId: sourceGroups[0].endpoints[0].id, destinationEndpointId: 'physical:gone:output:3' }];
    try {
        await act(async () => root.render(<RoutingPatchbay sourceGroups={sourceGroups} destinationGroups={destinationGroups} routes={routes}
            routeHealth={[{ routeId: 'one', state: 'active', reason: '' },
                { routeId: 'lost', state: 'orphan', reason: 'physical:gone:output:3 is not present' }]}
            graphLoops={[{ nodeIds: ['process:42@7', 'process:43@8'], routeIds: ['one'], hasExit: false }]}
            contestedConnections={[{ sourceEndpointId: 'a', destinationEndpointId: 'b', alternations: 4, windowMs: 10000,
                origins: [{ kind: 'websocket', connectionId: 1 }, { kind: 'http' }] }]} />));
        const health = getByRole(container, 'group', { name: 'Graph health' });
        expect(health.textContent).toContain('Orphan');
        expect(health.textContent).toContain('physical:gone:output:3 is not present');
        expect(health.textContent).toContain('process:42@7 → process:43@8');
        expect(health.textContent).toContain('closed, no exit');
        expect(health.textContent).toContain('4 alternations');
        expect(health.textContent).not.toContain('Active');
    } finally { await act(async () => root.unmount()); container.remove(); }
});
