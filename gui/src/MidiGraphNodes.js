import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { ENGINE_CLOCK_PORT, clockStateLabel, formatBpm, formatEndpointSummary, isActive, midiClockApps, TIMOX_PORT, midiEndpointBadge, portObservation } from './midi-model';

export const outHandle = portId => `out:${portId}`;
export const inHandle = portId => `in:${portId}`;
export function MidiEndpointNode({ node, observations, stale, now, tint, roleOverride, usageByPort }) {
    const multiple = node.kind === 'device' && new Set(node.ports.map(item => item.portRef.group).filter(Boolean)).size > 1;
    const renderPort = port => {
        const observed = portObservation(port.portRef, observations);
        const active = port.side === 'source' && isActive(observed.activity?.lastUnixMs, now);
        const clock = port.side === 'source' && observed.clock?.running ? observed.clock : null;
        const usage = (usageByPort?.get(port.id) || []).filter(tag => !tag.side || tag.side === port.side);
        return <li key={`${port.side}:${port.id}`} className={`patchbay-port ${port.side}`}>
            {port.side === 'destination' && <Handle type="target" id={inHandle(port.id)} position={Position.Left}
                className="patchbay-flow-handle midi-handle" />}
            {port.side === 'source' && <span className={`midi-led${active ? ' on' : ''}`} role="img"
                aria-label={active ? 'Activity' : 'No recent activity'}
                title={active ? 'MIDI activity · notes, controllers or other messages' : 'No recent MIDI activity'} />}
            <span className="midi-port-name" title={port.name}>{port.name}{multiple && !!port.portRef.group &&
                <small title="A group is a MIDI port with 16 channels">Group {port.portRef.group}</small>}</span>
            {clock && <span className={`midi-clock-badge${clock.echoSuspected ? ' echo' : ''}`}
                title={clockStateLabel(clock)}>{formatBpm(clock)} BPM</span>}
            {!!usage.length && <span className="midi-port-usage" aria-label="TimoxVasio port usage">
                {usage.map(tag => <span className="midi-usage-tag" key={tag.id} title={tag.title}>
                    {tag.label.replace(/^Timox · /, '')}
                </span>)}
            </span>}
            {port.side === 'source' && <Handle type="source" id={outHandle(port.id)} position={Position.Right}
                className="patchbay-flow-handle midi-handle" />}
        </li>;
    };

    const renderPorts = node => {
        const inputs = node.ports.filter(port => port.side === 'destination');
        const outputs = node.ports.filter(port => port.side === 'source');
        const absent = node.ports.filter(port => port.side === 'absent');
        return <>
            <div className={`patchbay-node-ports${inputs.length && outputs.length ? '' : ' single-column'}`}>
                {[[inputs, 'inputs', 'Inputs'], [outputs, 'outputs', 'Outputs']].map(([ports, side, label]) =>
                    ports.length > 0 && <div key={side} className={`patchbay-node-${side}`}>
                        <span className="patchbay-port-heading">{label}</span>
                        <ul className="patchbay-port-group" aria-label={label}>{ports.map(renderPort)}</ul>
                    </div>)}
            </div>
            {absent.length > 0 && <ul aria-label="Unavailable ports">{absent.map(renderPort)}</ul>}
        </>;
    };

    const nodeHeading = (type, label) => <div className="patchbay-interface-title midi-node-heading">
        <span className="routing-type-badge">{type}</span><strong title={label}>{label}</strong>
    </div>;

    const router = node.kind === 'router';
    const input = router && node.ports.find(port => port.id === TIMOX_PORT && port.side === 'source')?.portRef;
    const incoming = input && portObservation(input, observations).clock;
    const app = incoming?.running && !stale && midiClockApps(input, incoming);
    return <div className="patchbay-interface midi-node" role="group" data-node-id={node.id}
        title={router ? undefined : formatEndpointSummary(node.ports[0]?.portRef)}
        aria-label={router ? 'TimoxVasio MIDI' : `MIDI device ${node.label}`} style={{ '--block-tint': tint }}>
        {nodeHeading(router ? 'MIDI' : midiEndpointBadge(node, roleOverride), node.label)}
        {router && !node.online && <div className="midi-node-summary">Windows MIDI port unavailable</div>}
        {app?.candidate && <div className="midi-node-summary midi-clock-app" title={app.names}>
            Likely F8 source · {app.candidate}
        </div>}
        {renderPorts(node)}
    </div>;
}

