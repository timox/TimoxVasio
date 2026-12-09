import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import PwarDialog from './PwarDialog';

let root, host;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
});
afterEach(async () => {
    await act(async () => root.unmount()); host.remove(); delete window.vasio;
});
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent === text);
const input = label => [...document.querySelectorAll('label')].find(item => item.textContent.startsWith(label)).querySelector('input');

test('start sends the four UDP settings and the log shows PWAR entries only', async () => {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { state: 'stopped' } } }),
        startPwarClient: jest.fn().mockResolvedValue({ client: { available: true, state: 'running', pid: 7 } }),
        getDiagnostics: jest.fn().mockResolvedValue({ entries: [
            { timestamp: 't1', level: 'info', component: 'audio', message: 'Audio configuration applied with 2 routes' },
            { timestamp: 't2', level: 'error', component: 'pwar-client', message: 'Client: Cannot listen on UDP 0.0.0.0:9000 (WSA error 10048)' }
        ] })
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    await act(async () => Simulate.change(input('Local UDP port'), { target: { value: '9000' } }));
    await act(async () => Simulate.change(input('Remote IPv4'), { target: { value: '192.168.1.20' } }));
    await act(async () => Simulate.change(input('Remote UDP port'), { target: { value: '9001' } }));
    await act(async () => Simulate.click(button('Start client')));
    expect(window.vasio.startPwarClient).toHaveBeenCalledWith({ localAddress: '0.0.0.0', localPort: 9000,
        peerAddress: '192.168.1.20', peerPort: 9001, maxQueueMs: 100 });
    const log = document.querySelector('.pwar-log').textContent;
    expect(log).toContain('WSA error 10048');
    expect(log).not.toContain('Audio configuration applied');
});

test('stop failures are reported', async () => {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { available: true, state: 'running', pid: 42,
            peerAddress: '192.168.66.2', maxQueueMs: 100 } } }),
        stopPwarClient: jest.fn().mockRejectedValue(new Error('Client could not stop'))
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    expect(button('Stop client').disabled).toBe(false);
    expect(input('Remote IPv4').value).toBe('192.168.66.2');
    await act(async () => Simulate.click(button('Stop client')));
    expect(window.vasio.stopPwarClient).toHaveBeenCalledWith();
    expect(document.querySelector('[role="alert"]').textContent).toBe('Client could not stop');
});
