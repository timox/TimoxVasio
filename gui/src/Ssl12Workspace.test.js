import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import Ssl12Workspace from './Ssl12Workspace';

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

const buttonNamed = (container, label) => [...container.querySelectorAll('button')].find(button => button.textContent === label);
const checkSsl360 = container => act(async () => buttonNamed(container, 'Check for SSL 360° processes').click());

test('checks for SSL 360 processes before offering a process stop or either control mode', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const processes = ['SSL360Gui.exe', 'SSL360Core.exe'];
    const stopSsl360Processes = jest.fn().mockResolvedValueOnce({ canceled: true, processes })
        .mockResolvedValueOnce({ canceled: false, processes: ['SSL360Core.exe'] })
        .mockResolvedValueOnce({ canceled: false, processes: [] });
    const startSsl360Processes = jest.fn().mockResolvedValue({ canceled: false, started: true, processes });
    window.vasio = {
        ssl12Request: jest.fn().mockResolvedValue({ status: 200, body: { ...initialState, enabled: false } }),
        getSsl360Processes: jest.fn().mockResolvedValue(processes),
        stopSsl360Processes, startSsl360Processes
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        const band = container.querySelector('[aria-label="SSL 12 Direct Control"]');
        expect(buttonNamed(band, 'Enable SSL 12 Direct Control').disabled).toBe(true);
        expect(buttonNamed(band, 'Start SSL 360°')).toBeUndefined();
        expect(window.vasio.getSsl360Processes).not.toHaveBeenCalled();
        expect(window.vasio.ssl12Request).not.toHaveBeenCalled();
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
    window.vasio = { ssl12Request: httpRequest, getSsl360Processes: jest.fn().mockResolvedValue([]) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        await checkSsl360(container);

        expect(httpRequest).toHaveBeenCalledWith('GET');
        expect(container.textContent).not.toContain('I/O Mode');
        expect(container.querySelectorAll('#ssl12-routing-panel-inputs input[type="range"]')).toHaveLength(4);
        expect(container.querySelector('#ssl12-routing-panel-outputs').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-inputs').hidden).toBe(true);

        const inputsTab = container.querySelector('#ssl12-routing-tab-inputs');
        await act(async () => Simulate.click(inputsTab));
        expect(container.querySelector('#ssl12-routing-panel-inputs').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-outputs').hidden).toBe(true);
        const outputsTab = container.querySelector('#ssl12-routing-tab-outputs');
        await act(async () => Simulate.click(outputsTab));
        expect(container.querySelector('#ssl12-routing-panel-inputs').hidden).toBe(true);
        expect(container.querySelector('#ssl12-routing-panel-outputs').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-headphones').hidden).toBe(true);
        const inputSends = container.querySelector('#ssl12-routing-panel-outputs [aria-label="Mixer auxiliary sends"]');
        expect(inputSends.querySelectorAll('.ssl12-send-fader')).toHaveLength(24);
        expect(Array.from(inputSends.querySelectorAll('.ssl12-send-fader'))
            .every(fader => !fader.textContent.includes('Monitor'))).toBe(true);
        expect(inputSends.textContent).toContain('Line 3–4');
        expect(inputSends.textContent).toContain('Headphones A');
        expect(inputSends.textContent).toContain('Headphones B');

        const mixerSection = container.querySelector('#ssl12-main-mixer-title').closest('section');
        const directMonitor = [...mixerSection.querySelectorAll('button')]
            .find(button => button.textContent === 'Direct to Monitor');
        expect(directMonitor.getAttribute('aria-pressed')).toBe('true');
        await act(async () => Simulate.click(directMonitor));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { directRoute: { strip: 5, enabled: false } });

        const firstSend = inputSends.querySelector('.ssl12-send-fader input[type="range"]');
        await act(async () => Simulate.change(firstSend, { target: { value: '-6' } }));
        await act(async () => Simulate.pointerUp(firstSend));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { strip: 1, bus: 'line34', valueDb: -6 });

        const outputFader = container.querySelector('#ssl12-bus-master-title').closest('section').querySelector('input[type="range"]');
        await act(async () => Simulate.change(outputFader, { target: { value: '3' } }));
        await act(async () => Simulate.pointerUp(outputFader));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { bus: 'monitor', valueDb: 3 });

        const loopback = container.querySelector('#ssl12-loopback-title').closest('section');
        const loopbackSelect = loopback.querySelector('select');
        expect([...loopbackSelect.options].map(option => option.value)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']);
        await act(async () => Simulate.change(loopbackSelect, { target: { value: '8' } }));
        await act(async () => Simulate.click([...loopback.querySelectorAll('button')].find(button => button.textContent === 'Set source')));
        expect(httpRequest).toHaveBeenCalledWith('PUT', { loopbackSource: 8 });

        const firstStrip = mixerSection
            .querySelector('.ssl12-preamp-channel');
        await act(async () => Simulate.click(firstStrip.querySelector('button')));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { strip: 1, faderDb: 0, pan: 0, mute: true, solo: false });

        const headphonesTab = container.querySelector('#ssl12-routing-tab-headphones');
        await act(async () => Simulate.click(headphonesTab));
        expect(container.querySelector('#ssl12-routing-panel-headphones').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-headphones').textContent).toContain('Headphones A');
        expect(container.querySelector('#ssl12-routing-panel-headphones').textContent).toContain('Headphones B');
        const headphoneModes = container.querySelector('#ssl12-routing-panel-headphones');
        const monoButton = [...headphoneModes.querySelectorAll('button')]
            .find(button => button.querySelector('span')?.textContent === 'Mono');
        await act(async () => Simulate.click(monoButton));
        expect(httpRequest).toHaveBeenCalledWith('PUT',
            { bus: 'headphoneA', mode: 'mono', value: true });

        await act(async () => Simulate.click(outputsTab));
        expect(container.querySelector('[aria-label="CUT button assignment"]')).not.toBeNull();
        expect(container.querySelector('[aria-label="ALT button assignment"]')).not.toBeNull();
        expect(container.querySelector('[aria-label="TALK button assignment"]')).not.toBeNull();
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
    window.vasio = { ssl12Request: httpRequest, getSsl360Processes: jest.fn().mockResolvedValue([]) };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        await checkSsl360(container);
        expect(container.querySelector('#ssl12-device-status-title').textContent).toBe('Device status');
        expect(container.textContent).toContain('S12-TEST');
        expect(container.textContent).not.toContain('I/O Mode');
        expect(container.querySelectorAll('.ssl12-fader input[type="range"]:disabled')).toHaveLength(0);
        const inputMix = container.querySelector('#ssl12-routing-panel-inputs .ssl12-fader input[type="range"]');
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
    window.vasio = { ssl12Request: httpRequest, getSsl360Processes: jest.fn().mockResolvedValue([]) };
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
        expect(buttonNamed(container, 'Start SSL 360°')).toBeUndefined();
        await act(async () => buttonNamed(container, 'Disable SSL 12 Direct Control').click());
        expect(httpRequest).toHaveBeenCalledWith('PUT', { enabled: false });
        expect(buttonNamed(container, 'Start SSL 360°').disabled).toBe(false);
        expect(container.querySelector('#ssl12-device-status-title')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousVasio === undefined) delete window.vasio;
        else window.vasio = previousVasio;
    }
});
