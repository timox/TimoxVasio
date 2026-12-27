import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { ENGINE_CLOCK_PORT, LINK_CLOCK_PORT, LINK_MIXXX_PORT, clockStateLabel, formatBpm, formatEndpointSummary, isActive, midiClockApps, TIMOX_PORT, midiEndpointBadge, portObservation } from './midi-model';

export const outHandle = portId => `out:${portId}`;
export const inHandle = portId => `in:${portId}`;
export function MidiEndpointNode({ node, observations, stale, now, tint, roleOverride, usageByPort, onReveal, selectedMonitor }) {
    const multiple = new Set(node.ports.map(item => item.portRef.group).filter(Boolean)).size > 1;
    const renderPort = port => {
        const observed = portObservation(port.portRef, observations);
        const active = port.side === 'source' && isActive(observed.activity?.lastUnixMs, now);
        const clock = port.side === 'source' && observed.clock?.running ? observed.clock : null;
        const beat = port.portRef.clock?.lastLightBeatUnixMs;
        const usage = (usageByPort?.get(port.id) || []).filter(tag => !tag.side || tag.side === port.side);
        const sent = port.side === 'destination';
        const monitorKey = sent ? 'sent:' + port.id : port.id;
        return <li key={`${port.side}:${port.id}`} className={`patchbay-port ${port.side}`}>
            {port.side === 'destination' && <Handle type="target" id={inHandle(port.id)} position={Position.Left}
                className="patchbay-flow-handle midi-handle" />}
            {port.side === 'source' && <span className={`midi-led${active ? ' on' : ''}`} role="img"
                aria-label={active ? 'Activity' : 'No recent activity'}
                title={active ? 'MIDI activity · notes, controllers or other messages' : 'No recent MIDI activity'} />}
            <span className="midi-port-name" title={port.name}>{port.name}{multiple && !!port.portRef.group &&
                <small title="A group is a MIDI port with 16 channels">Group {port.portRef.group}</small>}</span>
            {port.side === 'destination' && port.portRef.refused > 0 && <span className="midi-clock-badge echo"
                title="Output messages refused locally or by Windows since module start. No retry.">
                {port.portRef.refused} refused
            </span>}
            {clock && <span className={`midi-clock-badge${clock.echoSuspected ? ' echo' : ''}`}
                title={clockStateLabel(clock)}>{formatBpm(clock)} BPM</span>}
            {!!usage.length && <span className="midi-port-usage" aria-label="TimoxVasio port usage">
                {usage.map(tag => tag.id === 'monitor' || tag.id === 'sent-monitor'
                    ? <button type="button" className="midi-usage-tag midi-trace-link nodrag nopan" key={tag.id}
                        aria-pressed={selectedMonitor === monitorKey}
                        title={tag.title} aria-label={`Show ${sent ? 'sent' : 'incoming'} trace for ${port.portRef.name}`}
                        onClick={event => { event.stopPropagation(); onReveal(monitorKey); }}>
                        <span className={sent ? 'trace-send' : 'trace-in'}>{sent ? 'SEND' : 'IN'}</span> · Monitor
                    </button>
                    : <span className="midi-usage-tag" key={tag.id} title={tag.title}>
                    {tag.label.replace(/^Timox · /, '')}
                </span>)}
            </span>}
            {port.side === 'source' && !stale && beat > 0 && now >= beat && now - beat <= 3500 &&
                <span className="midi-clock-badge" title="Note 50 · velocity 100 · sender unknown">MIDI for light · Beat</span>}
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
    const app = incoming?.running && !stale && midiClockApps(input, incoming, node.shared || multiple);
    const taps = node.ports.filter(port => port.side !== 'absent' && port.id !== ENGINE_CLOCK_PORT)
        .sort((a, b) => a.side.localeCompare(b.side));
    return <div className="patchbay-interface midi-node" role="group" data-node-id={node.id}
        title={router ? undefined : formatEndpointSummary(node.ports[0]?.portRef)}
        aria-label={router ? node.label + ' MIDI' : `MIDI device ${node.label}`} style={{ '--block-tint': tint }}>
        {nodeHeading(router ? (node.shared && node.id !== 'midi-router' ? 'TimoxVasio' : 'MIDI') : midiEndpointBadge(node, roleOverride), node.label)}
        {router && !node.online && <div className="midi-node-summary">Windows MIDI port unavailable</div>}
        {app?.candidate && <div className="midi-node-summary midi-clock-app" title={app.names}>
            Likely F8 source · {app.candidate}
        </div>}
        {renderPorts(node)}
        {taps.map((port, index) => <Handle key={port.side + port.id} type="source" position={Position.Bottom}
            id={'tap:' + port.side + ':' + port.id} isConnectable={false}
            style={{ left: (index + 1) * 100 / (taps.length + 1) + '%', pointerEvents: 'none', opacity: 0 }} />)}
    </div>;
}

export const CLOCK_NODE = 'midi-clock-block';
export const LINK_NODE = 'midi-link-block';
export const CLOCK_INPUT = 'clock-reference';
export function externalClockStatus(clock, input) {
    if (clock.transport === 'stop') return 'Transport stopped';
    if (!input?.running) {
        const playing = ['start', 'continue'].includes(clock.transport);
        return playing && input?.lastTickUnixMs && input.lastTickUnixMs >= (input.transportUnixMs || 0)
            ? 'Clock lost · transport still active' : 'Waiting for F8';
    }
    return clock.running ? '' : 'Waiting for Start or Continue';
}

// Follows the Link session on its own, whatever drives the generator.
export const LINK_INPUT = 'link-lead-input';
export function MidiLinkNode({ clock, destinations, stale, enhanced, lead }) {
    const sending = !stale && clock.running;
    return <div className="patchbay-interface midi-node midi-clock-node" role="group" aria-label="Link clock"
        data-node-id={LINK_NODE} style={{ '--block-tint': 'var(--routing-midi-clock)' }}>
        <div className="patchbay-interface-title midi-node-heading">
            <span className="routing-type-badge">Link</span><strong>Link clock</strong>
        </div>
        {enhanced && <div className="patchbay-port destination">
            <Handle type="target" id={LINK_INPUT} position={Position.Left} className="patchbay-flow-handle midi-handle" />
            <span className="midi-port-name">{lead ? 'F8 in · Link Lead' : 'F8 in'}</span>
        </div>}
        <div className="patchbay-node-ports single-column">
            <div className="patchbay-node-outputs">
                <span className="patchbay-port-heading">{enhanced ? 'Outputs' : 'Link → MIDI'}</span>
                <ul className="patchbay-port-group"><li className="patchbay-port source">
                    <span aria-hidden="true">→</span><span className="midi-port-name">{enhanced ? 'MIDI Clock' : 'Clock out'}</span>
                    <span className="midi-clock-badge">{sending ? formatBpm(clock) + ' BPM' : '—'}</span>
                    <Handle type="source" id={outHandle(LINK_CLOCK_PORT)} position={Position.Right} className="patchbay-flow-handle midi-handle" />
                </li>
                {enhanced && <li className="patchbay-port source">
                    <span aria-hidden="true">→</span><span className="midi-port-name">Mixxx · BPM + phase</span>
                    <Handle type="source" id={outHandle(LINK_MIXXX_PORT)} position={Position.Right} className="patchbay-flow-handle midi-handle" />
                </li>}</ul>
            </div>
        </div>
        <div className="midi-engine-clock-body">
            {!stale && clock.enabled && <span>{[clock.transport && 'Transport · ' + clock.transport, 'Link peers: ' + clock.peers].filter(Boolean).join(' · ')}</span>}
            <strong className="midi-engine-clock-state">{stale ? 'Last known state' : !clock.enabled ? 'Off · no output'
                : !clock.running && lead ? 'Waiting for MIDI Start and ticks' : !clock.running ? 'No Link peers' : clock.startPending ? 'Start on the next bar' : 'Running'}</strong>
        </div>
        {!enhanced && <div className="midi-node-summary">{destinations.length ? '→ ' + destinations.join(', ') : 'Drag Clock out to a device input'}</div>}
        {!enhanced && clock.enabled && <div className="midi-node-summary">Right-click to start devices on the bar</div>}
    </div>;
}

export function MidiClockNode({ clock, input, name, destinations, stale }) {
    const internal = !clock.mode || clock.mode === 'manual';
    const light = ['mixxx', 'mixxx-sync', 'mixxx-link'].includes(clock.mode);
    const external = ['midi-clock', 'link-lead'].includes(clock.mode);
    const hasInput = external || light || clock.mode === 'midi-learn';
    const sending = !stale && clock.running && !clock.waitingForReferenceClock && clock.mode !== 'mixxx-link';
    const state = stale ? 'Last known state' : clock.mode === 'mixxx-link' ? (clock.linkPeers ? 'Link only · Generator off' : 'No Link peers')
        : clock.mode === 'link' && !clock.linkPeers && !sending ? 'No Link peers'
        : clock.waitingForReferenceClock ? 'Waiting for the reference clock'
        : external && externalClockStatus(clock, input) ? externalClockStatus(clock, input)
        : light && !sending ? 'Waiting for Beat'
        : sending && clock.startPending ? 'Start on the next bar'
        : sending ? 'Running' : internal ? 'Generator idle' : 'Clock out inactive';
    return <div className="patchbay-interface midi-node midi-clock-node" role="group" aria-label={internal ? 'Internal clock' : 'MIDI clock'}
        data-node-id={CLOCK_NODE} style={{ '--block-tint': 'var(--routing-midi-clock)' }}>
        <div className="patchbay-interface-title midi-node-heading">
            <span className="routing-type-badge">F8</span><strong>{internal ? 'Internal clock' : 'MIDI clock'}</strong>
        </div>
        {!internal && <div className="midi-node-summary midi-clock-app">{name}</div>}
        <div className={!hasInput ? 'patchbay-node-ports single-column' : 'patchbay-node-ports'}>
            {hasInput && <div className="patchbay-node-inputs">
                <span className="patchbay-port-heading">Follows</span>
                <ul className="patchbay-port-group"><li className="patchbay-port destination">
                    <Handle type="target" id={CLOCK_INPUT} position={Position.Left} className="patchbay-flow-handle midi-handle" />
                    <span className="midi-port-name">Clock in</span>
                    <span className="midi-clock-badge">{light ? 'MIDI for light' : external ? input?.running && !stale ? formatBpm(input) + ' BPM' : 'No ticks' : 'MIDI Learn'}</span>
                </li></ul>
            </div>}
            <div className="patchbay-node-outputs">
                <span className="patchbay-port-heading">{internal ? 'Generated' : 'Output'}</span>
                <ul className="patchbay-port-group"><li className="patchbay-port source">
                    <span aria-hidden="true">→</span><span className="midi-port-name">Clock out</span>
                    <span className="midi-clock-badge">{sending && (!external || clock.locked) ? formatBpm(clock) + ' BPM' : '—'}</span>
                    <Handle type="source" id={outHandle(ENGINE_CLOCK_PORT)} position={Position.Right} className="patchbay-flow-handle midi-handle" />
                </li></ul>
            </div>
        </div>
        <div className="midi-engine-clock-body">
            {(external || light || clock.mode === 'link') && !stale && clock.transport && <span>Transport · {clock.transport}</span>}
            {clock.ratio === 0.5 && <span>Half tempo</span>}
            {clock.ratio === 2 && <span>Double tempo</span>}
            {sending && <span>24 PPQN</span>}
            <strong className="midi-engine-clock-state">{state}</strong>
        </div>
        <div className="midi-node-summary">{destinations.length ? '→ ' + destinations.join(', ') : 'Drag Clock out to a device input'}</div>
        <div className="midi-node-summary">Right-click for clock settings</div>
    </div>;
}

export function PatternNode({ route }) {
    return <div className="patchbay-interface midi-node midi-clock-node" role="group"
        aria-label="Pattern restart" style={{ '--block-tint': 'var(--routing-midi-clock)' }}>
        <div className="patchbay-interface-title midi-node-heading">
            <span className="routing-type-badge">F8</span><strong>Pattern restart</strong>
        </div>
        <div className="midi-node-summary">{route.startOnFirstTick ? 'From first tick' : 'From Start'} · {route.restartTicks} ticks
            {route.restartTicks % 24 === 0 && ' · ' + route.restartTicks / 24 + ' beats'}</div>
        <div className="patchbay-port">
            <Handle type="target" id="restart-in" position={Position.Left} isConnectable={false} className="patchbay-flow-handle midi-handle" />
            <strong>{route.startOnly ? 'Start → F8' : 'Stop → Start → F8'}</strong>
            <Handle type="source" id="restart-out" position={Position.Right} isConnectable={false} className="patchbay-flow-handle midi-handle" />
        </div>
    </div>;
}
