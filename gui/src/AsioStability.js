import React, { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';

const losses = ['missedInputs', 'missedOutputs', 'noEntryObserved', 'enteredWithoutReturn', 'observedLate', 'invalidated'];
const counters = ['callbackCount', 'ready', ...losses];
const durationMs = 65000;

export function snapshot(state, now = performance.now()) {
    const e = state.engine;
    const sync = e.asioSyncRequested;
    const clients = state.virtualDrivers.flatMap(driver => driver.clients || []).map(c => {
        const a = c.activity || {};
        const t = a.syncTurns || {};
        return { name: c.processName, pid: c.pid, processStart: c.processStart,
            unstable: a.stable === false && a.callbackCount == null,
            running: a.state === 'running', cpu: c.processCpuPercent, callbackCount: a.callbackCount, ...t };
    }).sort((a, b) => a.pid - b.pid);
    const identity = JSON.stringify([e.revision, e.physicalDriverId, e.sampleRate, e.bufferFrames, sync,
        clients.map(c => [c.pid, c.processStart, c.epoch]), state.routes]);
    return { now, sync, clients, identity, physical: e.clockSource?.kind === 'asio', engineRunning: e.state === 'running', hz: e.sampleRate, frames: e.bufferFrames,
        driver: e.physicalDriverId, revision: e.revision, health: state.bufferHealth };
}

// The engine measures the physical callback. An idle client or a missing
// direct route is not a reason to block it. Never claim async data is sync.
function tailSnapshot(live) {
    const clients = live.clients.filter(c => c.running && c.active === true);
    let hint = '';
    if (typeof live.sync !== 'boolean') hint = 'Moteur incompatible avec cette mesure.';
    else if (!live.engineRunning || !live.hz || !live.frames) hint = 'En attente du moteur audio.';
    else if (!live.physical) hint = 'Dans ASIO, sélectionne le pilote physique comme horloge.';
    else if (!live.sync) hint = 'La mesure nécessite le mode synchrone.';
    else if (!clients.length) {
        const host = live.clients.find(c => c.running && c.active === false);
        hint = host ? host.name + ' fonctionne en asynchrone. La mesure synchrone ne peut pas démarrer.' :
            'Ouvre une application ASIO avec le pilote TimoxVasio et lance la lecture.';
    } else {
        const waiting = clients.find(c => !c.epoch || !c.callbackCount || counters.some(k => !Number.isSafeInteger(c[k])));
        if (waiting) hint = 'En attente des compteurs de ' + waiting.name + '.';
    }
    const identity = JSON.stringify([live.identity, clients.map(c => c.pid)]);
    return { ...live, clients, hint, identity };
}

export function startTest(live) {
    const base = tailSnapshot(live);
    if (base.hint) throw new Error(base.hint);
    return { base, last: base, durationMs, started: new Date().toISOString(), elapsed: 0, status: 'En cours',
        incidents: false, windowsOverrun: 0, healthEnd: base.health?.windowEndMs ?? null,
        samples: 0, skippedReads: 0, intervals: [], rows: base.clients.map(c => ({
            name: c.name, pid: c.pid, peakCpu: c.cpu, ...Object.fromEntries(counters.map(k => [k, 0])) })) };
}
const interrupted = (test, reason) => ({ ...test, status: 'Incomplet', reason });
export function advance(test, live) {
    const next = tailSnapshot(live);
    const { base, last } = test;
    const transient = next.engineRunning && next.clients.some(c => c.unstable) &&
        next.clients.every(c => c.running && c.active === next.sync && c.epoch &&
            (c.unstable || c.callbackCount) &&
            counters.every(k => (c.unstable && k === 'callbackCount') || Number.isSafeInteger(c[k])));
    if (next.identity !== base.identity || (next.hint && !transient))
        return interrupted(test, next.hint || 'Applications, mode ou routage modifiés.');
    if (next.now - last.now > 5000) return interrupted(test, 'Suivi interrompu plus de 5 secondes.');
    const elapsed = next.now - base.now;
    const end = next.health?.windowEndMs;
    const fresh = Number.isFinite(end) && (test.healthEnd == null || end > test.healthEnd);
    const overrun = fresh && next.health.processingOverrunCount > 0;
    let incidents = test.incidents || overrun;
    const health = { healthEnd: fresh ? end : test.healthEnd,
        windowsOverrun: test.windowsOverrun + Number(overrun) };
    // A counter publication can overlap a read. Retry on the next poll,
    // keeping the previous good baseline and the original five-second limit.
    if (transient) return { ...test, ...health, incidents, skippedReads: test.skippedReads + 1 };
    const rows = [];
    for (const [i, c] of next.clients.entries()) {
        const prev = last.clients[i];
        if (counters.some(k => c[k] < prev[k])) return interrupted(test, 'Compteurs réinitialisés.');
        const row = { ...test.rows[i] };
        if (c.cpu != null) row.peakCpu = Math.max(row.peakCpu ?? 0, c.cpu);
        for (const k of counters) row[k] = c[k] - base.clients[i][k];
        if (losses.some(k => row[k]) || prev.callbackCount === c.callbackCount || (base.sync && prev.ready === c.ready))
            incidents = true;
        const expected = elapsed * base.hz / (1000 * base.frames);
        if (elapsed >= test.durationMs && [row.callbackCount, ...(base.sync ? [row.ready] : [])].some(v => Math.abs(v / expected - 1) > 0.01))
            incidents = true;
        rows.push(row);
    }
    // Keep only deltas from existing reads. No extra API call or audio-thread work.
    const interval = { elapsedMs: Math.round(elapsed), durationMs: Math.round(next.now - last.now),
        clients: next.clients.map((c, i) => {
            const prev = last.clients[i];
            const delta = { pid: c.pid, cpuPercent: c.cpu };
            for (const key of [...counters, 'deadlineTurns', 'deadlineTicks', 'shortenedTurns', 'readyAfterReference']) {
                if (Number.isSafeInteger(c[key]) && Number.isSafeInteger(prev[key])) delta[key] = c[key] - prev[key];
            }
            const host = c.phases?.host, oldHost = prev.phases?.host;
            if (host && oldHost) {
                delta.hostTicks = host.ticks - oldHost.ticks;
                delta.hostSamples = host.samples - oldHost.samples;
                delta.hostCrossed = host.crossed - oldHost.crossed;
            }
            return delta;
        }) };
    if (fresh) interval.health = next.health;
    return { ...test, ...health, rows, elapsed, last: next, samples: test.samples + 1, incidents,
        intervals: [...test.intervals, interval],
        status: elapsed < test.durationMs ? 'En cours' : incidents ? 'Incident détecté' : 'Terminé sans incident détecté' };
}

export function summarizeTail(report) {
    // The first window may include callbacks from before the click.
    const observed = report.intervals.filter(i => i.health).map(i => i.health);
    const windows = observed.slice(1);
    const valid = windows.filter(h => h.syncTail?.samples > 0 && h.syncTail.dropped === 0 &&
        h.bufferFrames === report.base.frames && h.sampleRate === report.base.hz &&
        Math.abs(h.syncTail.samples - h.callbackCount) <= 2);
    const samples = valid.reduce((sum, h) => sum + h.syncTail.samples, 0);
    const coveredMs = valid.reduce((sum, h) => sum + h.windowDurationMs, 0);
    const complete = report.elapsed >= report.durationMs && valid.length === windows.length &&
        coveredMs >= 55000 && valid.every((h, i) =>
            Math.abs(h.windowEndMs - observed[i].windowEndMs - h.windowDurationMs) <= 10);
    const result = { complete, samples, coveredMs, excludedWindows: windows.length - valid.length };
    if (!samples) return result;
    for (const phase of ['Mix', 'Output', 'Tail']) {
        const mean = 'mean' + phase + 'Ns', worst = 'worst' + phase + 'Ns';
        result[mean] = Math.round(valid.reduce((sum, h) => sum + h.syncTail[mean] * h.syncTail.samples, 0) / samples);
        result[worst] = Math.max(...valid.map(h => h.syncTail[worst]));
    }
    result.minFullWaitSlackNs = Math.min(...valid.map(h => h.syncTail.minFullWaitSlackNs));
    return result;
}

function TailResult({ summary }) {
    const ms = ns => (ns / 1e6).toFixed(3).replace('.', ',');
    return <div>
        {!summary.complete && <p>Mesure incomplète. Marge indisponible.</p>}
        {summary.samples > 0 && <table><thead><tr><th>Étape</th><th>Moyenne (ms)</th><th>Pic (ms)</th></tr></thead>
            <tbody>{[['Mix', 'Mixage'], ['Output', 'Sortie pilote'], ['Tail', 'Fin de bloc complète']].map(([key, name]) =>
                <tr key={key}><td>{name}</td><td>{ms(summary['mean' + key + 'Ns'])}</td><td>{ms(summary['worst' + key + 'Ns'])}</td></tr>)}</tbody></table>}
        {summary.complete && <p>Marge minimale simulée après attente complète · {ms(summary.minFullWaitSlackNs)} ms.
            Ce temps inclut la réserve de sécurité. Échéance inchangée.</p>}
        <p>Exporte le rapport JSON pour analyser les retards.</p>
    </div>;
}

function download(report) {
    report = { ...report, tailSummary: summarizeTail(report) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'TimoxVasio-ASIO-' + report.base.frames + '-' + Date.now() + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Read on request. Only an explicit measurement polls the engine.
export function useStability(visible, state, refreshState) {
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const generation = useRef(0);
    const running = report?.status === 'En cours';
    const live = visible && state?.engine && state.virtualDrivers ? snapshot({ ...state, routes: [] }) : null;
    useEffect(() => {
        if (!visible) {
            ++generation.current;
            setBusy(false);
            setError('');
            setReport(old => old?.status === 'En cours' ? interrupted(old, 'Onglet Diagnostic fermé.') : old);
            return;
        }
        if (!running) return;
        let cancelled = false, timer;
        const read = async () => {
            try {
                const current = snapshot(await engineClient.getState());
                if (cancelled) return;
                setReport(old => old?.status === 'En cours' ? advance(old, current) : old);
                timer = setTimeout(read, 1000);
            } catch {
                if (!cancelled) setReport(old => old?.status === 'En cours' ?
                    interrupted(old, 'Connexion au moteur perdue.') : old);
            }
        };
        timer = setTimeout(read, 1000);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [visible, running]);
    async function perform(mode) {
        if (!visible || busy || running) return;
        const ticket = ++generation.current;
        setBusy(true);
        setError('');
        try {
            if (mode !== undefined) {
                await engineClient.setAsioSync(mode);
                await refreshState();
            } else {
                const current = snapshot(await engineClient.getState());
                if (ticket === generation.current) setReport(startTest(current));
            }
        } catch (e) {
            if (ticket === generation.current) setError(e.message);
        } finally {
            if (ticket === generation.current) setBusy(false);
        }
    }
    return { live, report, busy, error, running, perform,
        stop: () => setReport(old => old?.status === 'En cours' ? interrupted(old, 'Arrêt manuel') : old) };
}

export function StabilityPanel({ model }) {
    const { live, report, busy, error, running, perform, stop } = model;
    const elapsed = Math.floor((report?.elapsed || 0) / 1000);
    return <section aria-label="Stabilité ASIO">
        <h2>Stabilité ASIO</h2>
        <div className="diagnostics-actions">
            <label>Mode ASIO demandé <select value={live?.sync ? 'sync' : 'async'}
                disabled={busy || running || !live || !!live.clients.length}
                onChange={event => perform(event.target.value === 'sync')}>
                <option value="async">Asynchrone</option><option value="sync">Synchrone (expérimental)</option>
            </select></label>
            {live && <span>{live.hz} Hz · {live.frames} trames · {live.clients.length} application{live.clients.length > 1 ? 's' : ''}</span>}
        </div>
        {error && <p role="alert">{error}</p>}
        {!running && !!live?.clients.length && <p>{live.clients.map(c =>
            c.name + ' · ' + (c.active == null ? 'en attente' : c.active ? 'synchrone' : 'asynchrone')).join(' / ')}</p>}
        {running ? <button type="button" onClick={stop}>Arrêter la mesure</button> :
            <button type="button" disabled={busy} onClick={() => perform()}>Mesurer le mixage et la sortie (65 s)</button>}
        {running && <p>Fin dans {65 - elapsed} s. Quitter cet onglet arrête la mesure.</p>}
        {report && <>
            {!running && <TailResult summary={summarizeTail(report)} />}
            <p role="status">{report.status} · {report.base.sync ? 'Synchrone' : 'Asynchrone'} · {report.base.frames} trames · {Math.floor(elapsed / 60)} min {elapsed % 60} s
                {report.incidents && running && ' · Incident détecté'} {report.reason}</p>
            <table><thead><tr><th>Application</th><th>Blocs traités</th><th>Entrées manquées</th><th>Sorties manquées</th></tr></thead>
                <tbody>{report.rows.map(c => <tr key={c.pid}><td>{c.name}</td><td>{c.callbackCount}</td>
                    <td>{c.missedInputs}</td><td>{c.missedOutputs}</td></tr>)}</tbody></table>
            {!running && <button type="button" onClick={() => download(report)}>Exporter le rapport JSON</button>}
        </>}
    </section>;
}
