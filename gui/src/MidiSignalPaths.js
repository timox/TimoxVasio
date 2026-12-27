import React from 'react';
import { actualPort, clockTreatment, ENGINE_CLOCK_PORT, isGeneratedClock, LINK_CLOCK_PORT, LINK_MIXXX_PORT, passesClock, ruleSummary, TIMOX_PORT } from './midi-model';

export default function MidiSignalPaths({ configuration, portLabel, statusById, clockName, referenceClock, onMenu, busy, stale }) {
    function endpoint(id, source) {
        const port = actualPort(configuration.bridge, id);
        if (port === ENGINE_CLOCK_PORT) return clockName + ' → Clock out';
        if (port === LINK_MIXXX_PORT) return 'Mixxx follow · CC 20–24';
        if (port === LINK_CLOCK_PORT) return 'Ableton Link → Link clock';
        if (port === TIMOX_PORT) return source ? 'TimoxVasio · From apps' : 'TimoxVasio · To apps';
        return portLabel(port);
    }
    return <section className="midi-paths" aria-label="MIDI signal paths">
        <p>All configured routes, including devices hidden on the map.</p>
        {!configuration.routes.length && <p>Connect an output to an input on the map or add a route in the MIDI routing table.</p>}
        {configuration.routes.map(route => {
            const status = statusById[route.id];
            const state = route.enabled === false ? 'Disabled' : stale || !status ? 'Unknown' : status.active ? 'Active' : 'Inactive';
            const channels = route.channels?.length < 16 ? 'Ch ' + route.channels.join(', ') : '';
            const transform = [route.outputChannel != null && 'Output ch ' + route.outputChannel,
                !!route.transpose && (route.transpose > 0 ? '+' : '') + route.transpose + ' semitones'].filter(Boolean).join(' · ');
            const clock = clockTreatment(route, referenceClock);
            const timing = isGeneratedClock(route.source) ? 'Generated F8' :
                clock === 'Correction on' ? 'F8 correction' : 'F8 · ' + clock;
            return <div key={route.id} className="midi-path" role="group" aria-label={route.id}>
                <div><small>Source</small><strong>{endpoint(route.source, true)}</strong></div>
                <span aria-hidden="true">→</span>
                <button type="button" disabled={busy} aria-haspopup="menu" onContextMenu={event => onMenu(event, route)} onClick={event => onMenu(event, route)}>
                    <small>{route.action === 'deny' ? 'Block' : 'Allow'}{channels && ' · ' + channels}</small>
                    <strong>{ruleSummary(route)}</strong>
                    {transform && <span>{transform}</span>}
                    <span className="midi-path-clock">{route.source === LINK_MIXXX_PORT ? 'CC source · Ch 16' : passesClock(route) ? timing : 'F8 blocked'}</span>
                </button>
                <span aria-hidden="true">→</span>
                <div><small>Destination · {state}</small><strong>{endpoint(route.destination, false)}</strong></div>
            </div>;
        })}
        {!!configuration.routes.length && <p className="hint">A group is a MIDI port. Each port has 16 channels. Clock (F8) and transport apply to the whole port.</p>}
    </section>;
}
