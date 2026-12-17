import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { getByRole } from '@testing-library/dom';
import { PerformanceSessions, usePerformanceSessions } from './PerformanceSessions';

function Panel({ format }) {
    const sessions = usePerformanceSessions(true, format);
    return <PerformanceSessions sessions={sessions} stagesEnabled={false} />;
}

let container, root, listener, now;
const render = (format = '48000 Hz') => act(async () => root.render(<Panel format={format} />));
const click = name => act(async () => getByRole(container, 'button', { name }).click());
const emit = (fraction, delta = 5000) => act(async () => {
    now += delta;
    listener({ event: 'audio.performance', payload: {
        bufferHealth: { callbackCount: 10, worstBlockFraction: fraction },
        performanceMeasurements: { enabled: false, window: { clients: [{}], physical: {
            routing: { samples: 1, worstNs: 123000 }
        } } }
    } });
});

beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    now = 100000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    window.vasio = { subscribeEvents: jest.fn(cb => { listener = cb; return () => { listener = null; }; }) };
    container = document.createElement('div');
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    delete window.vasio;
    localStorage.clear();
    jest.restoreAllMocks();
});

test('recording is opt-in, preserves gaps and compares saved sessions with common axes', async () => {
    await render();
    expect(window.vasio.subscribeEvents).not.toHaveBeenCalled();
    await click('Record A');
    await emit(0.7);
    await emit(1.2, 10000);
    await click('Stop recording A');
    expect(listener).toBeNull();
    await click('Record B');
    await emit(0.3);
    await click('Stop recording B');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    const charts = container.querySelectorAll('svg');
    expect(charts).toHaveLength(2);
    for (const chart of charts) {
        expect(chart.textContent).toContain('120%');
        expect(chart.textContent).toContain('15.0 s');
    }
    expect(charts[0].querySelectorAll('circle')).toHaveLength(2);
    expect(charts[0].querySelector('polyline')).toBeNull();
    const select = getByRole(container, 'combobox');
    await act(async () => {
        select.value = 'routing';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toContain('Enable Measure stages');
});

test('a format change stops capture and an empty replacement preserves the previous result', async () => {
    await render();
    await click('Record A');
    await emit(0.4);
    await render('96000 Hz');
    expect(listener).toBeNull();
    await click('Record A');
    await click('Replace A');
    await emit(null);
    await click('Stop recording A');
    expect(container.textContent).toContain('Existing sessions were kept');
    expect(container.textContent).toContain('Peak 40.0%');
    expect(container.textContent).toContain('48000 Hz');
});
