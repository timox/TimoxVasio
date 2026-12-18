import { MarkerType } from '@xyflow/react';
import { inHandle, outHandle } from './MidiGraphNodes';
import { ENGINE_CLOCK_PORT, isActive, portObservation, passesClock, ruleSummary } from './midi-model';
import { midiLinkStyle, midiPalette } from './midi-graph-appearance';
import { cableColor } from './routing-appearance';
import { readThemeNumber } from './theme/read-theme-token';

export function makeMidiGraphEdges({ routes, portOwner, portById, portLabel, statusById, observations, now, blocks, cables }) {
    const flowEdges = [
        ...routes.map(route => {
            const from = portOwner.get(route.source), to = portOwner.get(route.destination);
            if (!from || !to) return null;
            const routeStatus = statusById[route.id];
            const disabled = route.enabled === false;
            const active = !disabled && routeStatus?.active === true;
            const flowing = active && isActive(portObservation(portById.get(route.source) || {}, observations)
                .activity?.lastUnixMs, now);
            const channel = (!routeStatus?.dominantChannelTie && routeStatus?.dominantChannel)
                || (route.action !== 'deny' && route.channels?.length === 1 ? route.channels[0] : null);
            const block = blocks[from.id];
            const visual = cables[route.id];
            const palette = midiPalette(from.kind, block?.palette);
            const preset = midiLinkStyle(block?.outgoing);
            const synchronized = route.synchronized || from.kind === 'bridge' || to.kind === 'bridge';
            const color = disabled || (synchronized && !active) ? 'var(--cable-muted)'
                : visual?.color || visual?.variant !== undefined ? cableColor(palette, visual)
                    : synchronized ? 'var(--cable-midi-timed)' : 'var(--cable-midi)';
            const generated = route.source === ENGINE_CLOCK_PORT;
            const types = ruleSummary(route);
            const summary = types === 'All messages' ? 'MIDI' : types === 'Note off, Note on' ? 'Notes'
                : types.length <= 24 ? types : 'Selected types';
            const rule = route.action === 'deny' ? 'Block ' + summary : generated && types === 'Clock' ? 'Clock out' : summary;
            const custom = visual?.label?.trim();
            const label = [custom, (!custom || route.action === 'deny') && rule, disabled ? 'Disabled' : !active ? 'Inactive' : null,
                synchronized && 'Audio sync', !generated && channel && `Ch ${channel}`, !generated && route.reclock && passesClock(route) && 'Clock correction'].filter(Boolean).join(' · ');
            return { id: `route:${route.id}`, source: from.id, target: to.id, type: 'circuit',
                sourceHandle: outHandle(route.source), targetHandle: inHandle(route.destination),
                interactionWidth: readThemeNumber('--cable-hit-width'),
                markerEnd: preset.arrow && MarkerType ? { type: MarkerType.ArrowClosed, color,
                    width: readThemeNumber('--cable-arrow-size'), height: readThemeNumber('--cable-arrow-size'),
                    markerUnits: 'userSpaceOnUse' } : undefined,
                style: { stroke: color,
                    strokeDasharray: disabled || (synchronized && !active) ? 'var(--cable-dash-muted)' : undefined },
                className: active ? 'midi-route-active' : undefined,
                data: { outgoingStyle: preset.id, routeType: 'midi', label, showFlow: flowing && preset.id === 'flow',
                    ignoreObstacles: [] },
                ariaLabel: `${portLabel(route.source)} to ${to.label} · ${to.ports.find(port =>
                    port.side === 'destination' && port.id === route.destination)?.name || route.destination} · ${label}` };
        }).filter(Boolean),
    ];
    const cableLanes = new Map();
    for (const edge of flowEdges) {
        const key = JSON.stringify([edge.source, edge.target]);
        const lane = cableLanes.get(key) || 0;
        edge.data.circuitLane = lane;
        cableLanes.set(key, lane + 1);
    }
    return flowEdges;
}
