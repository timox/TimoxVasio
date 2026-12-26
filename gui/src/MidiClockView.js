import React from 'react';
import { Handle, MarkerType, Position } from '@xyflow/react';
import { CLOCK_INPUT, CLOCK_NODE, LINK_INPUT, LINK_NODE, inHandle, outHandle } from './MidiGraphNodes';
import { ENGINE_CLOCK_PORT, LINK_CLOCK_PORT, LINK_MIXXX_PORT, formatBpm, isClockRoute, isGeneratedClock, midiClockApps, passesClock, passesTransport, portObservation } from './midi-model';
import { cableColor } from './routing-appearance';
import { midiPalette } from './midi-graph-appearance';
import { readThemeNumber } from './theme/read-theme-token';

const SEND = 'clock-send:';
const RECEIVE = 'clock-receive:';
const COLUMNS = { send: 20, generator: 420, receive: 820 };
const ROW = 210;

// The clock view splits a port into a sender and a receiver, so that every
// arrow reads from left to right.
export const clockViewPort = id => id?.startsWith(SEND) ? id.slice(SEND.length)
    : id?.startsWith(RECEIVE) ? id.slice(RECEIVE.length) : null;

function ClockPortNode({ side, label, title, children }) {
    const send = side === 'send';
    return <div className="patchbay-interface midi-node midi-clock-port" role="group"
        aria-label={(send ? 'Sends clock: ' : 'Receives clock: ') + label} style={{ '--block-tint': 'var(--routing-midi-clock)' }}>
        <div className="patchbay-interface-title midi-node-heading">
            <span className="routing-type-badge">{send ? 'Sends' : 'Receives'}</span><strong title={title || label}>{label}</strong>
        </div>
        {children}
    </div>;
}

function Sender({ port, label, clock, shared, stale }) {
    const { names, candidate } = midiClockApps(port, clock, shared);
    const application = port.endpointId === 'timox-bridge';
    return <ClockPortNode side="send" label={application ? label + ' · From apps' : label}>
        <div className="patchbay-port source">
            <strong>{stale ? 'Last known: ' : ''}{clock?.running ? formatBpm(clock) + ' BPM' : clock?.ticks ? 'F8 stopped' : 'No F8 received'}</strong>
            {clock?.transport && <span className="midi-clock-badge">{clock.transport}</span>}
            {clock?.echoSuspected && <span className="midi-clock-badge echo">Possible echo</span>}
            <Handle type="source" id={outHandle(port.id)} position={Position.Right} className="patchbay-flow-handle midi-handle" />
        </div>
        {application && <div className="midi-node-summary" title="MIDI ticks carry no sender. Give each app its own TimoxVasio group to tell them apart.">
            {candidate ? 'Likely sender: ' + candidate : 'Connected apps: ' + names}</div>}
    </ClockPortNode>;
}

function Receiver({ port, label, paths, active, mixxx }) {
    const application = port.endpointId === 'timox-bridge';
    return <ClockPortNode side="receive" label={application ? label + ' · To apps' : label}>
        <div className="patchbay-port destination">
            <Handle type="target" id={inHandle(port.id)} position={Position.Left} className="patchbay-flow-handle midi-handle" />
            <strong>{paths > 1 ? paths + ' clocks at once' : !port.online ? 'Disconnected' : mixxx ? (active ? 'Tempo + phase' : 'Waiting for Link') : active ? 'Clock sent' : 'No clock sent'}</strong>
            {port.refused > 0 && <span className="midi-clock-badge echo">{port.refused} refused</span>}
        </div>
        {paths > 1 && <div className="midi-node-summary" role="alert">Keep one clock for this output.</div>}
    </ClockPortNode>;
}

