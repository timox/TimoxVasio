import { actualPort, ENGINE_CLOCK_PORT, isMixxxClock, passesClock } from './midi-model';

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
        const input = generated ? (beat || clock.mode === 'midi-clock' ? clock.source : null) : resolve(route.source);
        const origin = beat ? 'Mixxx · ' + label(input) : input ? label(input)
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
