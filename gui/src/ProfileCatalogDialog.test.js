import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, within } from '@testing-library/dom';
import ProfileCatalogDialog from './ProfileCatalogDialog';

const profile = (id, name, application) => ({ id, name, connections: [],
    nodes: [{ id: 'a', type: 'asio-client', targetApplication: application, inputChannels: 2, outputChannels: 2 }] });

const render = async element => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    await act(async () => root.render(element));
    return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
};

test('the catalog shows exactly what the engine returns for the typed text, with no local filter', async () => {
    const live = profile('live', 'Live set', 'scsynth.exe');
    const studio = profile('studio', 'Studio', 'renoise.exe');
    const listProfiles = jest.fn(async query => ({ profiles: query === 'syn' ? [studio] : [live, studio] }));
    const view = await render(<ProfileCatalogDialog listProfiles={listProfiles} deleteProfile={jest.fn()}
        onLoad={jest.fn()} onClose={jest.fn()} />);
    try {
        const dialog = within(getByRole(document.body, 'dialog', { name: 'Profile catalog' }));
        expect(listProfiles).toHaveBeenCalledTimes(1);
        expect(listProfiles).toHaveBeenLastCalledWith('');
        expect(dialog.getAllByRole('listitem')).toHaveLength(2);
        await act(async () => Simulate.change(dialog.getByRole('searchbox', { name: 'Search profiles' }), { target: { value: 'syn' } }));
        expect(listProfiles).toHaveBeenLastCalledWith('syn');
        expect(listProfiles).toHaveBeenCalledTimes(2);
        expect(dialog.getAllByRole('listitem').map(item => item.textContent)).toEqual([expect.stringContaining('Studio')]);
    } finally { await view.unmount(); }
});

test('the catalog loads the chosen profile and deletes after confirmation', async () => {
    const live = profile('live', 'Live set', 'scsynth.exe');
    const listProfiles = jest.fn().mockResolvedValueOnce({ profiles: [live] }).mockResolvedValue({ profiles: [] });
    const deleteProfile = jest.fn().mockResolvedValue(null);
    const onLoad = jest.fn();
    const view = await render(<ProfileCatalogDialog listProfiles={listProfiles} deleteProfile={deleteProfile}
        onLoad={onLoad} onClose={jest.fn()} />);
    try {
        const dialog = within(getByRole(document.body, 'dialog', { name: 'Profile catalog' }));
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Load Live set' })));
        expect(onLoad).toHaveBeenCalledWith(live);
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Delete Live set' })));
        expect(deleteProfile).not.toHaveBeenCalled();
        await act(async () => Simulate.click(dialog.getByRole('button', { name: 'Confirm deletion of Live set' })));
        expect(deleteProfile).toHaveBeenCalledWith('live');
        expect(dialog.queryAllByRole('listitem')).toHaveLength(0);
    } finally { await view.unmount(); }
});

test('a late answer for an earlier text never replaces the answer for the current text', async () => {
    const live = profile('live', 'Live set', 'scsynth.exe');
    const studio = profile('studio', 'Studio', 'renoise.exe');
    let releaseEarlier;
    const listProfiles = jest.fn(query => query === 's'
        ? new Promise(resolve => { releaseEarlier = () => resolve({ profiles: [live, studio] }); })
        : Promise.resolve({ profiles: query === 'st' ? [studio] : [] }));
    const view = await render(<ProfileCatalogDialog listProfiles={listProfiles} deleteProfile={jest.fn()}
        onLoad={jest.fn()} onClose={jest.fn()} />);
    try {
        const dialog = within(getByRole(document.body, 'dialog', { name: 'Profile catalog' }));
        const search = dialog.getByRole('searchbox', { name: 'Search profiles' });
        await act(async () => Simulate.change(search, { target: { value: 's' } }));
        await act(async () => Simulate.change(search, { target: { value: 'st' } }));
        await act(async () => releaseEarlier());
        expect(dialog.getAllByRole('listitem').map(item => item.textContent)).toEqual([expect.stringContaining('Studio')]);
    } finally { await view.unmount(); }
});
