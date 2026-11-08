import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import Ssl12Workspace from './Ssl12Workspace';

const initialState = {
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
    analogInputLevelLastSentDb: [0, 0, 0, 0],
    analogInputSendsLastSentDb: Array.from({ length: 4 }, () => [0, 0, 0, 0]),
    busMasterLevels: ['monitor', 'line34', 'headphoneA', 'headphoneB']
        .map(bus => ({ bus, lastSentDb: 0 })),
    userButtonAssignmentsLastSent: [null, null, null],
    error: null
};

test('SSL 12 workspace groups fader controls by section and sends output fader changes', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const httpRequest = jest.fn(async (method, path, body) => ({
        status: method === 'GET' ? 200 : 202,
        body: { ...initialState, ioMode: false }
    }));
    window.vasio = { httpRequest };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));

        expect(httpRequest).toHaveBeenCalledWith('GET', '/api/v1/devices/ssl12');
        expect(container.querySelectorAll('#ssl12-routing-panel-inputs input[type="range"]')).toHaveLength(4);
        expect(container.querySelector('#ssl12-routing-panel-outputs').hidden).toBe(true);

        const outputsTab = container.querySelector('#ssl12-routing-tab-outputs');
        await act(async () => Simulate.click(outputsTab));
        expect(container.querySelector('#ssl12-routing-panel-inputs').hidden).toBe(true);
        expect(container.querySelector('#ssl12-routing-panel-outputs').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-headphones').hidden).toBe(true);

        const outputFader = container.querySelector('#ssl12-routing-panel-outputs input[type="range"]');
        await act(async () => Simulate.change(outputFader, { target: { value: '3' } }));
        await act(async () => Simulate.pointerUp(outputFader));
        expect(httpRequest).toHaveBeenCalledWith('PUT', '/api/v1/devices/ssl12',
            { bus: 'monitor', valueDb: 3 });

        const headphonesTab = container.querySelector('#ssl12-routing-tab-headphones');
        await act(async () => Simulate.click(headphonesTab));
        expect(container.querySelector('#ssl12-routing-panel-headphones').hidden).toBe(false);
        expect(container.querySelector('#ssl12-routing-panel-headphones').textContent).toContain('Headphones A');
        expect(container.querySelector('#ssl12-routing-panel-headphones').textContent).toContain('Headphones B');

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

test('blocks mixer faders while I/O Mode bypasses the SSL mixer', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const previousVasio = window.vasio;
    const httpRequest = jest.fn(async () => ({ status: 200, body: initialState }));
    window.vasio = { httpRequest };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<Ssl12Workspace />));
        expect(container.textContent).toContain('I/O Mode bypasses the SSL 12 mixer');
        expect(container.querySelectorAll('.ssl12-fader input[type="range"]:disabled').length).toBeGreaterThan(0);
        expect(httpRequest).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        if (previousVasio === undefined) delete window.vasio;
        else window.vasio = previousVasio;
    }
});
