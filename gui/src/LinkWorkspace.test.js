import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole } from '@testing-library/dom';
import LinkWorkspace from './LinkWorkspace';

test('standalone controls work with MIDI stopped and use SDK phase even after Stop', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    const host = document.createElement('div');
    const root = createRoot(host);
    let state = { standalone: false, enabled: false };
    const api = {
        getLink: jest.fn(async () => state).mockRejectedValueOnce(new Error('Link unavailable')),
        setLink: jest.fn(async change => {
            state = { bpm: 125, peers: 0, playing: false, phase: 2.25, ...state, ...change, enabled: true };
            state.startInMs = change.startOnBar ? 850 : undefined;
            return state;
        })
    };
    const click = name => act(async () => Simulate.click(getByRole(host, 'button', { name })));
    try {
        await act(async () => root.render(<LinkWorkspace api={api} canEdit moduleState="stopped"
            traktorClients={[{ processName: 'Traktor Pro 4.exe', pid: 123 }]} />));
        expect(getByRole(host, 'checkbox').disabled).toBe(true);
        await click('Refresh Link');
        expect(getByRole(host, 'checkbox').disabled).toBe(false);
        await act(async () => Simulate.change(getByRole(host, 'checkbox'), { target: { checked: true } }));
        await click('Tap Tempo');
        expect(api.setLink).toHaveBeenCalledTimes(1);
        await act(async () => jest.advanceTimersByTime(500));
        await click('Tap Tempo');
        expect(api.setLink).toHaveBeenLastCalledWith({ bpm: 120 });
        await click('Start on next bar');
        expect(api.setLink).toHaveBeenLastCalledWith({ startOnBar: true });
        expect(host.textContent).toContain('Starting in 850 ms');
        expect(getByRole(host, 'button', { name: 'Start' }).disabled).toBe(true);
        expect(getByRole(host, 'button', { name: 'Set BPM' }).disabled).toBe(true);
        expect(getByRole(host, 'button', { name: 'Tap Tempo' }).disabled).toBe(true);
        await click('Cancel start');
        expect(api.setLink).toHaveBeenLastCalledWith({ startOnBar: false });
        await click('Start');
        expect(api.setLink).toHaveBeenLastCalledWith({ playing: true });
        await click('Stop');
        expect(api.setLink).toHaveBeenLastCalledWith({ playing: false });
        expect(getByRole(host, 'meter').getAttribute('aria-valuenow')).toBe('2.25');
        expect(host.textContent).toContain('Not connected');
        expect(host.textContent).toContain('Standalone · shared tempo');
        expect(host.textContent).toContain('Traktor Pro 4.exe · ASIO PID 123');
        expect(host.textContent).toContain('Link unverified');
        state = { ...state, peers: 1, mixxxPeer: { connected: false, deck: 0, port: 'group2' } };
        await act(async () => jest.advanceTimersByTime(100));
        expect(getByRole(host, 'alert').textContent).toContain('No signal from Mixette Link Peer on group2');
        state = { ...state, peers: 1, mixxxPeer: { connected: true, deck: 2, transport: true, port: 'group2' } };
        await act(async () => jest.advanceTimersByTime(100));
        expect(host.textContent).toContain('Connected · Deck 2');
        expect(host.textContent).toContain('Start/Stop shared');
        state = { ...state, publisher: 'link-lead' };
        await act(async () => jest.advanceTimersByTime(100));
        expect(getByRole(host, 'button', { name: 'Start' }).closest('fieldset').disabled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        jest.useRealTimers();
        delete global.IS_REACT_ACT_ENVIRONMENT;
    }
});

test('Link connects a dedicated Mixxx group and distinguishes a heartbeat from actual deck BPM', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    const host = document.createElement('div');
    const root = createRoot(host);
    const port = 'midi:port:4:timox-bridge';
    const source = 'midi:clock:link-mixxx';
    const other = { id: 'keep', source: 'midi:clock:link', destination: 'other' };
    const midi = { available: true, ports: [{ id: port, name: 'Mixxx', endpointId: 'timox-bridge', group: 4,
        online: true, kind: 'port', source: true, destination: true }],
        configuration: { routes: [other, { id: 'old', source, destination: 'offline', mixxxPeer: true },
            { id: 'phase', source, destination: port }] } };
    let link = { enabled: false };
    const api = { getLink: async () => link, getMidi: async () => midi,
        replaceMidiConfiguration: jest.fn(async configuration => {
            midi.configuration = configuration;
            link = { enabled: true, phase: 1, bpm: 110, peers: 3, channelProviders: { '0x1234': { peerName: 'Studio', channels: ['A', 'B'] } }, mixxxPeer: { port, connected: true, deck: 1 } };
        }) };
    const click = name => act(async () => Simulate.click(getByRole(host, 'button', { name })));
    try {
        await act(async () => root.render(<LinkWorkspace api={api} canEdit moduleState="running" Modal={({ children }) => <div role="dialog">{children}</div>} />));
        await click('Connect Mixxx');
        await act(async () => Simulate.click(getByRole(host, 'menuitem', { name: /Group 4/ })));
        expect(api.replaceMidiConfiguration).not.toHaveBeenCalled();
        await click('Disable listed routes and connect');
        expect(midi.configuration.routes).toEqual([other, expect.objectContaining({ id: 'old', enabled: false }),
            { id: 'phase', source, destination: port, mixxxPeer: true, enabled: true, channels: [16], messages: ['ordinaryControlChange'] }]);
        expect(host.textContent).toContain('Tempo unverified');
        expect(host.textContent).toContain('3 other peers');
        expect(host.textContent).toContain('Studio · A, B');
        const read = async report => {
            link = { ...link, mixxxPeer: { ...link.mixxxPeer, report } };
            await act(async () => jest.advanceTimersByTime(100));
        };
        await read({ target: 110, measured: 120, state: 'range' });
        expect(host.textContent).toContain('Increase the pitch range');
        expect(host.textContent).toContain('Mixxx 120 BPM');
        await read({ target: 120, measured: 120, state: 'tracking' });
        expect(host.textContent).toContain('Waiting for the current');
        await read({ target: 110, measured: 110, state: 'tracking' });
        expect(host.textContent).toContain('Following tempo');
        expect(host.textContent).toContain('Deck phase · unavailable');
        await read({ target: 110, measured: 110, state: 'tracking', phaseErrorMs: 5.25 });
        expect(host.textContent).toContain('+5.3 ms late');
        await read({ target: 110, measured: 110, state: 'tracking', phaseErrorMs: -4 });
        expect(host.textContent).toContain('-4.0 ms early');
        await read(undefined);
        expect(host.textContent).not.toContain('Following tempo');
        await click('Mixxx connection…');
        await act(async () => Simulate.click(getByRole(host, 'menuitem', { name: 'Disconnect Mixxx' })));
        expect(midi.configuration.routes[2].enabled).toBe(false);
    } finally {
        await act(async () => root.unmount());
        jest.useRealTimers();
        delete global.IS_REACT_ACT_ENVIRONMENT;
    }
});
