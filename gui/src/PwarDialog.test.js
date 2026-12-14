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

const protocol = () => [...document.querySelectorAll('label')].find(item => item.textContent.startsWith('Protocol')).querySelector('select');

test('RTP is selectable, sent on start, and shows the PipeWire configuration', async () => {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { state: 'stopped' } } }),
        startPwarClient: jest.fn().mockResolvedValue({ client: { available: true, state: 'running', protocol: 'rtp' } })
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    expect(protocol().value).toBe('pwar');
    expect(document.querySelector('.pwar-pipewire-config')).toBeNull();
    expect(document.body.textContent).toContain('Each PWAR module sends and receives audio');
    expect(document.body.textContent).not.toContain('Remote IPv4 address (Linux)');
    await act(async () => Simulate.change(protocol(), { target: { value: 'rtp' } }));
    await act(async () => Simulate.change(input('Local IPv4'), { target: { value: '192.168.1.10' } }));
    await act(async () => Simulate.change(input('Remote IPv4'), { target: { value: '192.168.1.20' } }));
    const config = document.querySelector('.pwar-pipewire-config pre').textContent;
    expect(config).toContain('libpipewire-module-rtp-source');
    expect(config).toContain('source.ip = "0.0.0.0" source.port = 8321');
    expect(config).toContain('destination.ip = "192.168.1.10" destination.port = 8321');
    expect(config).toContain('audio.format = "S24BE"');
    expect(config).toContain('rtp.framecount = 48 sess.min-ptime = 1');
    await act(async () => Simulate.click(button('Start client')));
    expect(window.vasio.startPwarClient).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'rtp' }));
    expect(protocol().disabled).toBe(true);
});

test('a running RTP client preselects RTP', async () => {
    window.vasio = { getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { available: true,
        state: 'running', protocol: 'rtp', peerAddress: '192.168.1.20' } } }) };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    expect(protocol().value).toBe('rtp');
    expect(protocol().disabled).toBe(true);
});

test('with all interfaces, the snippet uses the Windows address on the Linux subnet and warns when none is known', async () => {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { state: 'stopped' } } }),
        getNetworkAddresses: jest.fn().mockResolvedValue([{ name: 'VPN', address: '10.8.0.2' }, { name: 'Ethernet', address: '192.168.1.10' }])
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    await act(async () => Simulate.change(protocol(), { target: { value: 'rtp' } }));
    await act(async () => Simulate.change(input('Remote IPv4'), { target: { value: '192.168.1.20' } }));
    expect(document.querySelector('.pwar-pipewire-config pre').textContent).toContain('destination.ip = "192.168.1.10"');
    await act(async () => Simulate.change(input('Remote IPv4'), { target: { value: '172.16.0.5' } }));
    expect(document.querySelector('.pwar-pipewire-config pre').textContent).toContain('<WINDOWS_IP>');
    expect(document.querySelector('.pwar-pipewire-config [role="alert"]').textContent).toMatch(/Replace <WINDOWS_IP>/);
});

test('the snippet waits for valid ports and Copy reports its result', async () => {
    const writeText = jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('denied'));
    Object.assign(navigator, { clipboard: { writeText } });
    window.vasio = { getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { state: 'stopped' } } }) };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    await act(async () => Simulate.change(protocol(), { target: { value: 'rtp' } }));
    await act(async () => Simulate.change(input('Local IPv4'), { target: { value: '192.168.1.10' } }));
    await act(async () => Simulate.change(input('Remote UDP port'), { target: { value: '0' } }));
    expect(document.querySelector('.pwar-pipewire-config pre')).toBeNull();
    await act(async () => Simulate.change(input('Remote UDP port'), { target: { value: '9001' } }));
    await act(async () => Simulate.click(button('Copy')));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('source.port = 9001'));
    expect(document.body.textContent).toContain('PipeWire configuration copied.');
    await act(async () => Simulate.click(button('Copy')));
    expect(document.body.textContent).toContain('Copy failed: denied');
});

test('RTP requests carry the protocol', async () => {
    window.vasio = {
        getPwarClient: jest.fn().mockResolvedValue({ status: 200, body: { client: { state: 'stopped' } } }),
        startPwarClient: jest.fn().mockResolvedValue({})
    };
    await act(async () => root.render(<PwarDialog onClose={() => {}} />));
    await act(async () => Simulate.change(protocol(), { target: { value: 'rtp' } }));
    await act(async () => Simulate.change(input('Remote IPv4'), { target: { value: '192.168.1.20' } }));
    await act(async () => Simulate.click(button('Start client')));
    expect(window.vasio.startPwarClient.mock.calls[0][0].protocol).toBe('rtp');
});
