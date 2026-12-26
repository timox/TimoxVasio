import { actualPort, ENGINE_CLOCK_PORT, LINK_CLOCK_PORT, isMixxxClock, passesClock } from './midi-model';

export function clockPaths(midi) {
    if (!midi) return [];
    const { configuration, ports, engineClock: clock } = midi;
    const resolve = id => actualPort(configuration.bridge, id);
    const label = id => {
        const port = ports.find(p => p.id === resolve(id));
        return port?.name || port?.endpointName || 'Disconnected';
    };
    const routes = configuration.routes.filter(route => route.enabled !== false && passesClock(route));
    return routes.map(route => {
        const generated = route.source === ENGINE_CLOCK_PORT;
        const beat = generated && isMixxxClock(clock.mode);
        const linked = route.source === LINK_CLOCK_PORT;
        const input = linked ? null : generated ? (beat || clock.mode === 'midi-clock' ? clock.source : null) : resolve(route.source);
        const origin = linked ? 'Link clock' : beat ? 'Mixxx · ' + label(input) : input ? label(input)
            : ({ manual: 'Internal', link: 'Ableton Link', 'mixxx-link': 'Link only · generator off',
                'midi-learn': 'MIDI Learn' }[clock.mode] || 'Engine');
        const inactive = midi.routes?.find(r => r.id === route.id)?.active === false;
        const parallel = routes.some(r => r.id !== route.id && r.source === route.source && r.destination === route.destination);
        const name = origin + (generated ? ' → Clock out' : '') + ' → ' + label(route.destination) + (parallel ? ' · ' + route.id : '') + (inactive ? ' (inactive)' : '');
        const key = JSON.stringify([route.id, route.source, route.destination, resolve(route.destination),
            input, generated && clock.mode, route.reclock]);
        return { ...route, key, name, input, beat, generated };
    });
}

// Never subtract two uptime values as floating point numbers. Convert the difference only.
const micros = (a, b) => Number(window.BigInt(a) - window.BigInt(b)) / 1000;

function intervalChange(track, stamp) {
    const interval = track.stamp == null ? null : micros(stamp, track.stamp);
    const change = interval != null && track.interval != null ? Math.abs(interval - track.interval) : null;
    track.stamp = stamp;
    track.interval = interval;
    return change;
}

export function clockReader(path, baseline) {
    let previous = baseline;
    let input = {}, output = {};
    return midi => {
        const trace = midi.clockTrace;
        const restart = previous.session !== trace.session || previous.cursor > trace.cursor;
        const missed = restart ? 0 : Math.max(0, trace.cursor - previous.cursor - trace.samples.length)
            + Math.max(0, trace.missed - previous.missed);
        const gap = restart || missed > 0 || previous.generation !== trace.generation;
        previous = trace;
        if (gap) { input = {}; output = {}; }
        const point = { missed, gap, received: 0, sent: 0, immediate: 0, failed: 0, late: 0,
            drift: midi.referenceClock?.driftPpm, reference: midi.referenceClock?.source || 'none' };
        const peak = (key, value) => {
            if (value != null) point[key] = Math.max(point[key] ?? 0, value);
        };
        // Keep counts, but discard intervals across an unknown gap or audio restart.
        for (const sample of trace.samples) {
            const source = trace.ports[sample.source];
            if (sample.source === sample.destination) {
                if (source !== path.input || sample.beat !== path.beat) continue;
                point.received++;
                if (!gap) peak('input', intervalChange(input, sample.eventNs));
            } else if (sample.routeId === path.id && source === path.source && trace.ports[sample.destination] === path.destination) {
                if (Number.isFinite(sample.dispatchNs)) peak('dispatch', sample.dispatchNs / 1000);
                if (Number.isFinite(sample.sendDurationNs)) peak('send', sample.sendDurationNs / 1000);
                if (!sample.accepted) { point.failed++; continue; }
                point.sent++;
                if (sample.originNs) {
                    const shift = micros(sample.eventNs, sample.originNs);
                    if (Math.abs(shift) >= Math.abs(point.shift ?? 0)) point.shift = shift;
                }
                if (!gap) peak('output', intervalChange(output, sample.eventNs));
                if (!sample.scheduled) point.immediate++;
                else {
                    const lead = micros(sample.eventNs, sample.observedNs);
                    if (lead < 0) point.late++;
                    point.lead = Math.min(point.lead ?? Infinity, lead);
                }
            }
        }
        return point;
    };
}

// Date the first changed interval, only after the following intervals confirm it.
function period(times, start, count, tolerance) {
    const mean = (times[start + count] - times[start]) / count;
    if (!(mean > 0)) return null;
    for (let i = start; i < start + count; ++i)
        if (Math.abs(times[i + 1] - times[i] - mean) > mean * tolerance) return null;
    return mean;
}

function response(times, change, scale, count, tolerance) {
    const matches = (i, target) => {
        const value = period(times, i, count, tolerance);
        return value && Math.abs(value / (target * scale) - 1) < tolerance / 2;
    };
    let armed = false;
    for (let i = 0; i + count < times.length; ++i) {
        if (times[i + count] < change.at && matches(i, change.before)) armed = true;
        if (armed && times[i + 1] >= change.at && matches(i, change.after))
            return times[i + 1] - change.at;
    }
    return null;
}

export function tempoResponseReader(path, baseline) {
    const received = [], sent = [], attacks = new Set();
    const read = clockReader(path, baseline);
    const ms = stamp => micros(stamp, baseline.session) / 1000;
    let before, change, next = 0;
    return midi => {
        const trace = midi.clockTrace;
        const point = read(midi);
        if (point.gap || point.failed) throw new Error('Clock trace interrupted or send failed. Restart the test.');
        for (const sample of trace.samples) {
            const source = trace.ports[sample.source];
            if (sample.source === sample.destination && source === path.input && !sample.beat)
                received.push(ms(sample.eventNs));
            else if (sample.routeId === path.id && source === path.source && trace.ports[sample.destination] === path.destination)
                sent.push(ms(sample.eventNs));
        }
        for (const stamp of trace.input1?.attacks || []) if (ms(stamp) >= received[0]) attacks.add(ms(stamp));
        const notes = [...attacks].sort((a, b) => a - b);
        while (!before && next + 12 < received.length) {
            before = period(received, next++, 12, .05);
            if (before) next += 11;
        }
        while (before && !change && next + 6 < received.length) {
            const after = period(received, next, 6, .04);
            if (after && Math.abs(before / after - 1) >= .04)
                change = { before, after, at: received[next + 1] };
            next++;
        }
        return { bpm: before && 2500 / before, target: change && 2500 / change.after,
            active: trace.input1?.active, notes: notes.length,
            midiMs: change && response(sent, change, 1, 6, .025),
            audioMs: change && response(notes, change, 6, 3, .04) };
    };
}
