import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, within } from '@testing-library/dom';
import ProfileSaveDialog, { graphProfileCandidates } from './ProfileSaveDialog';

const clients = [{ pid: 21, processStart: '111', processName: 'scsynth.exe', inputChannels: [1, 2], outputChannels: [1, 2],
    announcedInputChannels: 2, announcedOutputChannels: 2 },
    { pid: 22, processStart: '222', processName: 'scsynth.exe', inputChannels: [1, 2], outputChannels: [1, 2],
        announcedInputChannels: 2, announcedOutputChannels: 2 }];
const physicalDriver = { id: 'card', name: 'Card', inputEndpoints: [{ id: 'physical:card:input:1' }],
    outputEndpoints: [{ id: 'physical:card:output:1' }, { id: 'physical:card:output:2' }] };
const routes = [
    { id: 'a', sourceEndpointId: 'virtual:TimoxVasio:21@111:output:2', destinationEndpointId: 'physical:card:output:1', gainDb: -3, mute: false },
    { id: 'b', sourceEndpointId: 'virtual:TimoxVasio:22@222:output:1', destinationEndpointId: 'virtual:TimoxVasio:21@111:input:1', gainDb: 0, mute: true },
    { id: 'gone', sourceEndpointId: 'virtual:TimoxVasio:21@999:output:1', destinationEndpointId: 'physical:card:output:2', gainDb: 0, mute: false }
];

test('the current graph becomes profile nodes per process and connections on channel numbers', () => {
    const { nodes, connections } = graphProfileCandidates({ clients, physicalDriver, routes });
    expect(nodes.map(node => [node.id, node.type, node.targetApplication])).toEqual([
        ['asio-21', 'asio-client', 'scsynth.exe'], ['asio-22', 'asio-client', 'scsynth.exe'],
        ['physical-input', 'physical-input', ''], ['physical-output', 'physical-output', '']]);
    expect(connections).toEqual([
        { sourceNodeId: 'asio-21', sourceChannel: 2, destinationNodeId: 'physical-output', destinationChannel: 1, gainDb: -3, mute: false },
        { sourceNodeId: 'asio-22', sourceChannel: 1, destinationNodeId: 'asio-21', destinationChannel: 1, gainDb: 0, mute: true }]);
});

test('a process whose counts the engine has not announced yet gets at least one channel per direction', () => {
    const fresh = [{ pid: 23, processStart: '333', processName: 'host.exe', inputChannels: [], outputChannels: [],
        announcedInputChannels: 0, announcedOutputChannels: 0 }];
    const [node] = graphProfileCandidates({ clients: fresh, routes: [] }).nodes;
    expect([node.inputChannels, node.outputChannels]).toEqual([1, 1]);
});

test('saving keeps the chosen nodes, their targeted application and the connections between them', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const saveProfile = jest.fn(async profile => profile);
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    try {
        await act(async () => root.render(<ProfileSaveDialog candidates={graphProfileCandidates({ clients, physicalDriver, routes })}
            saveProfile={saveProfile} onClose={jest.fn()} />));
        const dialog = within(getByRole(document.body, 'dialog', { name: 'Save graph as profile' }));
        const save = dialog.getByRole('button', { name: 'Save profile' });
        expect(save.disabled).toBe(true);
        await act(async () => Simulate.change(dialog.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'Live set' } }));
        await act(async () => Simulate.change(dialog.getByRole('checkbox', { name: 'Keep physical-input' }), { target: { checked: false } }));
        await act(async () => Simulate.change(dialog.getByRole('checkbox', { name: 'Keep asio-22' }), { target: { checked: false } }));
        await act(async () => Simulate.change(dialog.getByRole('textbox', { name: 'Targeted application for asio-21' }), { target: { value: 'sclang.exe' } }));
        await act(async () => Simulate.click(save));
        const saved = saveProfile.mock.calls[0][0];
        expect(saved.name).toBe('Live set');
        expect(saved.id).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
        expect(saved.nodes).toEqual([
            { id: 'asio-21', type: 'asio-client', targetApplication: 'sclang.exe', inputChannels: 2, outputChannels: 2 },
            { id: 'physical-output', type: 'physical-output', targetApplication: '', inputChannels: 0, outputChannels: 2 }]);
        expect(saved.connections).toEqual([{ sourceNodeId: 'asio-21', sourceChannel: 2,
            destinationNodeId: 'physical-output', destinationChannel: 1, gainDb: -3, mute: false }]);
        expect(dialog.getByRole('status').textContent).toContain('Live set saved');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('a node keeps the counts the engine announces to its process, whatever channels are open', () => {
    const output = { pid: 30, processStart: '333', processName: 'host.exe', inputChannels: [], outputChannels: [1],
        announcedInputChannels: 8, announcedOutputChannels: 16 };
    const unidentified = { pid: 31, processName: 'old.exe', inputChannels: [1], outputChannels: [1],
        announcedInputChannels: 2, announcedOutputChannels: 2 };
    const { nodes } = graphProfileCandidates({ clients: [output, unidentified], routes: [] });
    // Saved counts equal the announced ones: applying back to the same process needs no adaptation.
    expect(nodes).toEqual([expect.objectContaining({ id: 'asio-30', inputChannels: 8, outputChannels: 16 })]);
});

test('saving a test generator cable preserves its node, channel and settings', () => {
    const { nodes, connections } = graphProfileCandidates({ physicalDriver, routes: [
        { sourceEndpointId: 'test-signal:source', destinationEndpointId: 'physical:card:output:2', gainDb: -6, mute: true }
    ] });
    expect(nodes).toContainEqual({ id: 'test-signal', type: 'test-signal', targetApplication: '', inputChannels: 0, outputChannels: 1 });
    expect(connections).toEqual([{ sourceNodeId: 'test-signal', sourceChannel: 1,
        destinationNodeId: 'physical-output', destinationChannel: 2, gainDb: -6, mute: true }]);
});
