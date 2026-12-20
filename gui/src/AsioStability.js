import React, { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';

const losses = ['missedInputs', 'missedOutputs', 'noEntryObserved', 'enteredWithoutReturn', 'observedLate', 'invalidated'];
const counters = ['callbackCount', 'ready', ...losses];
const totalMs = 30 * 60 * 1000;

export function snapshot(state, now = performance.now()) {
    const e = state.engine;
    const sync = e.asioSyncRequested;
    const clients = state.virtualDrivers.flatMap(driver => driver.clients || []).map(c => {
        const a = c.activity || {};
        const t = a.syncTurns || {};
        const routed = state.routes?.some(r => !r.mute &&
            [c.pid, c.pid + '@' + c.processStart].some(id => r.sourceEndpointId.startsWith('virtual:TimoxVasio:' + id + ':output:')) &&
            r.destinationEndpointId.startsWith('physical:' + e.physicalDriverId + ':output:'));
        return { name: c.processName, pid: c.pid, processStart: c.processStart, routed,
            unstable: a.stable === false && a.callbackCount == null,
            running: a.state === 'running', cpu: c.processCpuPercent, callbackCount: a.callbackCount, ...t };
    }).sort((a, b) => a.pid - b.pid);
    let hint = '';
    if (typeof sync !== 'boolean') hint = 'Moteur incompatible avec ce test.';
    else if (e.clockSource?.kind !== 'asio' || ![128, 256].includes(e.bufferFrames))
        hint = 'Dans ASIO, choisis le pilote physique et un tampon de 128 ou 256 trames.';
    else if (!clients.length) hint = sync ? 'Ouvre maintenant Renoise avec le pilote TimoxVasio. Mixxx est facultatif pour la mesure de 65 s.' : 'Pour tester le mode synchrone, choisis Synchrone avant d’ouvrir Renoise et Mixxx. Sinon, ouvre-les maintenant.';
    else if (!sync && clients.length === 1) hint = 'Ouvre une deuxième application avec le pilote TimoxVasio.';
    else if (clients.length > 4) hint = 'Garde au maximum quatre applications ASIO ouvertes.';
    else if (e.state !== 'running' || !e.sampleRate) hint = 'En attente du moteur audio.';
    else for (const c of clients) {
        if (!c.running) hint = 'Lance la lecture dans ' + c.name + '.';
        else if (!c.routed) hint = 'Dans Routing, relie une sortie de ' + c.name + ' à la carte son.';
        else if (c.active !== sync) hint = 'Mode différent sur ' + c.name + '. Utilise des sorties directes vers la carte, sans liaison entre applications, avec 8 entrées et 8 sorties maximum par application.';
        else if (!c.epoch || !c.callbackCount || counters.some(k => !Number.isSafeInteger(c[k]))) hint = 'En attente des compteurs de ' + c.name + '.';
        if (hint) break;
    }
    const identity = JSON.stringify([e.revision, e.physicalDriverId, e.sampleRate, e.bufferFrames, sync,
        clients.map(c => [c.pid, c.processStart, c.epoch]), state.routes]);
    return { now, sync, clients, hint, identity, physical: e.clockSource?.kind === 'asio', engineRunning: e.state === 'running', hz: e.sampleRate, frames: e.bufferFrames,
        driver: e.physicalDriverId, revision: e.revision, health: state.bufferHealth };
}

// The engine measures the physical callback. An idle client or a missing
// direct route is not a reason to block it. Never claim async data is sync.
export function tailSnapshot(live) {
    const clients = live.clients.filter(c => c.running && c.active === true);
    let hint = '';
    if (!live.engineRunning || !live.hz || !live.frames) hint = 'En attente du moteur audio.';
    else if (!live.physical) hint = 'Dans ASIO, sélectionne le pilote physique comme horloge.';
    else if (!live.sync) hint = 'Ferme les clients ASIO, choisis Synchrone puis ouvre Renoise avec le pilote TimoxVasio.';
    else if (!clients.length) {
        const host = live.clients.find(c => c.running && c.active === false);
        hint = host ? host.name + ' fonctionne en asynchrone. Vérifie les liaisons entre applications et la limite de 8 entrées et 8 sorties par client.' :
            'Ouvre maintenant Renoise avec le pilote TimoxVasio et lance la lecture.';
    } else {
        const waiting = clients.find(c => !c.epoch || !c.callbackCount || counters.some(k => !Number.isSafeInteger(c[k])));
        if (waiting) hint = 'En attente des compteurs de ' + waiting.name + '.';
    }
    const identity = JSON.stringify([live.identity, clients.map(c => c.pid)]);
    return { ...live, clients, hint, identity };
}

const mixxxPlan = ['play', 'stop', 'play', 'stop', 'play'].map((action, minute) => ({
    atMs: minute * 60000, action
}));

export function startTest(base, guided = false, measureTail = false) {
    return { base, last: base, measureTail, durationMs: measureTail ? 65000 : guided ? 300000 : totalMs,
        plannedMixxxActions: guided ? mixxxPlan : undefined, started: new Date().toISOString(), elapsed: 0, status: 'En cours',
        incidents: false, windowsOverrun: 0, healthEnd: base.health?.windowEndMs ?? null,
        samples: 0, skippedReads: 0, intervals: [], rows: base.clients.map(c => ({
            name: c.name, pid: c.pid, peakCpu: c.cpu, ...Object.fromEntries(counters.map(k => [k, 0])) })) };
}
const interrupted = (test, reason) => ({ ...test, status: 'Incomplet', reason });
export function advance(test, next) {
    const { base, last } = test;
    const transient = next.engineRunning && next.clients.some(c => c.unstable) &&
        next.clients.every(c => c.running && (test.measureTail || c.routed) && c.active === next.sync && c.epoch &&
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
    if (report.measureTail) report = { ...report, tailSummary: summarizeTail(report) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'TimoxVasio-ASIO-' + report.base.frames + '-' + Date.now() + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Owned by App so navigating to Routing or another tab does not end a run.
export function useStability(visible) {
    const [live, setLive] = useState(null);
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [armed, setArmed] = useState(false);
    const [busy, setBusy] = useState(false);
    const generation = useRef(0);
    const running = report?.status === 'En cours';
    const poll = visible || running || armed;
    useEffect(() => {
        if (!poll || busy) return;
        const ticket = ++generation.current;
        let timer, cancelled = false;
        const read = async () => {
            try {
                const state = await engineClient.getState();
                if (cancelled || ticket !== generation.current) return;
                const current = snapshot(state);
                setLive(current);
                if (armed) {
                    const base = tailSnapshot(current);
                    if (!base.hint) {
                        setArmed(false);
                        setReport(startTest(base, false, true));
                    }
                } else {
                    setReport(old => old?.status === 'En cours' ?
                        advance(old, old.measureTail ? tailSnapshot(current) : current) : old);
                }
            } catch {
                if (cancelled || ticket !== generation.current) return;
                setLive(null);
                setReport(old => old?.status === 'En cours' ? interrupted(old, 'Connexion au moteur perdue.') : old);
            }
            if (!cancelled && ticket === generation.current) timer = setTimeout(read, 1000);
        };
        // perform() already read the baseline. A second immediate read
        // can precede the next callback and falsely indicate a stall.
        if (running) timer = setTimeout(read, 1000);
        else read();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [poll, busy, running, armed]);
    async function perform(mode, guided = false) {
        setBusy(true);
        ++generation.current;
        setError('');
        try {
            if (mode !== undefined) await engineClient.setAsioSync(mode);
            const current = snapshot(await engineClient.getState());
            setLive(current);
            if (mode === undefined && !current.hint && current.clients.length >= 2)
                setReport(startTest(current, guided));
        } catch (e) { setError(e.message); }
        finally { setBusy(false); }
    }
    return { live, report, busy, error, running, perform, armed,
        toggleTail: () => { ++generation.current; setError(''); setArmed(value => !value); },
        stop: () => setReport(old => old?.status === 'En cours' ? interrupted(old, 'Arrêt manuel') : old) };
}

function MixxxGuide({ elapsed }) {
    const minute = Math.floor(elapsed / 60);
    const action = mixxxPlan[minute]?.action;
    const next = mixxxPlan[minute + 1]?.action;
    const label = next === 'stop' ? 'STOP' : next === 'play' ? 'LECTURE' : 'Fin automatique';
    if (!action) return <p>Dernier relevé en cours…</p>;
    return <div>
        <strong role="status">{action === 'stop' ? 'Mixxx · STOP sur la platine' : 'Mixxx · LECTURE sur la platine'}</strong>
        <span> · {label} dans {60 - elapsed % 60} s</span>
        <p>Garde Mixxx ouvert et Renoise en boucle. Stop à 1 et 3 min, reprise à 2 et 4 min.</p>
    </div>;
}

export function StabilityPanel({ model }) {
    const { live, report, busy, error, running, perform, armed,
        toggleTail, stop } = model;
    const elapsed = Math.floor((report?.elapsed || 0) / 1000);
    const multi = !armed && live?.clients.length >= 2;
    const tail = live && tailSnapshot(live);
    return <section aria-label="Stabilité ASIO">
        <h2>Stabilité ASIO</h2>
        <div className="diagnostics-actions">
            <label>Mode ASIO <select value={live?.sync ? 'sync' : 'async'}
                disabled={busy || running || !live || !!live.clients.length}
                onChange={event => perform(event.target.value === 'sync')}>
                <option value="async">Asynchrone</option><option value="sync">Synchrone (expérimental)</option>
            </select></label>
            {live && <span>{live.hz} Hz · {live.frames} trames · {live.clients.length} application{live.clients.length > 1 ? 's' : ''}</span>}
        </div>
        {error && <p role="alert">{error}</p>}
        {!running && <p role="status">{!live ? 'En attente du moteur…' : (live.sync || armed ? tail.hint : live.hint) ||
            (live.sync ? 'Lance le passage chargé dans Renoise, puis clique sur « Mesurer le mixage et la sortie ». Renoise seul suffit.' :
                'Lance tes morceaux en boucle, puis démarre le test. Garde TimoxVasio ouvert.')}</p>}
        {!running && !!live?.clients.length && <p className="hint">Pour changer de mode, ferme les applications ASIO. Laisse TimoxVasio ouvert.</p>}
        {!running && !!live?.clients.length && <p>{live.clients.map(c =>
            c.name + ' · ' + (c.active == null ? 'en attente' : c.active ? 'synchrone' : 'asynchrone')).join(' / ')}</p>}
        {!running && <button type="button" disabled={busy} onClick={toggleTail}>
            {armed ? 'Annuler l’attente' : 'Mesurer le mixage et la sortie (65 s)'}</button>}
        {armed && <p>Départ automatique dès que le moteur reçoit des blocs synchrones.</p>}
        {!running && multi && live.hint && live.hint !== tail.hint && <p>Tests multi-applications · {live.hint}</p>}
        {!armed && report?.measureTail && (running ? <p>Laisse jouer sans changer le routage. Fin automatique dans {65 - elapsed} s.</p> :
            <TailResult summary={summarizeTail(report)} />)}
        {!running && multi && !report && <p>Test Mixxx · Lance les deux lectures avant le départ. Garde Renoise en boucle pendant 5 min.</p>}
        {running && report.plannedMixxxActions && <MixxxGuide elapsed={elapsed} />}
        {!armed && !running && report?.plannedMixxxActions && <p>Test arrêté. Exporte le rapport JSON avant de recommencer.</p>}
        {!running && multi && <button type="button" disabled={busy || !live || !!live.hint}
            onClick={() => perform(undefined, true)}>Démarrer le suivi Mixxx (5 min)</button>}
        {running ? <button type="button" onClick={stop}>Arrêter le test</button> : multi &&
            <button type="button" disabled={busy || !live || !!live.hint} onClick={() => perform()}>Démarrer le test de stabilité (30 min)</button>}
        {!armed && report && <>
            <p role="status">{report.status} · {report.base.sync ? 'Synchrone' : 'Asynchrone'} · {report.base.frames} trames · {Math.floor(elapsed / 60)} min {elapsed % 60} s
                {report.incidents && running && ' · Incident détecté'} {report.reason}</p>
            <table><thead><tr><th>Application</th><th>Blocs traités</th><th>Entrées manquées</th><th>Sorties manquées</th></tr></thead>
                <tbody>{report.rows.map(c => <tr key={c.pid}><td>{c.name}</td><td>{c.callbackCount}</td>
                    <td>{c.missedInputs}</td><td>{c.missedOutputs}</td></tr>)}</tbody></table>
            <button type="button" onClick={() => download(report)}>Exporter le rapport JSON</button>
        </>}
    </section>;
}
