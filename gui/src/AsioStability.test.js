import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import { advance, summarizeTail, snapshot, startTest, StabilityPanel, useStability } from './AsioStability';

function fixture(frames = 256, sync = true, count = 2, ticks = 1) {
    const clients = ['Renoise', 'Mixxx', 'Traktor', 'Deck'].slice(0, count).map((processName, i) => ({
        pid: i + 1, processStart: '42', processName, activity: {
            state: 'running', callbackCount: ticks,
            syncTurns: { active: sync, epoch: 5, ready: sync ? ticks : 0, missedInputs: 0,
                missedOutputs: 0, noEntryObserved: 0, enteredWithoutReturn: 0, observedLate: 0, invalidated: 0 }
        }
    }));
    return { engine: { clockSource: { kind: 'asio' }, physicalDriverId: 'ssl', sampleRate: 48000,
        state: 'running', bufferFrames: frames, asioSyncRequested: sync },
    virtualDrivers: [{ clients }], routes: clients.map(c => ({
        sourceEndpointId: 'virtual:TimoxVasio:' + c.pid + '@42:output:1', destinationEndpointId: 'physical:ssl:output:1'
    })) };
}

test('rejects fallback and stops on restart, route changes, gaps or reset counters', () => {
    const run = startTest(snapshot(fixture(), 0));
    expect(() => startTest(snapshot(fixture(256, false, 1)))).toThrow(/synchrone/);
    const s = fixture();
    s.virtualDrivers[0].clients[0].activity.syncTurns.active = false;
    expect(advance(run, snapshot(s, 1000)).status).toBe('Incomplet');
    expect(advance(run, snapshot(fixture(), 6000)).status).toBe('Incomplet');
    expect(advance(run, snapshot(fixture(128), 1000)).status).toBe('Incomplet');
    const changed = fixture();
    changed.virtualDrivers[0].clients[0].activity.syncTurns.epoch++;
    expect(advance(run, snapshot(changed, 1000)).status).toBe('Incomplet');
    const muted = fixture();
    muted.routes[1].mute = true;
    expect(advance(run, snapshot(muted, 1000)).status).toBe('Incomplet');
    expect(advance(run, snapshot(fixture(256, true, 2, 0), 1000)).status).toBe('Incomplet');
});
test('keeps losses for the correct host', () => {
    const run = startTest(snapshot(fixture(), 0));
    const s = fixture(256, true, 2, 189);
    s.virtualDrivers[0].clients[1].activity.syncTurns.missedOutputs++;
    const next = advance(run, snapshot(s, 1000));
    expect(next.incidents).toBe(true);
    expect(next.rows.map(c => c.missedOutputs)).toEqual([0, 1]);
});
test('counts the first health window exactly once, including during an unstable read', () => {
    const run = startTest(snapshot(fixture(), 0));
    const s = fixture(256, true, 2, 189);
    s.bufferHealth = { windowEndMs: 12000, processingOverrunCount: 2 };
    const unstable = s.virtualDrivers[0].clients[0].activity;
    unstable.stable = false;
    unstable.callbackCount = null;
    const retry = advance(run, snapshot(s, 1000));
    expect(retry).toMatchObject({ status: 'En cours', skippedReads: 1, windowsOverrun: 1, incidents: true });
    expect(retry.last).toBe(run.base);
    expect(advance(retry, snapshot(s, 5100)).status).toBe('Incomplet');
    const recovered = fixture(256, true, 2, 376);
    recovered.bufferHealth = s.bufferHealth;
    const next = advance(retry, snapshot(recovered, 2000));
    expect(next.windowsOverrun).toBe(1);
    expect(next.intervals[0].clients[0].callbackCount).toBe(375);
    s.routes[1].mute = true;
    expect(advance(retry, snapshot(s, 2000)).status).toBe('Incomplet');
});

test('export intervals separate deadlines and host crossings without duplicating losses', () => {
    function sample(t, missed) {
        const s = fixture(256, true, 2, 1 + t * 188);
        Object.assign(s.virtualDrivers[0].clients[0].activity.syncTurns, {
            missedOutputs: missed, shortenedTurns: 40*t, deadlineTurns: 188*t,
            phases: { host: { ticks: 110*t, samples: 188*t, crossed: missed } }
        });
        return snapshot(s, t * 1000);
    }
    const run = startTest(sample(0, 7));
    const report = advance(advance(run, sample(1, 10)), sample(2, 10));
    expect(report.intervals.map(x => x.clients[0].missedOutputs)).toEqual([3, 0]);
    expect(report.intervals[0].clients[0]).toMatchObject({ hostCrossed: 3, shortenedTurns: 40, hostTicks: 110 });
    expect(report.intervals[1].clients[1].missedOutputs).toBe(0);
    expect(report.rows[0].missedOutputs).toBe(3);
});

