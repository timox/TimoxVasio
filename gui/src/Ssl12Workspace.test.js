import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { getByRole, queryByRole, within } from '@testing-library/dom';
import Ssl12Workspace from './Ssl12Workspace';

const bridgeFromRequests = request => ({
    getSsl12State: () => request('GET'),
    setSsl12Enabled: enabled => request('PUT', { enabled }),
    updateSsl12Controls: changes => request('PUT', changes)
});

const initialState = {
    enabled: true,
    available: true,
    serial: 'S12-TEST',
    actualSampleRateHz: 48000,
    ioMode: true,
    statusNotification: { observationCount: 0, fieldChangeCounts: {}, recentObservations: [] },
    preamps: [1, 2, 3, 4].map(channel => ({ channel, phantom: false, highPass: false,
        lineInstrument: false, polarity: false })),
    meters: { analogInputsDbfs: [null, null, null, null], line34Dbfs: [null, null],
        headphoneADbfs: [null, null], headphoneBDbfs: [null, null], monitorDbfs: [null, null] },
    monitoring: { phaseInvertLeft: false, mono: false, dim: false, cut: false,
        alt: false, altSpeakerEnabled: false },
    headphoneBusModes: ['headphoneA', 'headphoneB'].map(bus => ({ bus,
        monoLastSent: null, cutLastSent: null, followMixLastSent: null })),
    pendingHeadphoneBusMode: null,
    mixerStrips: Array.from({ length: 8 }, () => ({ faderDb: 0, pan: 0, mute: false, solo: false })),
    mixerMatrixLastSent: Array(16).fill(null),
    pendingMixerStrip: null,
    mixerStripSends: Array.from({ length: 8 }, () => [null, null, null]),
    mixerStripSendsLastSentDb: Array.from({ length: 8 }, () => [null, null, null]),
    pendingMixerStripSend: null,
    analogInputLevelLastSentDb: [0, 0, 0, 0],
    analogInputSendsLastSentDb: Array.from({ length: 4 }, () => [0, 0, 0]),
    busMasterLevels: ['monitor', 'line34', 'headphoneA', 'headphoneB']
        .map(bus => ({ bus, lastSentDb: 0 })),
    userButtonAssignmentsLastSent: [null, null, null],
    error: null
};

const buttonNamed = (container, name) => queryByRole(container, 'button', { name });
const checkSsl360 = container => act(async () => buttonNamed(container, 'Check for SSL 360° processes').click());
const tabNamed = (container, name) => getByRole(container, 'tab', { name });
const panelFor = (container, name) => document.getElementById(tabNamed(container, name).getAttribute('aria-controls'));

test('checks for SSL 360 processes before offering a process stop or either control mode', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const processes = ['SSL360Gui.exe', 'SSL360Core.exe'];
    const stopSsl360Processes = jest.fn().mockResolvedValueOnce({ canceled: true, processes })
        .mockResolvedValueOnce({ canceled: false, processes: ['SSL360Core.exe'] })
        .mockResolvedValueOnce({ canceled: false, processes: [] });
    const startSsl360Processes = jest.fn().mockResolvedValue({ canceled: false, started: true, processes });
    window.vasio = {
        getSsl12State: jest.fn().mockResolvedValue({ status: 200, body: { ...initialState, enabled: false } }),
        getSsl360Processes: jest.fn().mockResolvedValue(processes),
        stopSsl360Processes, startSsl360Processes
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        const band = getByRole(container, 'region', { name: 'SSL 12 Direct Control' });
        expect(buttonNamed(band, 'Enable SSL 12 Direct Control').disabled).toBe(true);
        expect(buttonNamed(band, 'Start SSL 360°')).toBeNull();
        expect(window.vasio.getSsl360Processes).not.toHaveBeenCalled();
        expect(window.vasio.getSsl12State).not.toHaveBeenCalled();
        await checkSsl360(band);
        expect(band.textContent).toContain('SSL360Gui.exe, SSL360Core.exe');
        expect(buttonNamed(band, 'Enable SSL 12 Direct Control').disabled).toBe(true);
        expect(stopSsl360Processes).not.toHaveBeenCalled();
        const stop = buttonNamed(band, 'Stop SSL 360°…');
        await act(async () => stop.click());
        expect(band.textContent).toContain('SSL360Gui.exe, SSL360Core.exe');
        await act(async () => stop.click());
        expect(band.textContent).toContain('Still running: SSL360Core.exe');
        await act(async () => stop.click());
        expect(buttonNamed(band, 'Enable SSL 12 Direct Control').disabled).toBe(false);
        await act(async () => buttonNamed(band, 'Start SSL 360°').click());
        expect(startSsl360Processes).toHaveBeenCalledTimes(1);
        expect(buttonNamed(band, 'Enable SSL 12 Direct Control').disabled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        window.vasio = previousVasio;
    }
});