export function makeMidiClockView({ routes, portById, portLabel, statusById, observations, engineClock, reference, clockInputs, clockTargets = [],
    generator, linkClock, linkBlock, shared, stale, cables, layout }) {
    const clockOf = id => portById.has(id) ? portObservation(portById.get(id), observations).clock : null;
    const shown = routes.filter(route => route.source === LINK_MIXXX_PORT || isClockRoute(route, clockOf(route.source)));
    const senders = new Set([...(reference && engineClock?.mode === 'link-lead' ? [reference.id] : []), ...clockInputs.map(port => port.id), ...shown.map(route => route.source)]
        .filter(id => !isGeneratedClock(id)));
    if (reference) senders.add(reference.id);
    const receivers = new Map();
    // Match the Link output order, regardless of which cable was created first.
    const rank = r => r.source === LINK_CLOCK_PORT ? 0 : r.source === LINK_MIXXX_PORT ? 1 : 2;
    if (engineClock?.mode === 'link-lead') shown.sort((a, b) => rank(a) - rank(b));
    const running = route => route.enabled !== false && (route.source === LINK_MIXXX_PORT || passesClock(route)) && statusById[route.id]?.active === true &&
        ([LINK_MIXXX_PORT, LINK_CLOCK_PORT].includes(route.source) ? linkClock?.running : route.source === ENGINE_CLOCK_PORT ? engineClock?.running && !engineClock.waitingForReferenceClock && engineClock.mode !== 'mixxx-link'
            : clockOf(route.source)?.running) === true;
    for (const route of shown) {
        const item = receivers.get(route.destination) || { paths: 0, active: false };
        if (route.enabled !== false && (route.source === LINK_MIXXX_PORT || passesClock(route))) ++item.paths;
        if (route.source === LINK_MIXXX_PORT) item.mixxx = true;
        item.active = item.active || running(route);
        receivers.set(route.destination, item);
    }
    // Displayed outputs without a clock stay available to drop a cable on.
    for (const id of clockTargets) if (!receivers.has(id) && id !== reference?.id) receivers.set(id, { paths: 0, active: false });
    const portNode = (id, prefix, column, row, render) => ({ id: prefix + id, type: 'midi',
        ariaLabel: (prefix === SEND ? 'Sends clock: ' : 'Receives clock: ') + portLabel(id),
        position: layout[prefix + id] || { x: COLUMNS[column], y: 20 + row * ROW }, data: { render } });
    const find = id => portById.get(id) || { id, online: false };
    const nodes = [
        ...[...senders].map((id, row) => portNode(id, SEND, 'send', row, () => <Sender port={find(id)} label={portLabel(id)}
            clock={clockOf(id)} shared={shared} stale={stale} />)),
        ...(generator ? [{ ...generator, position: layout['clock:' + CLOCK_NODE] || { x: COLUMNS.generator, y: 20 } }] : []),
        ...(linkBlock ? [{ ...linkBlock, position: layout[LINK_NODE] || { x: COLUMNS.generator, y: generator ? 20 + 2 * ROW : 20 } }] : []),
        ...[...receivers].map(([id, item], row) => portNode(id, RECEIVE, 'receive', row, () => <Receiver port={find(id)}
            label={portLabel(id)} {...item} />)),
    ];
    const size = readThemeNumber('--cable-arrow-size');
    const edge = (color, rest) => ({ type: 'circuit', interactionWidth: readThemeNumber('--cable-hit-width'),
        markerEnd: MarkerType ? { type: MarkerType.ArrowClosed, color, width: size, height: size, markerUnits: 'userSpaceOnUse' } : undefined,
        ...rest, style: { stroke: color, ...rest.style }, data: { outgoingStyle: 'circuit', routeType: 'midi', ignoreObstacles: [], ...rest.data } });
    const edges = shown.map(route => {
        const mixxx = route.source === LINK_MIXXX_PORT;
        const linked = mixxx || route.source === LINK_CLOCK_PORT;
        const generated = isGeneratedClock(route.source);
        if (generated && !(linked ? linkBlock : generator)) return null;
        const active = running(route);
        const visual = cables[route.id];
        const color = route.enabled === false ? 'var(--cable-muted)'
            : visual?.color || visual?.variant !== undefined ? cableColor(midiPalette('router'), visual) : 'var(--routing-midi-clock)';
        const label = [visual?.label?.trim(),
            mixxx ? 'CC' : passesClock(route) ? 'F8' + (passesTransport(route) ? ' + transport' : '') : 'Transport only',
            !generated && passesClock(route) && (route.reclock ? 'Corrected' : route.synchronized ? 'Audio sync' : 'Unchanged'),
            route.enabled === false ? 'Disabled' : statusById[route.id]?.active !== true && 'Inactive'].filter(Boolean).join(' · ');
        return edge(color, { id: 'route:' + route.id, source: linked ? LINK_NODE : generated ? CLOCK_NODE : SEND + route.source, target: RECEIVE + route.destination,
            sourceHandle: outHandle(route.source), targetHandle: inHandle(route.destination),
            className: active ? 'midi-route-active' : undefined,
            style: active ? undefined : { strokeDasharray: 'var(--cable-dash-muted)' },
            data: { label }, ariaLabel: `${linked ? 'Link clock' : generated ? 'Clock generator' : portLabel(route.source)} sends clock to ${portLabel(route.destination)} · ${label}` });
    }).filter(Boolean);
    if (reference && generator) edges.unshift(edge('var(--routing-midi-clock)', { id: CLOCK_INPUT, source: SEND + reference.id, target: CLOCK_NODE,
        sourceHandle: outHandle(reference.id), targetHandle: CLOCK_INPUT, data: { label: engineClock?.mode === 'link-lead' ? 'F8' : 'Followed by the generator' },
        ariaLabel: portLabel(reference.id) + ' is followed by the clock generator' }));
    if (reference && linkBlock && engineClock?.mode === 'link-lead')
        edges.push(edge('var(--routing-midi-clock)', { id: LINK_INPUT, source: SEND + reference.id, target: LINK_NODE,
            sourceHandle: outHandle(reference.id), targetHandle: LINK_INPUT, data: { label: 'F8' },
            ariaLabel: portLabel(reference.id) + ' publishes to Link' }));
    return { nodes, edges };
}

// Traktor hides these settings on three different screens.
export function TraktorClockHelp({ sending }) {
    return <details className="midi-traktor-help"><summary>Traktor: where to set {sending ? 'the clock it sends' : 'the clock it follows'}</summary>
        {sending ? <ol>
            <li>Preferences → Controller Manager → Add… → Generic MIDI. Set <strong>Out-Port</strong> to this TimoxVasio group.</li>
            <li>Preferences → External Sync → tick <strong>Enable MIDI Clock</strong>.</li>
            <li>Master Clock panel: click Start/Stop to send. SYNC sends Stop then Start: click it on the beat.</li>
        </ol> : <ol>
            <li>Preferences → Controller Manager → Add… → Generic MIDI. Set <strong>In-Port</strong> to this TimoxVasio group.</li>
            <li>Preferences → External Sync → External Clock Source → <strong>EXT</strong>.</li>
            <li>Close Preferences. In the Master Clock panel, click <strong>EXT</strong>, then start the clock here.</li>
        </ol>}
        <p className="hint">Panel hidden? Preferences → Global Settings → Show Global Section.</p>
        {!sending && <p className="hint">Traktor ignores incoming MIDI Clock while Link is on.</p>}
    </details>;
}