export const CLOCK_NODE = 'midi-clock-block';
export const CLOCK_INPUT = 'clock-reference';
export function MidiClockNode({ clock, input, name, destinations, stale, busy, onSource, onOutputs, onMeasure, canMeasure }) {
    const external = clock.mode === 'midi-clock';
    const sending = !stale && clock.running && !clock.waitingForReferenceClock && clock.mode !== 'mixxx-link';
    const state = stale ? 'Last known state' : clock.mode === 'mixxx-link' ? (clock.linkPeers ? 'Link only · Generator off' : 'No Link peers')
        : clock.mode === 'link' && !clock.linkPeers ? 'No Link peers'
        : clock.waitingForReferenceClock ? 'Waiting for the reference clock'
        : external && !input?.running ? 'Waiting for F8'
        : external && !sending ? 'Waiting for Start or Continue'
        : sending ? 'Running' : 'Stopped';
    return <div className="patchbay-interface midi-node midi-clock-node" role="group" aria-label="MIDI clock"
        data-node-id={CLOCK_NODE} style={{ '--block-tint': 'var(--routing-midi-clock)' }}>
        <div className="patchbay-interface-title midi-node-heading">
            <span className="routing-type-badge">F8</span><strong>MIDI clock</strong>
        </div>
        <div className="midi-node-summary midi-clock-app">{name}</div>
        <div className="patchbay-node-ports">
            <div className="patchbay-node-inputs">
                <span className="patchbay-port-heading">Reference</span>
                <ul className="patchbay-port-group"><li className="patchbay-port destination">
                    <Handle type="target" id={CLOCK_INPUT} position={Position.Left} className="patchbay-flow-handle midi-handle" />
                    <span className="midi-port-name">Clock in</span>
                    <span className="midi-clock-badge">{external ? input?.running && !stale ? formatBpm(input) + ' BPM' : 'No ticks' : 'External F8'}</span>
                </li></ul>
            </div>
            <div className="patchbay-node-outputs">
                <span className="patchbay-port-heading">Generated</span>
                <ul className="patchbay-port-group"><li className="patchbay-port source">
                    <span aria-hidden="true">→</span><span className="midi-port-name">Clock out</span>
                    <span className="midi-clock-badge">{sending && (!external || clock.locked) ? formatBpm(clock) + ' BPM' : '—'}</span>
                    <Handle type="source" id={outHandle(ENGINE_CLOCK_PORT)} position={Position.Right} className="patchbay-flow-handle midi-handle" />
                </li></ul>
            </div>
        </div>
        <div className="midi-engine-clock-body">
            {external && !stale && clock.transport && <span>Transport · {clock.transport}</span>}
            {sending && <span>Audio sync · 24 PPQN</span>}
            <strong className="midi-engine-clock-state">{state}</strong>
        </div>
        <div className="midi-node-summary">{destinations.length ? '→ ' + destinations.join(', ') : 'Drag Clock out to a device input'}</div>
        <div className="nodrag midi-clock-actions">
            <button type="button" disabled={busy} onClick={onSource}>Source…</button>
            <button type="button" disabled={busy || clock.mode === 'mixxx-link'} onClick={onOutputs}>Outputs…</button>
            {external && <button type="button" disabled={busy || !canMeasure} onClick={onMeasure}>Measure BPM change…</button>}
        </div>
    </div>;
}
