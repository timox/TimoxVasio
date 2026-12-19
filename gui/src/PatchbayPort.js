import React from 'react';
import './PatchbayPort.css';
import { Handle, Position } from '@xyflow/react';
import { meterPeakDbfs } from './patchbay-rules';
import { meterFraction, routeAllowed, signalPresent } from './audio-capabilities';

const shortPortName = (endpoint, group) => {
    if (endpoint.nameSource && endpoint.nameSource !== 'driver') return endpoint.name;
    const prefix = `${group.physicalDriverName} · `;
    if (group.physicalDriverName && endpoint.name.startsWith(prefix)) return endpoint.name.slice(prefix.length);
    return endpoint.name.replace(/^TimoxVasio (?:.+? )?(In|Out) (\d+)/, '$1 $2');
};

function PatchbayPort({ group, endpoint, side, allLinkedDestinations, selectedSourceId, selectedKind, sourceKindOf, draggedSource, isConnectionAllowed, selectedRoute, disabled, selectSource, connect, meters, routingCapabilities }) {
    const handleType = group.badgeType === 'wasapiApp' ? 'wasapiApp' : group.kind;
    // While a cable is drawn from draggedSource, an allowed destination row accepts it anywhere on the row (CSS widens the handle).
    const dropTarget = side === 'destination' && !!draggedSource && !disabled && !group.readOnly &&
        routeAllowed(sourceKindOf?.(draggedSource), group.kind, routingCapabilities) && isConnectionAllowed(draggedSource, endpoint.id);
    const connected = side === 'destination' && allLinkedDestinations.has(endpoint.id);
    const invalid = side === 'destination' && selectedSourceId &&
        (!routeAllowed(selectedKind, group.kind, routingCapabilities) || !isConnectionAllowed(selectedSourceId, endpoint.id));
    return <li key={endpoint.id}>
        <button type="button" className={`patchbay-port nodrag ${side}${selectedSourceId === endpoint.id ? ' selected' : ''}${connected ? ' linked' : ''}${dropTarget ? ' drop-target' : ''}${selectedRoute && (side === 'source' ? selectedRoute.sourceEndpointId : selectedRoute.destinationEndpointId) === endpoint.id ? ' route-selected' : ''}`}
            data-port-id={endpoint.id} data-side={side} disabled={disabled || !!invalid || group.readOnly}
            aria-pressed={side === 'source' ? selectedSourceId === endpoint.id : undefined}
            aria-label={side === 'source' ? `${group.label}, ${endpoint.name}, select as source` :
                `${group.label}, ${endpoint.name}${connected ? ', connected' : ''}${selectedSourceId ? ', select as destination' : ''}`}
            title={endpoint.isOpen === false ? endpoint.name + ' · ASIO channel not open' : endpoint.name}
            onClick={() => { if (group.readOnly) return; if (side === 'source') selectSource(endpoint.id);
                else connect(endpoint.id, group.kind); }}>
            {side === 'destination' && <Handle type="target" id={endpoint.id} position={Position.Left}
                isConnectable={!disabled && !group.readOnly} className={`patchbay-flow-handle ${handleType}`} />}
            <span>{endpoint.isOpen === false && 'Closed · '}{shortPortName(endpoint, group)}</span>
            {meters[endpoint.meterEndpointId || endpoint.id]?.peakDbfs != null && (() => {
                const meter = meters[endpoint.meterEndpointId || endpoint.id];
                const peak = meterPeakDbfs(meter);
                // Bar: last peak (signal dynamics). Marker: held peak, which falls back slowly.
                const levelPercent = meterFraction(meter.peakDbfs, 'Dbfs', routingCapabilities) * 100;
                const holdPercent = meterFraction(peak, 'Dbfs', routingCapabilities) * 100;
                const present = signalPresent(peak, routingCapabilities);
                const lufs = meter.shortTermLufs;
                return <span className={`patchbay-signal-meter${present ? ' present' : ''}`}
                    title={`Displayed peak: ${peak.toFixed(1)} dBFS · Short-term loudness: ${typeof lufs === 'number' ? `${lufs.toFixed(1)} LUFS` : 'measuring (3 s window)'}`}>
                    <span className="patchbay-signal-meter-track" aria-hidden="true">
                        <span className="patchbay-signal-meter-level" style={{ width: `${levelPercent}%` }} />
                        {holdPercent > 0 && <span className="patchbay-signal-meter-hold" style={{ left: `${holdPercent}%` }} />}
                    </span>
                    <small className="patchbay-level">{peak.toFixed(0)} dBFS</small>
                    <small className="patchbay-lufs">{typeof lufs === 'number' ? `${lufs.toFixed(0)} LUFS` : '… LUFS'}</small>
                </span>;
            })()}
            {side === 'source' && <Handle type="source" id={endpoint.id} position={Position.Right}
                isConnectable={!disabled && !group.readOnly} className={`patchbay-flow-handle ${handleType}`} />}
        </button>
    </li>;
}

export function PatchbayPorts({ groups, side, ...ports }) {
    return groups.map(group => <div className="patchbay-port-group" key={group.id}>
        <ul>{group.endpoints.map(endpoint =>
            <PatchbayPort key={endpoint.id} group={group} endpoint={endpoint} side={side} {...ports} />)}</ul>
    </div>);
}