test('solo synchronous measurement ignores pre-test peaks and rejects lost observations', () => {
    const base = snapshot(fixture(256, true, 1), 0);
    let run = startTest(base);
    for (let i = 1; i <= 65; ++i) {
        const state = fixture(256, true, 1, 1 + Math.round(i * 48000 / 256));
        if (!(i % 5)) state.bufferHealth = { windowEndMs: i * 1000, windowDurationMs: 5000,
            bufferFrames: 256, sampleRate: 48000, callbackCount: 938, syncTail: {
                samples: 938, dropped: 0, meanMixNs: 10, meanOutputNs: 20, meanTailNs: 35,
                worstMixNs: 25, worstOutputNs: 40, worstTailNs: i === 5 ? 500 : 60, minFullWaitSlackNs: -i } };
        run = advance(run, snapshot(state, i * 1000));
    }
    expect(run.status).toMatch(/^Terminé/);
    expect(summarizeTail(run)).toMatchObject({ complete: true, coveredMs: 60000,
        meanTailNs: 35, worstTailNs: 60, minFullWaitSlackNs: -65 });
    run.intervals[9].health.syncTail.dropped++;
    expect(summarizeTail(run).complete).toBe(false);
    delete run.intervals[9].health;
    expect(summarizeTail(run).complete).toBe(false);
});

test('only a click starts polling, idle hosts need no cables and leaving Diagnostic stops the run', async () => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    let state = fixture(256, true, 0);
    window.vasio = { getState: jest.fn(async () => state) };
    function View({ visible = true }) {
        return <StabilityPanel model={useStability(visible, state)} />;
    }
    try {
        await act(async () => root.render(<View />));
        const click = async () => act(async () => { fireEvent.click(screen.getByText(/Mesurer le mixage/)); });
        expect(window.vasio.getState).not.toHaveBeenCalled();
        await click();
        expect(screen.getByRole('alert').textContent).toMatch(/application ASIO/);
        state = fixture();
        state.routes = [];
        state.virtualDrivers[0].clients[1].activity = { state: 'stopped' };
        state.virtualDrivers[0].clients[0].activity.syncTurns.active = false;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(window.vasio.getState).toHaveBeenCalledTimes(1);
        await click();
        expect(screen.getByRole('alert').textContent).toMatch(/fonctionne en asynchrone/);
        state.virtualDrivers[0].clients[0].activity.syncTurns.active = true;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(window.vasio.getState).toHaveBeenCalledTimes(2);
        await click();
        expect(screen.getByText(/Fin dans 65/)).toBeTruthy();
        state.virtualDrivers[0].clients[0].activity.callbackCount += 188;
        state.virtualDrivers[0].clients[0].activity.syncTurns.ready += 188;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(screen.getByText('188')).toBeTruthy();
        expect(screen.queryByText('Mixxx')).toBeNull();
        await act(async () => root.render(<View visible={false} />));
        await act(async () => { jest.advanceTimersByTime(5000); });
        expect(window.vasio.getState).toHaveBeenCalledTimes(4);
        await act(async () => root.render(<View />));
        expect(screen.getByText(/Onglet Diagnostic fermé/)).toBeTruthy();
    } finally {
        act(() => root.unmount());
        document.body.replaceChildren();
        delete window.vasio;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        jest.useRealTimers();
    }
});

test('changing mode refreshes the session once without starting a measurement', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    const refresh = jest.fn();
    window.vasio = { getState: jest.fn(), setAsioSync: jest.fn() };
    function View() {
        return <StabilityPanel model={useStability(true, fixture(256, false, 0), refresh)} />;
    }
    try {
        await act(async () => root.render(<View />));
        await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'sync' } }); });
        expect(window.vasio.setAsioSync).toHaveBeenCalledWith(true);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(window.vasio.getState).not.toHaveBeenCalled();
        expect(screen.queryByText(/Mixxx|30 min|5 min|Annuler l’attente/)).toBeNull();
    } finally {
        act(() => root.unmount());
        document.body.replaceChildren();
        delete window.vasio;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
