import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import PwarDialog from './PwarDialog';

test('PWAR settings show HTTP failures and saving never reopens audio', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const reopen = jest.fn();
    window.vasio = { httpRequest: jest.fn().mockResolvedValueOnce({ status: 200,
        body: { address: '192.168.66.2', port: 8321 } })
        .mockResolvedValueOnce({ status: 200, body: { client: { state: 'stopped' } } })
        .mockResolvedValueOnce({ status: 500, body: { message: 'Access denied' } })
        .mockResolvedValueOnce({ status: 200, body: { reopenRequired: true } }) };
    try {
        await act(async () => root.render(<PwarDialog onClose={() => {}} onReopen={reopen} />));
        expect(document.body.textContent).toContain('stopped');
        await act(async () => Simulate.click([...document.querySelectorAll('[role="tab"]')].find(button => button.textContent === 'Legacy driver settings')));
        const save = [...document.querySelectorAll('button')].find(button => button.textContent === 'Save network settings');
        await act(async () => Simulate.click(save));
        expect(document.querySelector('[role="alert"]').textContent).toBe('Access denied');
        await act(async () => Simulate.click(save));
        expect(document.body.textContent).toContain('Saved. Restart the PWAR Windows client');
        expect(reopen).not.toHaveBeenCalled();
        expect(window.vasio.httpRequest).toHaveBeenLastCalledWith('PUT', '/api/v1/pwar', { address: '192.168.66.2', port: 8321 });
    } finally { await act(async () => root.unmount()); host.remove(); delete window.vasio; }
});

test('PWAR client control reflects running state and reports command failures', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    window.vasio = {
        httpRequest: jest.fn().mockResolvedValueOnce({ status: 200, body: { address: '192.168.66.2', port: 8321 } })
            .mockResolvedValue({ status: 200, body: { client: { available: true, state: 'running', pid: 42,
                peerAddress: '192.168.66.2', maxQueueMs: 100 } } }),
        executeCommand: jest.fn().mockRejectedValue(new Error('Client could not stop'))
    };
    try {
        await act(async () => root.render(<PwarDialog onClose={() => {}} />));
        const button = [...document.querySelectorAll('button')].find(item => item.textContent === 'Stop client');
        expect(button.disabled).toBe(false);
        await act(async () => Simulate.click(button));
        expect(window.vasio.executeCommand).toHaveBeenCalledWith(expect.objectContaining({ command: 'pwar.client.stop' }));
        expect(document.querySelector('[role="alert"]').textContent).toBe('Client could not stop');
    } finally { await act(async () => root.unmount()); host.remove(); delete window.vasio; }
});
