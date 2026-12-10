import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, within } from '@testing-library/dom';
import ProfileApplyDialog from './ProfileApplyDialog';

const profile = { id: 'live', name: 'Live set', connections: [], nodes: [
    { id: 'synth', type: 'asio-client', targetApplication: 'scsynth.exe', inputChannels: 2, outputChannels: 2 },
    { id: 'card', type: 'physical-output', targetApplication: '', inputChannels: 0, outputChannels: 2 }
] };
const clients = [{ pid: 21, processStart: '111', processName: 'scsynth.exe' },
    { pid: 22, processStart: '222', processName: 'scsynth.exe' }];
const physicalDrivers = [{ id: 'interface-1', name: 'Interface' }];

const render = async props => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    await act(async () => root.render(<ProfileApplyDialog profile={profile} clients={clients}
        physicalDrivers={physicalDrivers} revision={7} onClose={jest.fn()} {...props} />));
    const dialog = within(getByRole(document.body, 'dialog', { name: 'Apply profile Live set' }));
    return { dialog, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
};
const choose = (dialog, label, value) => act(async () =>
    Simulate.change(dialog.getByRole('combobox', { name: label }), { target: { value } }));

test('a profile cannot be applied until every client node is bound by hand', async () => {
    const applyProfile = jest.fn().mockResolvedValue({ waitingForClientReset: false, connectionCount: 0 });
    const { dialog, unmount } = await render({ applyProfile });
    try {
        const apply = dialog.getByRole('button', { name: 'Apply profile' });
        expect(dialog.getByRole('combobox', { name: 'Process for synth' }).value).toBe('');
        expect(apply.disabled).toBe(true);
        await choose(dialog, 'Physical driver for card', 'interface-1');
        expect(apply.disabled).toBe(true);
        await choose(dialog, 'Process for synth', '22@222');
        expect(apply.disabled).toBe(false);
        await act(async () => Simulate.click(apply));
        expect(applyProfile).toHaveBeenCalledWith({ bindings: [
            { nodeId: 'synth', pid: 22, processStart: '222' }, { nodeId: 'card', physicalDriverId: 'interface-1' }
        ], expectedConfigurationRevision: 7 });
    } finally { await unmount(); }
});

test('an engine refusal is shown on each node it names', async () => {
    const refusal = Object.assign(new Error('The bound process does not run the targeted application'), {
        code: 'PROFILE_PROCESS_MISMATCH',
        nodes: [{ nodeId: 'synth', kind: 'process-name', message: 'PID 22 runs renoise.exe, not scsynth.exe' }]
    });
    const applyProfile = jest.fn().mockRejectedValue(refusal);
    const { dialog, unmount } = await render({ applyProfile });
    try {
        await choose(dialog, 'Physical driver for card', 'interface-1');
        await choose(dialog, 'Process for synth', '22@222');
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Apply profile' })));
        expect(dialog.getByRole('alert').textContent).toContain('PROFILE_PROCESS_MISMATCH');
        const synth = dialog.getByRole('group', { name: 'Node synth' });
        expect(synth.textContent).toContain('PID 22 runs renoise.exe, not scsynth.exe');
        expect(dialog.getByRole('group', { name: 'Node card' }).textContent).not.toContain('PID 22');
    } finally { await unmount(); }
});

test('an adaptation proposal is shown and Validate sends its proposal id', async () => {
    const proposal = Object.assign(new Error('Channel counts differ'), {
        code: 'PROFILE_ADAPTATION_REQUIRED', proposalId: 'proposal-9',
        nodes: [{ nodeId: 'synth', inputChannels: { process: 8, imposed: 2 }, outputChannels: { process: 8, imposed: 2 } }]
    });
    const applyProfile = jest.fn().mockRejectedValueOnce(proposal)
        .mockResolvedValueOnce({ waitingForClientReset: true, connectionCount: 3 });
    const { dialog, unmount } = await render({ applyProfile });
    try {
        await choose(dialog, 'Physical driver for card', 'interface-1');
        await choose(dialog, 'Process for synth', '21@111');
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Apply profile' })));
        const changes = dialog.getByRole('region', { name: 'Proposed changes' });
        expect(changes.textContent).toContain('synth');
        expect(changes.textContent).toContain('8 → 2');
        expect(dialog.getByRole('button', { name: 'Cancel' })).toBeTruthy();
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Validate' })));
        expect(applyProfile).toHaveBeenLastCalledWith({ bindings: [
            { nodeId: 'synth', pid: 21, processStart: '111' }, { nodeId: 'card', physicalDriverId: 'interface-1' }
        ], expectedConfigurationRevision: 7, acceptProposalId: 'proposal-9' });
        expect(dialog.getByRole('status').textContent).toContain('waiting for the application to reset');
    } finally { await unmount(); }
});

test('nodes the engine cannot bind yet are said so, and every refusal is shown on its node', async () => {
    const withBridge = { ...profile, nodes: [...profile.nodes,
        { id: 'mic', type: 'wasapi-capture', targetApplication: '', inputChannels: 2, outputChannels: 0 }] };
    const refusal = Object.assign(new Error('The profile cannot be bound'), { code: 'PROFILE_MISMATCH', nodes: [
        { nodeId: 'mic', kind: 'type-not-bindable', message: 'WASAPI nodes cannot be bound yet' },
        { nodeId: 'ghost', kind: 'unknown-node', message: 'No node ghost in this profile' }] });
    const applyProfile = jest.fn().mockRejectedValue(refusal);
    const { dialog, unmount } = await render({ profile: withBridge, applyProfile,
        clients: [...clients, { pid: 23, processName: 'scsynth.exe' }] });
    try {
        expect(dialog.getByRole('group', { name: 'Node mic' }).textContent).toContain('not bindable yet');
        expect([...dialog.getByRole('combobox', { name: 'Process for synth' }).options].map(option => option.value))
            .toEqual(['', '21@111', '22@222']);
        await choose(dialog, 'Physical driver for card', 'interface-1');
        await choose(dialog, 'Process for synth', '22@222');
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Apply profile' })));
        expect(dialog.getByRole('group', { name: 'Node mic' }).textContent).toContain('WASAPI nodes cannot be bound yet');
        expect(dialog.getByRole('group', { name: 'Node ghost' }).textContent).toContain('No node ghost in this profile');
    } finally { await unmount(); }
});
