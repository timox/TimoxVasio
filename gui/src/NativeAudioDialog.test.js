import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import NativeAudioDialog from './NativeAudioDialog';

const running = { enabled: true, state: 'running', nativeFormat: { sampleRate: 48000, channels: 2 },
    graphFormat: { sampleRate: 44100, channels: 2, maxQuantum: 128 },
    health: { kernelRenderDroppedNativeFrames: 3, kernelCaptureDroppedNativeFrames: 4, discontinuities: 2 } };

async function withDialog(check) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    const origin = document.createElement('button');
    document.body.append(origin, container); origin.focus();
    const root = createRoot(container);
    const onClose = jest.fn();
    const show = async (status = running, connected = true) => {
        await act(async () => root.render(<NativeAudioDialog status={status} connected={connected} onClose={onClose} />));
        return document.querySelector('[aria-label="TimoxVasio virtual sound card"]');
    };
    try { await check({ show, onClose, origin }); }
    finally { await act(async () => root.unmount()); expect(document.activeElement).toBe(origin); origin.remove(); container.remove(); }
}

test('native dialog separates native and graph formats and updates state without a stale running claim', async () => {
    await withDialog(async ({ show }) => {
        let dialog = await show();
        expect(dialog.textContent).toContain('48000 Hz');
        expect(dialog.textContent).toContain('44100 Hz');
        expect(dialog.textContent).toContain('128 frames per block');
        dialog = await show({ ...running, state: 'removed' });
        expect(dialog.textContent).toContain('Device removed');
        expect(dialog.textContent).not.toContain('44100 Hz');
        dialog = await show(running, false);
        expect(dialog.textContent).toContain('Connection lost');
        expect(dialog.textContent).not.toContain('Running');
        expect(dialog.textContent).not.toContain('48000 Hz');
        expect(dialog.textContent).not.toContain('No active native stream');
    });
});

test.each([['denied', 'Access denied'], ['ownedElsewhere', 'In use elsewhere'], ['unavailable', 'Unavailable'],
    ['disabled', 'Disabled'], ['starting', 'Starting'], ['failed', 'Failed']])('native dialog describes %s without controls', async (state, label) => {
    await withDialog(async ({ show }) => {
        const dialog = await show({ ...running, state });
        expect(dialog.querySelector('[role="status"]').textContent).toContain(label);
        expect(dialog.querySelectorAll('button')).toHaveLength(1);
        expect(dialog.querySelectorAll('input,select')).toHaveLength(0);
    });
});

test('native dialog treats unsupported state names as unavailable', async () => {
    await withDialog(async ({ show }) => {
        const dialog = await show({ state: 'toString' });
        expect(dialog.textContent).toContain('Status unavailable');
    });
});

test('native dialog supports older engines and traps focus until dismissed', async () => {
    await withDialog(async ({ show, onClose }) => {
        const dialog = await show(null);
        expect(dialog.textContent).toContain('Status unavailable');
        const button = dialog.querySelector('button');
        expect(document.activeElement).toBe(button);
        for (const shiftKey of [false, true]) {
            const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
            await act(async () => document.dispatchEvent(event));
            expect(event.defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(button);
        }
        await act(async () => Simulate.click(button));
        expect(onClose).toHaveBeenCalledTimes(1);
        await act(async () => Simulate.mouseDown(dialog.parentElement, { target: dialog.parentElement }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});

test('virtual sound card can be enabled from the dialog and reports attach errors', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const cardClient = {
        get: jest.fn().mockResolvedValue({ enabled: false, state: 'disabled', error: '' }),
        subscribe: () => () => {},
        setEnabled: jest.fn().mockResolvedValue({ enabled: true, state: 'failed', error: 'usbip-win2 is not installed' })
    };
    try {
        await act(async () => root.render(<NativeAudioDialog status={running} connected onClose={() => {}} cardClient={cardClient} />));
        const dialog = document.querySelector('[aria-label="TimoxVasio virtual sound card"]');
        expect(dialog.textContent).toContain('Off');
        expect(dialog.textContent).not.toContain('Activation is not available');
        const toggle = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Enable the card');
        await act(async () => Simulate.click(toggle));
        expect(cardClient.setEnabled).toHaveBeenCalledWith(true);
        expect(dialog.textContent).toContain('Failed');
        expect(dialog.textContent).toContain('usbip-win2 is not installed');
        expect([...dialog.querySelectorAll('button')].some(button => button.textContent === 'Disable the card')).toBe(true);
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('virtual sound card state follows the engine events while the dialog stays open', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let announce;
    const unsubscribe = jest.fn();
    const cardClient = {
        get: jest.fn().mockResolvedValue({ enabled: true, state: 'starting', error: '' }),
        subscribe: jest.fn(listener => { announce = listener; return unsubscribe; }),
        setEnabled: jest.fn()
    };
    try {
        await act(async () => root.render(<NativeAudioDialog status={running} connected onClose={() => {}} cardClient={cardClient} />));
        expect(container.ownerDocument.body.textContent).toContain('Connecting to Windows');
        await act(async () => announce({ enabled: true, state: 'attached', error: null }));
        expect(cardClient.get).toHaveBeenCalledTimes(1);
        expect(container.ownerDocument.body.textContent).toContain('Connected to Windows');
    } finally { await act(async () => root.unmount()); container.remove(); }
    expect(unsubscribe).toHaveBeenCalledTimes(1);
});
