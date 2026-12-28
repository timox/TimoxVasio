import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole, getAllByRole } from '@testing-library/dom';
import { Simulate } from 'react-dom/test-utils';
import LinkAudioWorkspace from './LinkAudioWorkspace';
import LinkAudio from './LinkAudio';

test('homonyms require a channel ID, and focus uses the exact process lifetime', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const send = jest.fn(), focus = jest.fn();
    const link = { audioRevision: 7, audio: { running: true, pid: 3, processStart: '99',
        publish: { name: 'Mix', frames: 110, signalBlockFrames: 100, active: true } },
        channelProviders: { p: { peerName: 'Studio', channels: ['Mix', 'Mix'], ids: ['one', 'two'] } } };
    const groups = { sources: [{ id: 's', label: 'Deck', endpoints: [{ id: 'out' }] }],
        destinations: ['98', '99'].map(start => ({ id: start, clientPid: 3, clientProcessStart: start,
            label: 'Link', endpoints: [{ id: 'in' + start }] })) };
    const routes = ['98', '99'].map(start => ({ sourceEndpointId: 'out', destinationEndpointId: 'in' + start }));
    try {
        await act(async () => root.render(<LinkAudio {...{link, groups, routes, send, focus}} />));
        expect(send).not.toHaveBeenCalled();
        getAllByRole(host, 'button', { name: 'Subscribe' })[1].click();
        expect(send).toHaveBeenCalledWith({ op: 'subscribe', id: 'two', offsetMs: 80, revision: 7 });
        getByRole(host, 'button', { name: /Isolate/ }).click();
        expect(focus).toHaveBeenCalledWith('s|99');
    } finally { await act(async () => root.unmount()); }
});

test('Link Audio sends only routed engine inputs and never writes tempo or transport', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const engine = { state: 'running', sampleRate: 44100, bufferFrames: 256 };
    const groups = { sources: [{ id: 'deck', label: 'Deck', endpoints: [{ id: 'out', name: 'L' }] }],
        destinations: [{ id: 'link', clientPid: 7, clientProcessStart: '21', endpoints: [{ id: 'in', channel: 1 }] }] };
    const route = { id: 'r', sourceEndpointId: 'out', destinationEndpointId: 'in', gainDb: -3, mute: true };
    const session = { peers: 1, audioRevision: 4, audio: null };
    const ports = { pid: 7, processStart: '21', running: true, frames: 256, missedFrames: 0 };
    let notify;
    const api = {
        onLinkAudio: listener => { notify = listener; return jest.fn(); },
        linkAudio: jest.fn().mockImplementationOnce(async () => notify(session))
            .mockImplementationOnce(async () => notify({ ...session, audioRevision: 5, audio: { ...ports, running: false } }))
            .mockRejectedValueOnce(new Error('Link audio revision changed'))
            .mockImplementationOnce(async () => notify({ ...session, audioRevision: 6, audio: { ...ports, publish: { name: 'Mix' }, subscribe: {} } }))
            .mockImplementationOnce(async () => notify({ ...session, audioRevision: 7, audio: ports }))
    };
    const render = () => act(async () => root.render(<LinkAudioWorkspace canEdit
        api={api} groups={groups} engine={engine} routes={[route]} />));
    const button = name => getByRole(host, 'button', { name });
    const click = name => act(async () => button(name).click());
    try {
        await render();
        expect(host.textContent).not.toContain('Set BPM');
        expect(host.textContent).not.toContain('MIDI');
        expect(button(/Open stereo/).disabled).toBe(true);
        engine.sampleRate = 48000;
        await render();
        await click(/Open stereo/);
        const field = () => getByRole(host, 'textbox', { name: 'Channel name' });
        expect(field().closest('fieldset').disabled).toBe(true);
        await act(async () => notify({ ...session, audioRevision: 5, audio: ports }));
        expect(host.textContent).toContain('Deck · L · Muted');
        expect(field().closest('fieldset').disabled).toBe(true);
        route.mute = false;
        await render();
        expect(host.textContent).toContain('Deck · L · -3 dB');
        await act(async () => Simulate.change(field(), { target: { value: 'Mix' } }));
        await click('Publish to session');
        expect(getByRole(host, 'alert').textContent).toBe('Link audio revision changed');
        expect(field().value).toBe('Mix');
        expect(api.linkAudio).toHaveBeenCalledTimes(3);
        await click('Publish to session');
        expect(host.textContent).toContain('Unsubscribe');
        await click('Unpublish');
        const publish = { op: 'publish', revision: 5, name: 'Mix', shareSession: true };
        expect(api.linkAudio.mock.calls).toEqual([[{ op: 'status' }], [{ op: 'open', frames: 256, revision: 4 }],
            [publish], [publish], [{ op: 'unpublish', revision: 6 }]]);
    } finally {
        await act(async () => root.unmount());
        delete global.IS_REACT_ACT_ENVIRONMENT;
    }
});
