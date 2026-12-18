import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole } from '@testing-library/dom';
import ClockDiagnostics from './ClockDiagnostics';

test('clock charts opt in, align audio reports with readings and stop polling', async () => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    const root = createRoot(container);
    let emit;
    const stop = jest.fn();
    const midi = { ports: [], configuration: { bridge: { ports: [] }, routes: [{ source: 'a', destination: 'b' }] }, engineClock: {} };
    const trace = { ports: ['a', 'b'], cursor: 0, missed: 0, samples: [] };
    const api = {
        observeMidi: async () => midi,
        subscribeEvents: fn => { emit = fn; return stop; },
        clockTrace: jest.fn(async () => ({ ...midi, clockTrace: { ...trace } }))
    };
    const click = name => act(async () => getByRole(container, 'button', { name }).click());
    try {
        await act(async () => root.render(<ClockDiagnostics api={api} />));
        expect(api.clockTrace).not.toHaveBeenCalled();
        await click('Start measurement');
        emit({ event: 'audio.performance', payload: { bufferHealth: { callbackCount: 1, delayedStartCount: 2, processingOverrunCount: 1 } } });
        trace.cursor = 3;
        trace.samples = ['1000', '2000', '5000'].map(eventNs => ({ source: 0, destination: 1, eventNs, accepted: true }));
        await act(async () => jest.advanceTimersByTime(500));
        expect(container.textContent).toContain('3 accepted F8');
        expect(container.textContent).toContain('2.0 µs');
        expect(container.textContent).toContain('3 events');
        await click('Stop measurement');
        await act(async () => jest.advanceTimersByTime(1500));
        expect(api.clockTrace).toHaveBeenCalledTimes(2);
        expect(stop).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => root.unmount());
        jest.useRealTimers();
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
