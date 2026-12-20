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

test.each([[128, true, 2], [256, true, 4], [256, false, 3]])('complete 30 minutes at %d, sync %s, %d clients', (frames, sync, count) => {
    let run = startTest(snapshot(fixture(frames, sync, count), 0));
    for (let i = 1; i <= 1800; ++i)
        run = advance(run, snapshot(fixture(frames, sync, count, 1 + Math.round(i * 48000 / frames)), i * 1000));
    expect(run.status).toMatch(/^Terminé/);
    expect(run.rows[0].callbackCount).toBe(1800 * 48000 / frames);
});
test('rejects fallback, missing routes, restart, polling gaps and reset counters', () => {
    const run = startTest(snapshot(fixture(), 0));
    const s = fixture();
    s.virtualDrivers[0].clients[0].activity.syncTurns.active = false;
    expect(snapshot(s).hint).toContain('Renoise');
    expect(advance(run, snapshot(s, 1000)).status).toBe('Incomplet');
    expect(advance(run, snapshot(fixture(), 6000)).status).toBe('Incomplet');
    expect(advance(run, snapshot(fixture(128), 1000)).status).toBe('Incomplet');
    const changed = fixture();
    changed.virtualDrivers[0].clients[0].activity.syncTurns.epoch++;
    expect(advance(run, snapshot(changed, 1000)).status).toBe('Incomplet');
    changed.routes[1].mute = true;
    expect(snapshot(changed).hint).toContain('Mixxx');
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
test('select before opening apps, then monitor across navigation without restarting', async () => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    let state = fixture(256, false, 0);
    window.vasio = { getState: jest.fn(async () => state), setAsioSync: jest.fn(async () => { state = fixture(256, true, 0); }) };
    function View({ visible }) {
        const model = useStability(visible);
        return visible ? <StabilityPanel model={model} /> : null;
    }
    try {
        await act(async () => root.render(<View visible />));
        await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'sync' } }); });
        expect(window.vasio.setAsioSync).toHaveBeenCalledWith(true);
        expect(screen.getByText(/Ouvre maintenant/)).toBeTruthy();
        state = fixture();
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(screen.getByRole('combobox').disabled).toBe(true);
        await act(async () => { fireEvent.click(screen.getByText(/Démarrer le test/)); });
        await act(async () => root.render(<View visible={false} />));
        state = fixture(256, true, 2, 189);
        await act(async () => { jest.advanceTimersByTime(1000); });
        await act(async () => root.render(<View visible />));
        expect(screen.getAllByText('188')).toHaveLength(2);
        expect(screen.queryByText(/Incident détecté/)).toBeNull();
        await act(async () => { fireEvent.click(screen.getByText(/Arrêter le test/)); });
        expect(screen.getByText(/Arrêt manuel/)).toBeTruthy();
    } finally {
        act(() => root.unmount());
        document.body.replaceChildren();
        delete window.vasio;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        jest.useRealTimers();
    }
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

test('guided Mixxx playback uses elapsed time and ends at five minutes even with losses', () => {
    const run = startTest(snapshot(fixture(), 0), true);
    expect(run.plannedMixxxActions.map(a => [a.atMs, a.action])).toEqual([
        [0, 'play'], [60000, 'stop'], [120000, 'play'], [180000, 'stop'], [240000, 'play']
    ]);
    let current = run;
    for (let i = 1; i <= 300; ++i) {
        const state = fixture(256, true, 2, 1 + Math.round(i * 48000 / 256));
        state.virtualDrivers[0].clients[0].activity.syncTurns.missedOutputs = 1;
        expect(current.status).toBe('En cours');
        current = advance(current, snapshot(state, i * 1000));
    }
    expect(current.status).toBe('Incident détecté');
    expect(current.intervals).toHaveLength(300);
});

test('guided run checks callback cadence at its own end', () => {
    let run = startTest(snapshot(fixture(), 0), true);
    for (let i = 1; i <= 300; ++i)
        run = advance(run, snapshot(fixture(256, true, 2, 1 + i * 160), i * 1000));
    expect(run.status).toBe('Incident détecté');
    expect(run.rows[0].missedOutputs).toBe(0);
});

test('solo synchronous measurement ignores pre-test peaks and rejects lost observations', () => {
    const base = snapshot(fixture(256, true, 1), 0);
    expect(base.hint).toBe('');
    expect(snapshot(fixture(256, false, 1)).hint).toBeTruthy();
    let run = startTest(base, false, true);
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

test('65 s button arms before Renoise opens, ignores idle hosts and does not require direct cables', async () => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    let state = fixture(256, true, 0);
    window.vasio = { getState: jest.fn(async () => state) };
    function View() {
        return <StabilityPanel model={useStability(true)} />;
    }
    try {
        await act(async () => root.render(<View />));
        await act(async () => fireEvent.click(screen.getByText(/Mesurer le mixage et la sortie/)));
        expect(screen.getByText(/Annuler l’attente/)).toBeTruthy();
        state = fixture();
        state.routes = [];
        state.virtualDrivers[0].clients[1].activity = { state: 'stopped' };
        state.virtualDrivers[0].clients[0].activity.syncTurns.active = false;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(screen.getByText(/fonctionne en asynchrone/)).toBeTruthy();
        state.virtualDrivers[0].clients[0].activity.syncTurns.active = true;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(screen.getByText(/Fin automatique dans 65/)).toBeTruthy();
        state.virtualDrivers[0].clients[0].activity.callbackCount += 188;
        state.virtualDrivers[0].clients[0].activity.syncTurns.ready += 188;
        await act(async () => { jest.advanceTimersByTime(1000); });
        expect(screen.getByText('188')).toBeTruthy();
        expect(screen.queryByText('Mixxx')).toBeNull();
    } finally {
        act(() => root.unmount());
        document.body.replaceChildren();
        delete window.vasio;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        jest.useRealTimers();
    }
});