test('SSL 12 workspace groups fader controls by section and sends output fader changes', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const httpRequest = jest.fn(async (method, body) => ({
        status: method === 'GET' ? 200 : 202,
        body: { ...initialState, ioMode: false }
    }));
    window.vasio = { ...bridgeFromRequests(httpRequest), getSsl360Processes: jest.fn().mockResolvedValue([]) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        await checkSsl360(container);

        expect(httpRequest).toHaveBeenCalledWith('GET');
        expect(container.textContent).not.toContain('I/O Mode');
        expect(within(panelFor(container, 'Inputs')).getAllByRole('slider', { hidden: true })).toHaveLength(4);
        expect(panelFor(container, 'Outputs').hidden).toBe(false);
        expect(panelFor(container, 'Inputs').hidden).toBe(true);

        const inputsTab = tabNamed(container, 'Inputs');
        await act(async () => Simulate.click(inputsTab));
        expect(panelFor(container, 'Inputs').hidden).toBe(false);
        expect(panelFor(container, 'Outputs').hidden).toBe(true);
        const outputsTab = tabNamed(container, 'Outputs');
        await act(async () => Simulate.click(outputsTab));
        expect(panelFor(container, 'Inputs').hidden).toBe(true);
        expect(panelFor(container, 'Outputs').hidden).toBe(false);
        expect(panelFor(container, 'Headphones A/B').hidden).toBe(true);
        const inputSends = getByRole(container, 'region', { name: 'Mixer auxiliary sends' });
        const sendFaders = within(inputSends).getAllByRole('slider');
        expect(sendFaders).toHaveLength(24);
        expect(within(inputSends).queryAllByRole('slider', { name: /Monitor/ })).toHaveLength(0);
        expect(inputSends.textContent).toContain('Line 3–4');
        expect(inputSends.textContent).toContain('Headphones A');
        expect(inputSends.textContent).toContain('Headphones B');

        const mixer = within(getByRole(container, 'region', { name: 'Main mixer' }));
        const directMonitor = mixer.getByRole('button', { name: 'Direct to Monitor' });
        expect(directMonitor.getAttribute('aria-pressed')).toBe('true');
        await act(async () => Simulate.click(directMonitor));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { directRoute: { strip: 5, enabled: false } });

        const firstSend = within(within(inputSends).getByRole('article', { name: 'Input 1' }))
            .getByRole('slider', { name: 'Line 3–4 level' });
        await act(async () => Simulate.change(firstSend, { target: { value: '-6' } }));
        await act(async () => Simulate.pointerUp(firstSend));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { strip: 1, bus: 'line34', valueDb: -6 });

        const outputFader = getByRole(container, 'slider', { name: 'Monitor master level' });
        await act(async () => Simulate.change(outputFader, { target: { value: '3' } }));
        await act(async () => Simulate.pointerUp(outputFader));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { bus: 'monitor', valueDb: 3 });

        const loopback = within(getByRole(container, 'region', { name: 'Loopback source' }));
        const loopbackSelect = loopback.getByRole('combobox', { name: 'Source to send' });
        expect([...loopbackSelect.options].map(option => option.value)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']);
        await act(async () => Simulate.change(loopbackSelect, { target: { value: '8' } }));
        await act(async () => Simulate.click(loopback.getByRole('button', { name: 'Set source' })));
        expect(httpRequest).toHaveBeenCalledWith('PUT', { loopbackSource: 8 });

        const firstStrip = within(mixer.getByRole('article', { name: 'Input 1' }));
        await act(async () => Simulate.click(firstStrip.getByRole('button', { name: 'Mute' })));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { strip: 1, faderDb: 0, pan: 0, mute: true, solo: false });

        const headphonesTab = tabNamed(container, 'Headphones A/B');
        await act(async () => Simulate.click(headphonesTab));
        const headphoneModes = within(getByRole(container, 'tabpanel', { name: 'Headphones A/B' }));
        expect(headphoneModes.getByRole('heading', { name: 'Headphones A' })).toBeTruthy();
        expect(headphoneModes.getByRole('heading', { name: 'Headphones B' })).toBeTruthy();
        const headphonesA = within(headphoneModes.getByRole('article', { name: 'Headphones A' }));
        const monoButton = headphonesA.getByRole('button', { name: /^Mono/ });
        await act(async () => Simulate.click(monoButton));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { bus: 'headphoneA', mode: 'mono', value: true });

        await act(async () => Simulate.click(outputsTab));
        for (const name of ['CUT', 'ALT', 'TALK']) {
            expect(getByRole(container, 'combobox', { name: `${name} button assignment` })).toBeTruthy();
        }
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousVasio === undefined) delete window.vasio;
        else window.vasio = previousVasio;
    }
});

