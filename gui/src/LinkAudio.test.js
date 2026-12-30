import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole } from '@testing-library/dom';
import { Simulate } from 'react-dom/test-utils';
import LinkAudioWorkspace from './LinkAudioWorkspace';
import LinkAudio from './LinkAudio';

test('session observations distinguish musical transport from independent audio playback', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const link = { peers: 2, audio: { running: true, frames: 256 }, session: {
        enabled: true, audioEnabled: true, tempo: 123.45, playing: false, startStopSyncEnabled: false,
        beat: 42.125, phase: 2.125, quantum: 4, observedAtUs: '1000000'
    } };
    const render = () => act(async () => root.render(<LinkAudio link={link}
        engine={{ state: 'running', sampleRate: 48000, bufferFrames: 256 }}
        groups={{ sources: [], destinations: [] }} />));
    try {
        await render();
        const session = () => getByRole(host, 'region', { name: 'Link session' });
        expect(session().textContent).toContain('123.45 BPM · 2 other Link participants');
        expect(session().textContent).toContain('Start/stop sync disabled · Local transport stopped');
        expect(session().textContent).toContain('Independent audio playback');
        expect(session().textContent).toContain('Beat 42.13 · Phase 2.13 / 4 beats');
        link.session = { ...link.session, tempo: 98, playing: true, startStopSyncEnabled: true };
        await render();
        expect(session().textContent).toContain('98.00 BPM');
        expect(session().textContent).toContain('Start/stop sync enabled · Local transport playing');
        delete link.session;
        await render();
        expect(session().textContent).toContain('State unavailable');
        expect(session().textContent).not.toContain('98.00 BPM');
    } finally { await act(async () => root.unmount()); }
});

test('homonyms require a channel ID, and focus uses the exact process lifetime', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const send = jest.fn(), focus = jest.fn();
    const link = { audioRevision: 7, audio: { running: true, frames: 256, pid: 3, processStart: '99',
        publish: { name: 'Mix', frames: 110, signalBlockFrames: 100, active: true } },
        channelProviders: { p: { peerName: 'Studio', channels: ['Mix', 'Mix'], ids: ['one', 'two'] } } };
    const groups = { sources: [{ id: 's', label: 'Deck', endpoints: [{ id: 'out' }] }],
        destinations: ['98', '99'].map(start => ({ id: start, clientPid: 3, clientProcessStart: start,
            label: 'Link', endpoints: [{ id: 'in' + start }] })) };
    const routes = ['98', '99'].map(start => ({ sourceEndpointId: 'out', destinationEndpointId: 'in' + start }));
    try {
        await act(async () => root.render(<LinkAudio engine={{ state: 'running', sampleRate: 48000, bufferFrames: 256 }} {...{link, groups, routes, send, focus}} />));
        expect(send).not.toHaveBeenCalled();
        await act(async () => Simulate.change(getByRole(host, 'combobox'), { target: { value: 'two' } }));
        getByRole(host, 'button', { name: 'Subscribe' }).click();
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
        openLinkPlayer: jest.fn().mockResolvedValue(null),
        onLinkAudio: listener => { notify = listener; return jest.fn(); },
        linkAudio: jest.fn().mockResolvedValueOnce(session)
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
        expect(host.textContent).not.toContain('build.json');
        await click('Lecteur');
        expect(api.openLinkPlayer).toHaveBeenCalledTimes(1);
        expect(api.linkAudio).toHaveBeenCalledTimes(1);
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

test('Link meters identify the current ports, show silent playback and switch by observed IDs', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const send = jest.fn();
    const engine = { state: 'running', sampleRate: 48000, bufferFrames: 512 };
    const client = { clientPid: 7, clientProcessStart: '99' };
    const groups = {
        sources: [{ id: 'ff', endpoints: [{ id: 'L' }] }, { ...client, id: 'out',
            endpoints: [{ id: 'o1', channel: 1 }, { id: 'o2', channel: 2 }] }],
        destinations: [{ ...client, id: 'in', endpoints: [{ id: 'i1', channel: 1 }, { id: 'i2', channel: 2 }] }]
    };
    const routes = [{ id: 'a', sourceEndpointId: 'L', destinationEndpointId: 'i1' }];
    const link = { audioRevision: 11, audio: { running: true, frames: 512, pid: 7, processStart: '99',
        clockSource: 'ASIO', clockSpanSeconds: 0, clockRateHz: 48000,
        publish: { name: 'fftest', active: false, frames: 0, rejectedBlocks: 63607 },
        subscribe: { id: 'track', active: true, offsetMs: 80, signalBlockFrames: 1024,
            rejectedBlocks: 2, silencedFrames: 48, lateFrames: 96, missingSequences: 3, foreignBlocks: 1 } },
        channelProviders: { live: { peerName: 'Live', channels: ['4-Audio', 'Main'], ids: ['track', 'main'] } } };
    const meters = { i1: { peakDbfs: -12 }, i2: { peakDbfs: -14 }, o1: { peakDbfs: -120 }, o2: { peakDbfs: -120 } };
    const draw = () => act(async () => root.render(<LinkAudio {...{link, groups, engine, meters, routes, send}} />));
    try {
        await draw();
        expect([...host.querySelectorAll('[role=meter]')].map(el => el.getAttribute('aria-valuetext')))
            .toEqual(['-12.0 dBFS', '-14.0 dBFS', '-120.0 dBFS', '-120.0 dBFS']);
        expect(host.textContent).toContain('No blocks sent');
        expect(host.textContent).toContain('Live · 4-Audio');
        expect(host.textContent).toContain('Stream active · Silent output');
        expect(host.textContent).toContain('Waiting for a measured rate');
        const counters = getByRole(host, 'region', { name: 'Receive error counters' });
        expect(counters.textContent).toContain('48 frames replaced by silence · 96 late frames');
        expect(counters.textContent).toContain('3 missing sequences · 1 foreign-session blocks');
        await act(async () => Simulate.change(getByRole(host, 'spinbutton', { name: 'Receive compensation delay (ms)' }), { target: { value: '160' } }));
        getByRole(host, 'button', { name: 'Apply delay and resubscribe' }).click();
        expect(send).toHaveBeenLastCalledWith({ op: 'set-delay', id: 'track', previousOffsetMs: 80, offsetMs: 160, revision: 11 });
        send.mockClear();
        delete meters.o2;
        await draw();
        expect(host.textContent).not.toContain('Silent output');
        await act(async () => Simulate.change(getByRole(host, 'combobox'), { target: { value: 'main' } }));
        getByRole(host, 'button', { name: 'Switch channel' }).click();
        expect(send.mock.calls).toEqual([[{ op: 'switch', previousId: 'track', id: 'main', offsetMs: 80, revision: 11 }]]);
    } finally { await act(async () => root.unmount()); delete global.IS_REACT_ACT_ENVIRONMENT; }
});
