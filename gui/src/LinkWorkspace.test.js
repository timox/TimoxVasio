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