test('shows device status and mixer controls without exposing the reported I/O mode', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const httpRequest = jest.fn(async method => ({ status: method === 'GET' ? 200 : 202,
        body: { ...initialState, pendingIoMode: false } }));
    window.vasio = { ...bridgeFromRequests(httpRequest), getSsl360Processes: jest.fn().mockResolvedValue([]) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        await checkSsl360(container);
        expect(getByRole(container, 'heading', { name: 'Device status' })).toBeTruthy();
        expect(container.textContent).toContain('S12-TEST');
        expect(container.textContent).not.toContain('I/O Mode');
        expect(within(container).getAllByRole('slider', { hidden: true }).filter(slider => slider.disabled)).toHaveLength(0);
        await act(async () => Simulate.click(tabNamed(container, 'Inputs')));
        const input = within(getByRole(container, 'article', { name: 'Input 1' }));
        const inputMix = input.getByRole('slider', { name: 'Input mix level' });
        await act(async () => Simulate.change(inputMix, { target: { value: '-6' } }));
        await act(async () => Simulate.pointerUp(inputMix));
        expect(httpRequest).toHaveBeenCalledWith('PUT', expect.objectContaining({ strip: 1, faderDb: -6 }));
        expect(httpRequest).toHaveBeenCalledTimes(3);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousVasio === undefined) delete window.vasio;
        else window.vasio = previousVasio;
    }
});

test('keeps the SSL 12 module disabled until explicitly enabled', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const disabledState = { ...initialState, enabled: false, available: false, error: null };
    let enabled = false;
    const httpRequest = jest.fn(async (method, body) => {
        if (method === 'GET') return { status: 200, body: { ...disabledState, enabled } };
        enabled = body.enabled;
        return { status: 202, body: { ...disabledState, enabled } };
    });
    window.vasio = { ...bridgeFromRequests(httpRequest), getSsl360Processes: jest.fn().mockResolvedValue([]) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        expect(httpRequest).not.toHaveBeenCalled();
        await checkSsl360(container);
        const enable = buttonNamed(container, 'Enable SSL 12 Direct Control');
        expect(enable.disabled).toBe(false);
        expect(buttonNamed(container, 'Start SSL 360°').disabled).toBe(false);
        await act(async () => enable.click());
        expect(httpRequest).toHaveBeenCalledWith('PUT', { enabled: true });
        expect(buttonNamed(container, 'Start SSL 360°')).toBeNull();
        await act(async () => buttonNamed(container, 'Disable SSL 12 Direct Control').click());
        expect(httpRequest).toHaveBeenCalledWith('PUT', { enabled: false });
        expect(buttonNamed(container, 'Start SSL 360°').disabled).toBe(false);
        expect(queryByRole(container, 'heading', { name: 'Device status' })).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousVasio === undefined) delete window.vasio;
        else window.vasio = previousVasio;
    }
});
