import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole, getAllByRole } from '@testing-library/dom';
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
        expect(send).toHaveBeenCalledWith({ audio: { op: 'subscribe', id: 'two', offsetMs: 80, revision: 7 } });
        getByRole(host, 'button', { name: /Isolate/ }).click();
        expect(focus).toHaveBeenCalledWith('s|99');
    } finally { await act(async () => root.unmount()); }
});
