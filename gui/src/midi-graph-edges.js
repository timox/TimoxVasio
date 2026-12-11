import { MarkerType } from '@xyflow/react';
import { inHandle, outHandle, WIDGET_HANDLE } from './MidiGraphNodes';
import { isActive, portObservation, widgetNodeId, MIDI_DOMAIN_NODE } from './midi-model';
import { midiLinkStyle, midiPalette } from './midi-graph-appearance';
import { cableColor } from './routing-appearance';
import { readThemeNumber } from './theme/read-theme-token';

export function makeMidiGraphEdges({ routes, widgets, portOwner, portById, portLabel, statusById, observations, now, blocks, cables }) {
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
                || (route.channels?.length === 1 ? route.channels[0] : null);
            const block = blocks[from.id];
            const visual = cables[route.id];
            const palette = midiPalette(from.kind, block?.palette);
            const preset = midiLinkStyle(block?.outgoing);
            const synchronized = from.kind === 'bridge' || to.kind === 'bridge';
            const color = disabled || (synchronized && !active) ? 'var(--cable-muted)'
                : visual?.color || visual?.variant !== undefined ? cableColor(palette, visual)
                    : synchronized ? 'var(--cable-midi-timed)' : 'var(--cable-midi)';
            const label = [visual?.label?.trim() || 'MIDI', disabled ? 'Disabled' : !active ? 'Inactive' : null,
                channel && `Ch ${channel}`, route.reclock && 'Reclocking'].filter(Boolean).join(' · ');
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
                    ignoreObstacles: synchronized ? [MIDI_DOMAIN_NODE] : [] },
                ariaLabel: `${portLabel(route.source)} to ${to.label} · ${to.ports.find(port =>
                    port.side === 'destination' && port.id === route.destination)?.name || route.destination} · ${label}` };
        }).filter(Boolean),
        ...widgets.filter(widget => portOwner.has(widget.portId)).map(widget => ({
            id: `widget:${widget.id}`, source: portOwner.get(widget.portId).id, target: widgetNodeId(widget.id),
            sourceHandle: outHandle(widget.portId), targetHandle: WIDGET_HANDLE, type: 'circuit',
            interactionWidth: readThemeNumber('--cable-hit-width'),
            style: { stroke: midiPalette('widget').cable, strokeDasharray: 'var(--cable-dash-pending)' },
            data: { outgoingStyle: 'circuit', routeType: 'midi', label: 'BPM' },
            ariaLabel: `BPM display observes ${portLabel(widget.portId)}` }))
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
