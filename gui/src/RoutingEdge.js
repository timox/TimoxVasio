import React from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, useStore } from '@xyflow/react';
import { RoutingLinkIcon } from './RoutingHelp';
import { circuitPathFrom, getCircuitPath } from './patchbay-circuit';
import { useCircuitTrack } from './CircuitTracks';
import { readThemeNumber } from './theme/read-theme-token';
import './RoutingEdge.css';

const RoutingLinkDrawing = ({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, interactionWidth, data, circuitPath }) => {
    const geometry = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
    const [path, labelX, labelY] = (() => {
        switch (data.outgoingStyle) {
        case 'straight': return getStraightPath(geometry);
        case 'circuit': return circuitPath || getSmoothStepPath({ ...geometry, borderRadius: readThemeNumber('--circuit-corner-radius') });
        case 'step': return getSmoothStepPath({ ...geometry, borderRadius: readThemeNumber('--step-corner-radius') });
        case 'arc': {
            const x = (sourceX + targetX) / 2;
            const y = (sourceY + targetY) / 2;
            const rise = Math.max(50, Math.min(140, Math.abs(targetX - sourceX) * .45));
            return [`M${sourceX},${sourceY} Q${x},${y - rise} ${targetX},${targetY}`, x, y - rise / 2];
        }
        default: return getBezierPath(geometry);
        }
    })();
    const showDots = data.outgoingStyle === 'level' && data.levelFraction !== null;
    const showSegments = data.outgoingStyle === 'level-segments' && data.levelFraction !== null;
    const showMeter = data.outgoingStyle === 'level-meter';
    const motionLevel = Math.sqrt(data.levelFraction ?? 0);
    const segmentLength = 3 + 32 * motionLevel;
    const meterHeight = 19 * motionLevel;
    return <>
        <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={interactionWidth} />
        {!showDots && !showSegments && (data.testSignalFlowing || data.showFlow) && <path className={data.testSignalFlowing ? 'test-signal-marker' : 'routing-flow-marker'}
            data-testid={data.testSignalFlowing ? 'test-signal-motion' : 'cable-flow-motion'}
            fill={style?.stroke} d="M -10 -7 L 6 0 L -10 7 Z" aria-hidden="true">
            <animateMotion path={path} rotate="auto" dur="1.25s" repeatCount="indefinite" />
        </path>}
        {showDots && ['0s', '-0.8s'].map(begin => <circle key={begin} className="routing-level-dot"
            data-testid="cable-level-dot" fill={style?.stroke} r={3 + 8 * motionLevel} aria-hidden="true">
            <animateMotion path={path} begin={begin} dur="1.6s" repeatCount="indefinite" />
        </circle>)}
        {showSegments && <path className="routing-level-segments" data-testid="cable-level-segments" d={path} pathLength="100" fill="none"
            strokeWidth="var(--cable-segment-width)" strokeDasharray={`${segmentLength} ${50 - segmentLength}`} aria-hidden="true">
            <animate attributeName="stroke-dashoffset" from="0" to="-50" dur="0.8s" repeatCount="indefinite" />
        </path>}
        <EdgeLabelRenderer>
            {showMeter ? <svg className="routing-cable-meter" viewBox="0 0 44 44" aria-hidden="true"
                data-cable-label={id} data-meter-position={data.meterPosition}
                data-testid="cable-meter"
                style={{ offsetPath: `path("${path}")`, offsetDistance: `${data.meterPosition}%` }}>
                <circle cx="22" cy="22" r="20.5" fill={data.testSignalFlowing ? 'var(--cable-meter-test-surface)' : 'var(--cable-meter-surface)'} stroke={style?.stroke} strokeWidth="var(--cable-meter-outline-width)" />
                <rect x="16" y="7" width="10" height="19" rx="2" fill="var(--cable-meter-track)" />
                <rect className="routing-cable-meter-fill" data-testid="cable-meter-fill" x="16" y={26 - meterHeight} width="10" height={meterHeight} rx="2" fill={style?.stroke} />
                <path d="M29 8h4m-4 8.5h4m-4 8.5h4" stroke="var(--cable-meter-graduation)" />
                <text x="22" y="37" className="routing-cable-meter-code">{data.meterCode}</text>
            </svg> : data.label && <div className={`routing-cable-label ${data.routeType}${data.testSignalFlowing ? ' test-signal-label' : ''}${data.subdued ? ' subdued' : ''} nodrag nopan`}
                data-cable-label={id} data-label-x={labelX} data-label-y={labelY}
                data-label-text={`${data.label}${data.testSignalFlowing ? ' · Test signal' : ''}`}
                style={{ left: labelX, top: labelY, '--cable-label-outline': style?.stroke }} aria-hidden="true">
                <span className="routing-cable-caption">{data.routeType !== 'midi' && <RoutingLinkIcon type={data.routeType} />}
                    <span className="routing-cable-label-text">{data.label}{data.testSignalFlowing && ' · Test signal'}</span>
                </span>
            </div>}
        </EdgeLabelRenderer>
    </>;
};
const selectCircuitBounds = state => [...state.nodeLookup.values()].flatMap(node => {
    const { width = node.width, height = node.height } = node.measured;
    const { x, y } = node.internals.positionAbsolute;
    return width > 0 && height > 0 ? [{ id: node.id, x, y, width, height }] : [];
});
const equalCircuitBounds = (previous, next) => previous.length === next.length && previous.every((node, index) => {
    const other = next[index];
    return node.id === other.id && node.x === other.x && node.y === other.y &&
        node.width === other.width && node.height === other.height;
});
const CircuitRoutingLink = props => {
    const allBounds = useStore(selectCircuitBounds, equalCircuitBounds);
    const ignored = props.data.ignoreObstacles;
    const bounds = React.useMemo(() => ignored?.length ? allBounds.filter(node => !ignored.includes(node.id)) : allBounds, [allBounds, ignored]);
    const { source, target, sourceX, sourceY, targetX, targetY } = props;
    const lane = props.data.circuitLane;
    const circuitPath = React.useMemo(() => getCircuitPath({ source, target, sourceX, sourceY, targetX, targetY }, bounds, lane),
        [source, target, sourceX, sourceY, targetX, targetY, bounds, lane]);
    return <RoutingLinkDrawing {...props} circuitPath={circuitPath} />;
};
const RoutingEdge = props => {
    const track = useCircuitTrack(props.id);
    if (props.data.outgoingStyle !== 'circuit') return <RoutingLinkDrawing {...props} />;
    return track ? <RoutingLinkDrawing {...props} circuitPath={circuitPathFrom(track.points, track.label)} /> : <CircuitRoutingLink {...props} />;
};

export default RoutingEdge;
