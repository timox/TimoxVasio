import { MarkerType } from '@xyflow/react';
import { CLOCK_INPUT, CLOCK_NODE, inHandle, outHandle } from './MidiGraphNodes';
import { ENGINE_CLOCK_PORT, isActive, portObservation, passesClock, selectedMidiMessages, ruleSummary } from './midi-model';
import { midiLinkStyle, midiPalette } from './midi-graph-appearance';
import { cableColor } from './routing-appearance';
import { readThemeNumber } from './theme/read-theme-token';

export function makeMidiGraphEdges({ reference, routes, portOwner, portById, portLabel, statusById, observations, now, blocks, cables }) {
    const flowEdges = [
        ...routes.map(route => {
            const from = portOwner.get(route.source), to = portOwner.get(route.destination);
            if (!from || !to) return null;
            const routeStatus = statusById[route.id];
            const disabled = route.enabled === false;
            const active = !disabled && routeStatus?.active === true;
            const observed = portObservation(portById.get(route.source) || {}, observations);
            const flowing = active && isActive(observed.activity?.lastUnixMs, now);
            const channel = (!routeStatus?.dominantChannelTie && routeStatus?.dominantChannel)
                || (route.action !== 'deny' && route.channels?.length === 1 ? route.channels[0] : null);
            const block = blocks[from.id];
            const visual = cables[route.id];
            const palette = midiPalette(from.kind, block?.palette);
            const preset = midiLinkStyle(block?.outgoing);
            const synchronized = route.synchronized || from.kind === 'bridge' || to.kind === 'bridge';
            const color = disabled || (synchronized && !active) ? 'var(--cable-muted)'
                : visual?.color || visual?.variant !== undefined ? cableColor(palette, visual)
                    : route.source === ENGINE_CLOCK_PORT ? 'var(--routing-midi-clock)' : synchronized ? 'var(--cable-midi-timed)' : 'var(--cable-midi)';
            const generated = route.source === ENGINE_CLOCK_PORT;
            const types = ruleSummary(route);
            const selected = selectedMidiMessages(route.messages);
            const transport = ['clock', 'start', 'continue', 'stop'].every(type => selected.has(type));
            const summary = types === 'Clock, Start, Stop' ? 'F8 + Start + Stop'
                : types === 'Note off, Note on' ? 'Notes'
                : transport && selected.size === 4 ? 'F8 + transport'
                    : transport && selected.size === 5 && selected.has('songPosition') ? 'F8 + transport + position'
                        : types.length <= 24 ? types : 'Selected types';
            const rule = route.action === 'deny' ? 'Block ' + summary : types === 'Clock' ? 'F8 only' : summary;
            const custom = visual?.label?.trim();
            const label = [custom, custom !== rule && rule, disabled ? 'Disabled' : !active ? 'Inactive' : null,
                !generated && channel && `Ch ${channel}`,
                !generated && passesClock(route) && (route.reclock || observed.clock?.running || types === 'Clock' || rule.startsWith('F8 + transport')) && (route.reclock ? 'Correction on' : 'Correction off'),
                !generated && synchronized && !passesClock(route) && 'Audio sync'].filter(Boolean).join(' · ');
            return { id: `route:${route.id}`, source: from.id, target: to.id, type: 'circuit',
                sourceHandle: outHandle(route.source), targetHandle: inHandle(route.destination),
                interactionWidth: readThemeNumber('--cable-hit-width'),
                markerEnd: MarkerType ? { type: MarkerType.ArrowClosed, color,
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
    if (reference && portOwner.has(reference.id)) {
        const color = 'var(--routing-midi-clock)';
        const size = readThemeNumber('--cable-arrow-size');
        flowEdges.unshift({ id: CLOCK_INPUT, source: portOwner.get(reference.id).id, target: CLOCK_NODE,
            sourceHandle: outHandle(reference.id), targetHandle: CLOCK_INPUT, type: 'circuit',
            markerEnd: MarkerType ? { type: MarkerType.ArrowClosed, color, width: size, height: size, markerUnits: 'userSpaceOnUse' } : undefined,
            style: { stroke: color }, ariaLabel: portLabel(reference.id) + ' to Clock in',
            data: { outgoingStyle: 'circuit', routeType: 'midi', label: 'F8 → Clock in', ignoreObstacles: [] } });
    }
    const cableLanes = new Map();
    for (const edge of flowEdges) {
        const key = JSON.stringify([edge.source, edge.target]);
        const lane = cableLanes.get(key) || 0;
        edge.data.circuitLane = lane;
        cableLanes.set(key, lane + 1);
    }
    return flowEdges;
}
