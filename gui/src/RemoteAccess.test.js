import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent, within } from '@testing-library/dom';
import RemoteAccessPanel, { RemoteBanner, useRemoteAccess } from './RemoteAccess';
import { editAccess } from './edit-access';
import { connectionLines } from './RemotePhone';
import { createRemoteBridge } from './remote-bridge';
import { qrCode } from './qr-code';

// Present in every browser and Electron, not in jsdom.
globalThis.TextEncoder ??= require('util').TextEncoder;
const client = (id, name, access) => ({ id, name, device: 'iPhone', since: '2026-12-24T20:00:00.000Z', access });
const remote = changes => ({ enabled: true, port: 52530, error: '', code: '123456', holder: 'host', holderName: null, canEdit: true, clients: [], ...changes });
let root, announce;
const show = async state => {
    window.vasio = { subscribeEvents: listener => { announce = payload => listener({ event: 'remote.access', payload }); return () => {}; },
        getRemoteAccess: async () => state, getNetworkAddresses: async () => [{ name: 'Wi-Fi', address: '192.168.1.24' }],
        grantRemoteEdit: jest.fn(async () => state), refuseRemoteEdit: jest.fn(async () => state), takeRemoteEditBack: jest.fn(async () => state), disconnectRemote: jest.fn(async () => state) };
    const Page = () => { const access = useRemoteAccess(); return <><RemoteBanner access={access} /><RemoteAccessPanel access={access} active /></>; };
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root.render(<Page />));
};
const click = (name, where = screen) => act(async () => { fireEvent.click(where.getByRole('button', { name })); });
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => {
    if (root) await act(async () => root.unmount());
    root = null;
    document.body.replaceChildren();
    delete window.vasio; delete window.electronAPI;
    window.sessionStorage.clear();
    editAccess.set({ canEdit: true });
});

test('a request is shown everywhere and needs an explicit answer', async () => {
    await show(remote());
    expect(screen.getByText('http://192.168.1.24:52530')).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Remote editing' })).toBeNull();
    await act(async () => announce(remote({ clients: [client('m', 'Marie', 'asking')] })));
    expect(screen.getByRole('status', { name: 'Remote editing' }).textContent).toMatch('Marie asks to edit.');
    await click('Allow Marie');
    expect(window.vasio.grantRemoteEdit).toHaveBeenCalledWith('m');
    await click('Refuse');
    expect(window.vasio.refuseRemoteEdit).toHaveBeenCalledWith('m');
});

test('while a device edits, this PC is read-only and can take control back', async () => {
    await show(remote({ holder: 'm', holderName: 'Marie', canEdit: false, clients: [client('m', 'Marie', 'edit'), client('p', 'Paul', 'read')] }));
    expect(editAccess.get()).toEqual({ canEdit: false, holderName: 'Marie' });
    await click('Take back control', within(screen.getByRole('status', { name: 'Remote editing' })));
    expect(window.vasio.takeRemoteEditBack).toHaveBeenCalled();
    await act(async () => announce(remote()));
    expect(editAccess.get().canEdit).toBe(true);
});

test('the phone lists stereo connections on one line', () => {
    const app = (direction, channel) => `virtual:TimoxVasio:42@7:${direction}:${channel}`;
    const outputEndpoints = [1, 2].map(channel => ({ id: `physical:ssl:output:${channel}`, name: `HP ${channel}`, direction: 'output', channel }));
    const state = { physicalDrivers: [{ id: 'ssl', inputEndpoints: [], outputEndpoints }],
        virtualDrivers: [{ id: 'TimoxVasio', clients: [{ pid: 42, processStart: '7', processName: 'Live.exe', announcedInputChannels: 2, announcedOutputChannels: 4 }] }],
        routes: [[1, 1, 0], [2, 2, 0], [3, 1, -6]].map(([from, to, gainDb]) => ({ id: `r${from}`, sourceEndpointId: app('output', from), destinationEndpointId: `physical:ssl:output:${to}`, gainDb, mute: false })) };
    expect(connectionLines(state).map(line => [line.source, line.destination, line.gainDb])).toEqual([['Live.exe Out 1–2', 'HP 1 – HP 2', 0], ['Live.exe Out 3', 'HP 1', -6]]);
});

test('the browser connection carries calls, access and events, and resumes with its token', async () => {
    const sockets = [];
    class Socket { constructor(url) { this.url = url; this.sent = []; this.readyState = 1; sockets.push(this); } send(text) { this.sent.push(JSON.parse(text)); } close() {}
        get(message) { this.onmessage({ data: JSON.stringify(message) }); } }
    const bridge = createRemoteBridge({ WebSocketImpl: Socket, location: { host: 'pc:52530' } });
    bridge.join('Marie', '123456');
    const [first] = sockets;
    first.onopen();
    expect(first.url).toBe('ws://pc:52530/remote');
    expect(first.sent).toEqual([{ type: 'join', name: 'Marie', code: '123456' }]);
    bridge.watch(['midi.snapshot']);
    first.get({ type: 'welcome', token: 'T', name: 'Marie', access: 'read', holderName: null, ssl12ModuleInstalled: true });
    expect(editAccess.get().canEdit).toBe(false);
    const heard = jest.fn();
    window.vasio.subscribeEvents(heard);
    first.get({ type: 'event', event: { event: 'routes.changed' } });
    expect(heard).toHaveBeenCalledWith({ event: 'routes.changed' });
    const answer = window.vasio.getState();
    first.get({ type: 'reply', id: first.sent[first.sent.length - 1].id, result: { ok: true } });
    await expect(answer).resolves.toEqual({ ok: true });
    first.get({ type: 'access', access: 'edit', holderName: 'Marie' });
    expect(editAccess.get().canEdit).toBe(true);
    const lost = window.vasio.getMidi();
    first.onclose({ code: 1006 });
    await expect(lost).rejects.toThrow('lost');
    expect(editAccess.get().canEdit).toBe(false);
    expect(bridge.getState().phase).toBe('lost');
    bridge.resume();
    sockets[1].onopen();
    expect(sockets[1].sent).toEqual([{ type: 'resume', token: 'T' }]);
    bridge.watch(null);
    sockets[1].get({ type: 'welcome', token: 'T', name: 'Marie', access: 'read', holderName: null });
    expect(sockets[1].sent[sockets[1].sent.length - 1]).toEqual({ type: 'events', names: null });
    sockets[1].get({ type: 'refused', reason: 'expired' });
    sockets[1].onclose({ code: 4001 });
    expect(bridge.getState()).toMatchObject({ phase: 'idle', message: 'Enter the connection code again.' });
});

test('the QR code has the size of its version and its three corner marks', () => {
    const cells = qrCode('http://192.168.1.24:52530/#123456');
    expect(cells).toHaveLength(29);
    const corner = (x, y) => cells.slice(y, y + 7).map(row => row.slice(x, x + 7).map(Number).join('')).join('/');
    for (const [x, y] of [[0, 0], [22, 0], [0, 22]]) expect(corner(x, y)).toBe('1111111/1000001/1011101/1011101/1011101/1000001/1111111');
});
