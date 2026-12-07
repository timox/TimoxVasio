import React from 'react';
import { Handle, Position } from '@xyflow/react';
import AudioFlowIcon from './AudioFlowIcon';
import './PluginCard.css';

// Card of one plug-in process inside its host's zone: a simplified block. RELAI-in (what enters the
// plug-in) on the left, RELAI-out on the right, one point per channel. A side TimoxVasio does not
// route stays in the host: grey, not connectable.
const side = (ports, type, position, name) => {
    const routed = ports.some(port => port.active);
    return <>
        <span data-label-obstacle className={`plugin-card-side ${type}${routed ? '' : ' in-host'}`}>{name}</span>
        {ports.map((port, index) => <Handle key={port.id} id={port.id} type={type} position={position}
            isConnectable={port.active && !port.disabled}
            className={`patchbay-flow-handle plugin-card-handle${port.active ? '' : ' in-host'}`}
            style={{ top: `${((index + 1) * 100) / (ports.length + 1)}%` }} />)}
    </>;
};

export default function PluginCard({ data }) {
    return <section className={`patchbay-interface plugin-card ${data.blockType}`} title={data.title}
        style={data.palette?.accent ? { '--block-accent': data.palette.accent } : undefined}>
        <div className="patchbay-interface-title"><div className="patchbay-group-toggle">
            <span className={`routing-type-badge ${data.blockType}`}>
                <span className="routing-flow-direction duplex"><AudioFlowIcon kind="duplex" /><span>RELAI</span></span>
            </span>
            <strong>{data.processName}</strong>
        </div></div>
        <div className="patchbay-capacity">{data.processId != null ? `PID ${data.processId}` : ''}</div>
        {side(data.inputs, 'target', Position.Left, 'RELAI-in')}
        {side(data.outputs, 'source', Position.Right, 'RELAI-out')}
    </section>;
}
