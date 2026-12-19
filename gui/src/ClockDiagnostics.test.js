import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole } from '@testing-library/dom';
import ClockDiagnostics from './ClockDiagnostics';

test('clock charts opt in, align audio reports with readings and stop polling', async () => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    const root = createRoot(container);
    let emit, push;
    const stop = jest.fn();
    const midi = { ports: [], configuration: { bridge: { ports: [] }, routes: [{ id: 'one', source: 'a', destination: 'b' }] }, engineClock: {} };
    const trace = { ports: ['a', 'b'], cursor: 0, missed: 0, samples: [] };
    const api = {
        observeMidi: async () => midi,
        subscribeEvents: fn => { emit = fn; return stop; },
        watchMidi: jest.fn((kind, input1, receive) => {
            push = () => receive({ ...midi, clockTrace: { ...trace } });
            push();
            return () => { push = null; };
        })
    };
    const click = name => act(async () => getByRole(container, 'button', { name }).click());
    try {
        await act(async () => root.render(<ClockDiagnostics api={api} />));
        expect(api.watchMidi).not.toHaveBeenCalled();
        await click('Start measurement');
        const report = windowEndMs => emit({ event: 'audio.performance', payload: { bufferHealth: { windowEndMs, callbackCount: 1, delayedStartCount: 2, processingOverrunCount: 1 } } });
        report(5000);
        trace.cursor = 3;
        trace.samples = ['1000', '2000', '5000'].map(eventNs => ({ routeId: 'one', source: 0, destination: 1, eventNs, dispatchNs: 28500, sendDurationNs: 10000000, accepted: true }));
        await act(async () => { jest.advanceTimersByTime(500); push(); });
        expect(container.textContent).toContain('28.5 µs');
        expect(container.textContent).toContain('3 accepted F8');
        expect(container.textContent).toContain('2.0 µs');
        expect(container.textContent).toContain('3 events');
        trace.samples = [];
        report(5000);
        await act(async () => { jest.advanceTimersByTime(500); push(); });
        expect(container.textContent).toContain('2 delayed starts');
        report(10000);
        await act(async () => { jest.advanceTimersByTime(500); push(); });
        expect(container.textContent).toContain('4 delayed starts');
        await click('Stop measurement');
        await act(async () => jest.advanceTimersByTime(1500));
        expect(api.watchMidi).toHaveBeenCalledTimes(1);
        expect(push).toBeNull();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('10000.0 µs');
        await click('Save local reference');
        await act(async () => root.render(null));
        await act(async () => root.render(<ClockDiagnostics api={api} />));
        expect(container.textContent).toContain('Start a measurement to compare');
        expect(api.watchMidi).toHaveBeenCalledTimes(1);
        expect(push).toBeNull();
        await click('Start measurement');
        await act(async () => { jest.advanceTimersByTime(500); push(); });
        expect(container.querySelector('path[stroke-dasharray]')).toBeTruthy();
        await click('Remove reference');
        expect(container.querySelector('path[stroke-dasharray]')).toBeNull();
        await act(async () => jest.advanceTimersByTime(120000));
        expect(push).toBeNull();
    } finally {
        await act(async () => root.unmount());
        jest.useRealTimers();
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
