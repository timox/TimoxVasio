import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { clockStateLabel, formatBpm, formatEndpointSummary, isActive, midiEndpointBadge, portObservation } from './midi-model';

export const outHandle = portId => `out:${portId}`;
export const inHandle = portId => `in:${portId}`;
export const WIDGET_HANDLE = 'in:widget';

export function MidiEndpointNode({ node, engineClock, referenceClock, observations, now, tint, roleOverride, bridge, available, boundPortLabel, usageByPort }) {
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
            <span className="midi-port-name" title={port.name}>{port.name}
                {port.portRef.kind === 'virtual' && <small>{port.side === 'source' ? 'from app' : 'to app'}</small>}
                {!!usage.length && <span className="midi-port-usage" aria-label="TimoxVasio port usage">
                    {usage.map(tag => <span className="midi-usage-tag" key={tag.id} title={tag.title}>{tag.label}</span>)}
                </span>}
            </span>
            {clock && <span className={`midi-clock-badge${clock.echoSuspected ? ' echo' : ''}`}
                title={clockStateLabel(clock)}>♩ {formatBpm(clock)}</span>}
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

    if (node.kind === 'router') {
        const state = !available ? 'unavailable' : !bridge?.enabled ? 'disabled'
            : !referenceClock?.source || referenceClock.source === 'none' ? 'waiting' : 'enabled';
        const label = { enabled: 'Enabled', waiting: 'Waiting for the reference', disabled: 'Disabled', unavailable: 'Unavailable' }[state];
        const reference = referenceClock?.source === 'asio' ? 'ASIO' : referenceClock?.source === 'wasapi' ? 'WASAPI'
            : referenceClock?.source === 'software' ? 'Software clock' : 'Not running';
        return <div className="patchbay-interface midi-node midi-router-node" role="group" aria-label="MIDI bridge"
            data-node-id={node.id} style={{ '--block-tint': tint }}>
            <div className="patchbay-interface-title midi-node-heading"><span className="routing-type-badge">Module</span><strong>MIDI bridge</strong>
                <span className={`midi-bridge-state ${state}`}>{label}</span></div>
            <div className="midi-node-summary midi-bridge-reference">Reference · {reference}{referenceClock?.nominalSampleRate ? ` · ${referenceClock.nominalSampleRate} Hz` : ''}</div>
            <div className="midi-node-footer">{bridge?.ports?.length || 0} port{bridge?.ports?.length === 1 ? '' : 's'} assigned</div>
        </div>;
    }

    if (node.kind === 'linkBridge') {
        const mode = engineClock?.mode;
        return <div className="patchbay-interface midi-node" role="group" aria-label="Ableton Link bridge"
            data-node-id={node.id} style={{ '--block-tint': tint }}>
            {nodeHeading('Bridge', 'Ableton Link')}
            <div className="midi-node-summary">{mode === 'link' ? 'Link → MIDI Clock'
                : mode === 'mixxx-link' ? 'Mixxx → Link' : 'Off'}</div>
            {(mode === 'link' || mode === 'mixxx-link') && <div className="midi-node-summary">
                Link peers: {engineClock.linkPeers ?? 0} · {engineClock.bpm?.toFixed(1)} BPM</div>}
            {mode === 'link' && <Handle type="source" id="link" position={Position.Right} isConnectable={false} />}
            {mode === 'mixxx-link' && <Handle type="target" id="link" position={Position.Left} isConnectable={false} />}
        </div>;
    }
    if (node.kind === 'process') return <div className="patchbay-interface midi-node"
        data-node-id={node.id} role="group" aria-label={`MIDI application ${node.label}`} style={{ '--block-tint': tint }}>
        {nodeHeading(midiEndpointBadge(node), node.label)}
        {node.capabilities && <div className="midi-node-summary">{node.capabilities}</div>}
        <Handle type="source" id="session" position={Position.Right} isConnectable={false} className="midi-session-handle" />
    </div>;

    const renderEngineClock = node => <div className="patchbay-interface midi-node"
        data-node-id={node.id} role="group" aria-label="Engine clock" style={{ '--block-tint': tint }}>
        {nodeHeading('Clock', 'Engine clock')}
        {engineClock?.mode === 'link' && <Handle type="target" id="link" position={Position.Left} isConnectable={false} />}
        <div className="patchbay-capacity midi-node-summary">
            {engineClock?.mode === 'link' ? `Ableton Link → MIDI Clock · Link peers: ${engineClock.linkPeers ?? 0}`
                : engineClock?.mode === 'mixxx-link' ? `Mixxx → Ableton Link · Link peers: ${engineClock.linkPeers ?? 0}`
                : engineClock?.mode === 'midi-clock' ? `External MIDI clock${engineClock.locked ? ` · ${engineClock.bpm?.toFixed?.(1) || '…'} BPM` : ' · waiting for tempo'}`
                : engineClock?.mode === 'midi-learn' ? 'External transport and tempo via MIDI Learn'
                : referenceClock?.source === 'asio' ? 'Counted in sound card samples'
                    : referenceClock?.source === 'wasapi' ? 'Counted in WASAPI playback samples'
                    : referenceClock?.source === 'software' ? 'Counted in software clock samples' : 'Reference clock not running'}
        </div>
        <div className="midi-engine-clock-body">
            <output className="midi-engine-clock-bpm">{(engineClock?.bpm ?? 120).toFixed(1)}</output> BPM
            <span className="midi-engine-clock-state">{engineClock?.mode === 'mixxx-link' ? 'Listening for Mixxx beats' : engineClock?.waitingForReferenceClock ? 'Waiting for the reference clock'
                : engineClock?.running ? 'Running' : 'Stopped'}</span>
        </div>
        {renderPorts(node)}
    </div>;

    const renderNode = node => node.kind === 'engineClock' ? renderEngineClock(node) : <div className={`patchbay-interface midi-node${node.offline ? ' offline' : ''}`}
        data-node-id={node.id} role="group" aria-label={`${node.kind === 'bridge' ? 'Internal MIDI port' : node.kind === 'application' ? 'MIDI loopback' : 'MIDI device'} ${node.label}`}
        style={{ '--block-tint': tint }}>
        {nodeHeading(midiEndpointBadge(node, roleOverride), node.label)}
        {node.kind !== 'bridge' && <Handle type="target" id="session" position={Position.Left} isConnectable={false} className="midi-session-handle" />}
        <div className="patchbay-capacity midi-node-summary">
            {node.kind === 'bridge' ? `Bound to ${boundPortLabel || node.ports[0]?.portRef.portId || 'unavailable port'}` : node.offline ? 'Offline' : node.role === 'loopback' ? 'Windows MIDI Services' : formatEndpointSummary(node.ports[0]?.portRef)}
        </div>
        {renderPorts(node)}
    </div>;

    return renderNode(node);
}

export function MidiBpmNode({ widget, port, label, observations, now, tint }) {
        const clock = port ? portObservation(port, observations).clock : null;
        const beat = clock?.running && isActive(clock.lastTickUnixMs, now);
        return <div className="patchbay-interface midi-bpm-widget"
            style={{ '--block-tint': tint }} data-widget-id={widget.id} role="group" aria-label="BPM display">
            <Handle type="target" id={WIDGET_HANDLE} position={Position.Left} className="patchbay-flow-handle midi-handle" />
            <div className="patchbay-interface-title midi-node-heading"><span className={`midi-led clock${beat ? ' on' : ''}`} aria-hidden="true" /><strong>BPM display</strong></div>
            <output className="midi-bpm-value" aria-live="off">{port ? formatBpm(clock) : '—'}</output>
            <div className="midi-bpm-port">{widget.portId ? label : 'Not assigned'}</div>
            <div className="midi-bpm-state">{port ? clockStateLabel(clock) : widget.portId ? 'Port not available' : 'Right-click to assign a port'}
                {clock?.transport && <span className="midi-transport"> · {clock.transport}</span>}</div>
        </div>;
    }
