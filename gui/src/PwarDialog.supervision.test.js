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
async function render(status, props = {}) {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: status } })
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} {...props} />));
}
test('missing state and packet counts remain unknown', async () => {
    await render({ status: { tx_packets: 4 } });
    expect(document.body.textContent).toContain('Status unavailable');
    expect(document.body.textContent).toContain('4 sent · — received');
});
test('disconnection hides previous observations', async () => {
    await render({ available: true, state: 'running', pid: 12, status: { tx_packets: 4 } }, { connected: false });
    expect(document.body.textContent).toContain('Connection lost');
    expect(document.querySelector('.pwar-client-metrics')).toBeNull();
    expect(document.body.textContent).not.toContain('PID 12');
});
test('a failed status refresh clears the previous runtime claim', async () => {
    await render({ available: true, state: 'running', pid: 12, status: { tx_packets: 4 } });
    window.vasio.getPwarClient.mockResolvedValueOnce({ status: 503, body: { message: 'Unavailable' } });
    await act(async () => Simulate.click([...document.querySelectorAll('button')]
        .find(button => button.textContent === 'Refresh status')));
    expect(document.body.textContent).toContain('Status unavailable');
    expect(document.querySelector('.pwar-client-metrics')).toBeNull();
    expect(document.body.textContent).not.toContain('PID 12');
});
test('reconnection waits for fresh supervisor observations', async () => {
    await render({ available: true, state: 'running', pid: 12, status: { tx_packets: 4 } });
    let finishRefresh;
    window.vasio.getPwarClient.mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
    await act(async () => Simulate.click([...document.querySelectorAll('button')]
        .find(button => button.textContent === 'Refresh status')));
    await act(async () => root.render(<PwarDialog onClose={() => {}} connected={false} />));
    await act(async () => finishRefresh({ status: 200, body: { client: {
        available: true, state: 'running', pid: 12, status: { tx_packets: 4 }
    } } }));
    window.vasio.getPwarClient.mockImplementation(() => new Promise(() => {}));
    await act(async () => root.render(<PwarDialog onClose={() => {}} connected />));
    expect(document.body.textContent).toContain('Status unavailable');
    expect(document.querySelector('.pwar-client-metrics')).toBeNull();
    expect(document.body.textContent).not.toContain('PID 12');
});
