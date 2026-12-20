import React from 'react';
import './PatchbayNode.css';
import { createPortal } from 'react-dom';
import { RoutingTypeBadge } from './RoutingHelp';
import { PatchbayPorts } from './PatchbayPort';
import { describeEndpoint } from './audio-capabilities';

export const networkClientTitle = client => `${client.protocol === 'rtp' ? 'RTP' : 'PWAR'} ${
    client.state === 'running' ? 'active' : client.state.replace('_', ' ')}`;

export default function PatchbayNode({ node, fullNode, layout, palette, routes, focusedRoutes, health, pwarClient,
    collapsed, filtering, unusedCount, showPortDisclosure, onToggleCollapsed, onToggleUnused, onShowClientPerformance,
    testSignal, testSignalStatus, onStartTestSignal, onStopTestSignal,
    renaming, renameDraft, onRename, onRenameChange, onCancelRename, portActions }) {
    const groups = [...node.inputs, ...node.outputs];
    const nodeKey = node.key;
    const endpointIds = new Set(groups.flatMap(group => group.endpoints.map(endpoint => endpoint.id)));
    const linkCount = focusedRoutes.filter(route => endpointIds.has(route.sourceEndpointId) || endpointIds.has(route.destinationEndpointId)).length;
    const hasVisiblePorts = groups.some(group => group.endpoints.length > 0);
    const showUnused = groups.reduce((count, group) => count + group.endpoints.length, 0) ===
        [...fullNode.inputs, ...fullNode.outputs].reduce((count, group) => count + group.endpoints.length, 0);
    const hasAllocatedAsioChannels = [...fullNode.inputs, ...fullNode.outputs].some(group =>
        group.kind.startsWith('virtual') && group.endpoints.length > 0);
    const capacity = (side, routeField) => {
        const endpoints = fullNode[side].flatMap(group => group.endpoints);
        const channelKey = endpoint => describeEndpoint(endpoint).channel || endpoint.id;
        const linked = new Set(routes.map(route => route[routeField]));
        const used = new Set(endpoints.filter(endpoint => linked.has(endpoint.id)).map(channelKey)).size;
        const available = Math.max(0,
            ...endpoints.map(endpoint => describeEndpoint(endpoint).channel || 0),
            new Set(endpoints.map(channelKey)).size);
        return { used, available };
    };
    const inputs = capacity('inputs', 'destinationEndpointId');
    const outputs = capacity('outputs', 'sourceEndpointId');
    const isPhysicalDriver = !!node.physicalDriverId;
    const report = [...fullNode.inputs, ...fullNode.outputs].find(group => group.report)?.report;
    // Like a hardware device: on the left what goes out to it, on the right what comes in from it.
    const isWindows = node.type === 'windows';
    const isDevice = isPhysicalDriver || node.wasapiDevice;
    const destinationHeading = isDevice ? 'Hardware outputs' : isWindows ? 'Sorties vers Windows' : 'Inputs';
    const sourceHeading = isDevice ? 'Hardware inputs' : isWindows ? 'Entrées depuis Windows' : 'Outputs';
    const inputCapacity = isDevice ? outputs : inputs;
    const outputCapacity = isDevice ? inputs : outputs;
    const client = [...fullNode.inputs, ...fullNode.outputs].find(group => group.clientPid != null);
    const activity = client?.activity;
    const observed = activity?.available && activity.stable;
    const receivingCallbacks = observed && activity.state === 'running' && activity.callbackCount > 0 &&
        Number.isFinite(activity.lastCallbackAgeMs) && activity.lastCallbackAgeMs <= 500;
    // The supervisor PID, not the process name, identifies the PWAR client.
    const pwar = pwarClient?.available && client && pwarClient.pid === client.clientPid ? pwarClient : null;
    const activityLabel = receivingCallbacks ? 'ASIO callbacks active' : observed ? 'No recent ASIO callback' : 'ASIO activity unavailable';
    return <section className={`patchbay-interface ${node.type}${client?.allocationWarning ? ' asio-allocation-warning' : ''}${pwar ? ` pwar-client pwar-${pwar.state}` : ''}`} data-node-key={nodeKey} aria-label={layout.label || node.label}
            data-block-palette={palette?.accent ? palette.id : undefined}
            style={palette?.accent ? { '--block-accent': palette.accent, '--block-header': palette.header } : undefined}>
        <div className="patchbay-interface-title"><div className="patchbay-group-toggle">
            <button type="button" className="patchbay-disclosure-button nodrag" aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${layout.label || node.label}`}
            data-group-key={nodeKey} aria-expanded={!collapsed}
            disabled={filtering}
            onClick={() => onToggleCollapsed(endpointIds)}>{collapsed ? '▸' : '▾'}</button>
            <RoutingTypeBadge type={node.type} direction={node.type === 'wasapiApp' ? 'copyIntoTimox' :
                node.type === 'wasapi' ? fullNode.inputs.length && fullNode.outputs.length ? 'duplex' : node.bridgeKind === 'render' ? 'outOfTimox' :
                    node.bridgeKind === 'endpointLoopback' ? 'copyIntoTimox' : 'inputIntoTimox' :
                    ['physical', 'process', 'windows'].includes(node.type) ? 'duplex' : undefined} />
            <strong title={layout.label || report?.displayName || node.label}>{layout.label || report?.displayName || node.label}</strong>
            {client && onShowClientPerformance && <button type="button" className={`patchbay-activity nodrag nopan${receivingCallbacks ? ' active' : ''}`}
                aria-label={`Open Performance for ${layout.label || node.label} (${activityLabel})`}
                title={`${activityLabel} · View application counters`}
                onClick={() => onShowClientPerformance(client.clientDriverId, client.clientPid)} />}
            <span>{linkCount} {linkCount === 1 ? 'link' : 'links'}</span>
        </div>
        </div>
        {client?.routingConfiguration && client.routingConfiguration !== 'unpublished' &&
            <div className="patchbay-node-health">{client.routingConfiguration === 'configured' ? 'Configured' : 'Published · insufficient capacity'}
                {client.buffersReady ? ' · Buffers open' : ' · Waiting for buffers'}</div>}
        {client?.allocationWarning && <div className="asio-allocation-message" role="status">
            <strong>ASIO · Not open · {client.allocationWarning}</strong>
            <div>Check the audio channels in {client.report?.displayName || client.label}.</div>
        </div>}
        {health && health.state !== 'alive' && <div className={`patchbay-node-health ${health.state}`} role="status">
            {health.state.charAt(0).toUpperCase() + health.state.slice(1)}: {health.reason}</div>}
        {pwar && <div className={`patchbay-pwar-status ${pwar.state}`} role="status">
            <strong>{networkClientTitle(pwar)}</strong>
            <span>UDP {pwar.localAddress}:{pwar.localPort} ⇄ {pwar.peerAddress}:{pwar.peerPort}</span>
        </div>}
        {node.type === 'testSignal' && testSignal && <div className={`patchbay-test-controls nodrag${testSignal.active ? ' running' : ''}`} role="group" aria-label="Signal generator controls">
            <span role="status">{testSignalStatus}</span>
            <button type="button" onClick={testSignal.active ? onStopTestSignal : onStartTestSignal}>
                {testSignal.active ? 'Stop test signal' : 'Start test signal'}
            </button>
        </div>}
        <div className="patchbay-capacity" title="Connected channels / available channel capacity">
            {node.type === 'process' && !hasAllocatedAsioChannels ? 'ASIO client connected · no channels allocated' :
                node.type === 'process' && !hasVisiblePorts ? 'ASIO client connected · channels allocated, no linked ports shown' :
                    `In ${inputCapacity.used}/${inputCapacity.available} · Out ${outputCapacity.used}/${outputCapacity.available} used`}
        </div>
        {renaming && createPortal(<div className="routing-dialog-backdrop"><div className="routing-dialog" role="dialog" aria-modal="true" aria-label="Rename block">
        <h2>Rename block</h2><form className="patchbay-node-editor" onSubmit={event => {
            event.preventDefault();
            onRename(renameDraft.trim().slice(0, 60));
        }}>
            <input autoFocus className="nodrag" aria-label={`Display name for ${node.label}`} maxLength="60" value={renameDraft}
                onChange={event => onRenameChange(event.target.value)} />
            <button type="submit">Save</button><button type="button" onClick={onCancelRename}>Cancel</button>
        </form></div></div>, document.body)}
        {!collapsed && hasVisiblePorts && <div className="patchbay-node-ports single-column port-sections">
            {node.inputs.length > 0 && <div className="patchbay-node-inputs" role="group" aria-label={destinationHeading}>
                <span className="patchbay-port-heading">{destinationHeading}</span>
                <PatchbayPorts groups={node.inputs} side="destination" {...portActions} />
            </div>}
            {node.outputs.length > 0 && <div className="patchbay-node-outputs" role="group" aria-label={sourceHeading}>
                <span className="patchbay-port-heading">{sourceHeading}</span>
                <PatchbayPorts groups={node.outputs} side="source" {...portActions} />
            </div>}
        </div>}
        {!collapsed && showPortDisclosure && unusedCount > 0 && node.type !== 'testSignal' &&
            <button type="button" className="patchbay-unused-ports nodrag nopan" aria-expanded={showUnused}
                aria-label={`${showUnused ? 'Hide' : 'Show'} ${unusedCount} unused ${unusedCount === 1 ? 'port' : 'ports'} on ${layout.label || node.label}`}
                onClick={() => onToggleUnused(showUnused, endpointIds)}>{showUnused ? 'Hide unused ports' : `+${unusedCount} unused ${unusedCount === 1 ? 'port' : 'ports'}`}</button>}
    </section>;
}
