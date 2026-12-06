import React from 'react';
import { Handle, Position } from '@xyflow/react';
import './PatchbayNode.css';
import { readThemeNumber } from './theme/read-theme-token';

// Circle size and its slot on the host band, from the theme tokens.
export const relayDiameter = () => readThemeNumber('--patchbay-relay-diameter');
export const relaySlot = () => readThemeNumber('--patchbay-relay-slot');

// A client attached to a host as a plug-in insert. Its link to the host belongs to the plug-in format,
// not to ASIO channels, so it has no channel list: one IN point and one OUT point, each stacking the
// handles of its channels so TimoxVasio cables still land on their endpoint IDs.
export default function PatchbayRelayNode({ node, layout = {}, report, disabled }) {
    const a = report?.attachment || {};
    const title = layout.label || report?.displayName || a.label || node.label;
    const plugin = a.pluginProcess ? `${a.pluginProcess.processName || 'Plug-in'} · PID ${a.pluginProcess.processId}` : '';
    const latency = a.latency ? Object.entries(a.latency).map(([key, value]) => `${key} ${value}`).join(', ') : '';
    const tooltip = [title, plugin, a.pluginFormat?.toUpperCase(), latency].filter(Boolean).join('\n');
    const inIdle = report?.sources?.some(port => port.active === false);
    const outIdle = report?.outputs?.some(port => port.active === false);
    const side = (groups, type, position, idle, label, idleText) => {
        const ports = groups.flatMap(group => group.endpoints);
        return <div className={`patchbay-relay-point ${type}${idle ? ' idle' : ''}`} title={idle ? idleText : label}>
            {ports.map((port, index) => <Handle key={port.id} id={port.id} type={type} position={position}
                isConnectable={!disabled} className="patchbay-flow-handle"
                style={{ top: `calc(50% + ${index - (ports.length - 1) / 2} * var(--space-10))` }} />)}
            <span>{idle ? idleText : label}</span>
        </div>;
    };
    return <section className="patchbay-relay" data-node-key={node.key} aria-label={title} title={tooltip}>
        {side(node.inputs, 'target', Position.Left, inIdle, 'IN', 'IN : son de la piste du DAW')}
        <div className="patchbay-relay-body">
            <strong>{title}</strong>
            {plugin && <span>{plugin}</span>}
        </div>
        {side(node.outputs, 'source', Position.Right, outIdle, 'OUT', 'OUT : reste sur la piste du DAW')}
    </section>;
}

export const PatchbayHostBand = ({ name, processId, count }) =>
    <div className="patchbay-host-band" aria-label={`${name} · ${count} insert(s)`}>
        <span>{name}{processId ? ` · PID ${processId}` : ''}</span>
    </div>;
