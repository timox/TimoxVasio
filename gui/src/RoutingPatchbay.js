import React, { useRef, useState } from 'react';
import RoutingHelp, { RoutingLinkIcon, RoutingTypeBadge } from './RoutingHelp';
import { createPortal } from 'react-dom';
import { ReactFlow, ReactFlowProvider, Background, BaseEdge, EdgeLabelRenderer, Handle, MarkerType, Position, getBezierPath, getSmoothStepPath, getStraightPath, useNodesState, useReactFlow, useStore, useUpdateNodeInternals } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { readThemeNumber } from './theme/read-theme-token';
import { routeVisualKey } from './route-visuals';
import { BLOCK_PALETTES, OUTGOING_LINK_STYLES, blockPalette, cableColor, cableVariant, cableVariants, readBlockAppearance, saveBlockAppearance } from './routing-appearance';
import { transferProcessConnections } from './process-connection-transfer';
import { arrangePatchbayNodes, patchbayNodeWidth } from './patchbay-layout';
import { getCircuitPath } from './patchbay-circuit';
import { useCableLabelLayout } from './patchbay-label-layout';
import PatchbayGraphToolbar from './PatchbayGraphToolbar';

const permitted = (sourceKind, destinationKind) =>
    sourceKind === 'physical-input' ? ['virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind) :
        ['native-source', 'wasapi-capture'].includes(sourceKind)
            ? ['physical-output', 'virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind)
            : sourceKind === 'virtual-output' &&
                ['physical-output', 'virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind);
const emptyProfiles = [];
export const TEST_SIGNAL_SOURCE_ID = 'test-signal:source';
const meterPeakDbfs = meter => meter?.displayPeakDbfs ?? meter?.peakDbfs;
const channelSearchName = (group, endpoint) => `${group.label} ${endpoint.name}`;

const withSearch = (groups, search, keepGroupId) => {
    const query = search.trim().toLocaleLowerCase();
    return groups.map(group => ({ ...group, endpoints: group.endpoints.filter(endpoint =>
        !query || group.id === keepGroupId || `${channelSearchName(group, endpoint)} ${endpoint.channel || ''}`.toLocaleLowerCase().includes(query)) }))
        .filter(group => !query || group.endpoints.length);
};

const ChannelSearch = ({ label, groups, value, onChange }) => {
    const listId = React.useId();
    const suggestions = new Set(groups.filter(group => group.endpoints.length).flatMap(group =>
        [group.label, ...group.endpoints.map(endpoint => channelSearchName(group, endpoint))]));
    return <>
        <label>{label}<input list={listId} value={value} onChange={event => onChange(event.target.value)}
            placeholder="Interface or channel" /></label>
        <datalist id={listId}>{[...suggestions].map(suggestion => <option key={suggestion} value={suggestion} />)}</datalist>
    </>;
};

const PatchbayFlowNode = ({ data }) => data.render();
const flowNodeTypes = { patchbay: PatchbayFlowNode };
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
            fill={style?.stroke} d="M -10 -7 L 6 0 L -10 7 Z" aria-hidden="true">
            <animateMotion path={path} rotate="auto" dur="1.25s" repeatCount="indefinite" />
        </path>}
        {showDots && ['0s', '-0.8s'].map(begin => <circle key={begin} className="routing-level-dot"
            fill={style?.stroke} r={3 + 8 * motionLevel} aria-hidden="true">
            <animateMotion path={path} begin={begin} dur="1.6s" repeatCount="indefinite" />
        </circle>)}
        {showSegments && <path className="routing-level-segments" d={path} pathLength="100" fill="none"
            strokeWidth="var(--cable-segment-width)" strokeDasharray={`${segmentLength} ${50 - segmentLength}`} aria-hidden="true">
            <animate attributeName="stroke-dashoffset" from="0" to="-50" dur="0.8s" repeatCount="indefinite" />
        </path>}
        <EdgeLabelRenderer>
            {showMeter ? <svg className="routing-cable-meter" viewBox="0 0 44 44" aria-hidden="true"
                data-cable-label={id} data-meter-position={data.meterPosition}
                style={{ offsetPath: `path("${path}")`, offsetDistance: `${data.meterPosition}%` }}>
                <circle cx="22" cy="22" r="20.5" fill={data.testSignalFlowing ? 'var(--cable-meter-test-surface)' : 'var(--cable-meter-surface)'} stroke={style?.stroke} strokeWidth="var(--cable-meter-outline-width)" />
                <rect x="16" y="7" width="10" height="19" rx="2" fill="var(--cable-meter-track)" />
                <rect className="routing-cable-meter-fill" x="16" y={26 - meterHeight} width="10" height={meterHeight} rx="2" fill={style?.stroke} />
                <path d="M29 8h4m-4 8.5h4m-4 8.5h4" stroke="var(--cable-meter-graduation)" />
                <text x="22" y="37" className="routing-cable-meter-code">{data.meterCode}</text>
            </svg> : <div className={`routing-cable-label ${data.routeType}${data.testSignalFlowing ? ' test-signal-label' : ''} nodrag nopan`}
                data-cable-label={id} data-label-x={labelX} data-label-y={labelY}
                data-label-text={`${data.label}${data.testSignalFlowing ? ' · Test signal' : ''}`}
                style={{ left: labelX, top: labelY }} aria-hidden="true">
                <span className="routing-cable-caption"><RoutingLinkIcon type={data.routeType} />
                    <span className="routing-cable-label-text">{data.label}{data.testSignalFlowing && ' · Test signal'}</span>
                </span>
            </div>}
        </EdgeLabelRenderer>
    </>;
};
const selectCircuitBounds = state => [...state.nodeLookup.values()].flatMap(node => {
    const { width, height } = node.measured;
    const { x, y } = node.internals.positionAbsolute;
    return width > 0 && height > 0 ? [{ id: node.id, x, y, width, height }] : [];
});
const equalCircuitBounds = (previous, next) => previous.length === next.length && previous.every((node, index) => {
    const other = next[index];
    return node.id === other.id && node.x === other.x && node.y === other.y &&
        node.width === other.width && node.height === other.height;
});
const CircuitRoutingLink = props => {
    const bounds = useStore(selectCircuitBounds, equalCircuitBounds);
    const { source, target, sourceX, sourceY, targetX, targetY } = props;
    const lane = props.data.circuitLane;
    const circuitPath = React.useMemo(() => getCircuitPath({ source, target, sourceX, sourceY, targetX, targetY }, bounds, lane),
        [source, target, sourceX, sourceY, targetX, targetY, bounds, lane]);
    return <RoutingLinkDrawing {...props} circuitPath={circuitPath} />;
};
const RoutingLinkEdge = props => props.data.outgoingStyle === 'circuit'
    ? <CircuitRoutingLink {...props} /> : <RoutingLinkDrawing {...props} />;
const flowEdgeTypes = { 'routing-link': RoutingLinkEdge };

const RouteLabelInput = ({ label, defaultLabel, onChange }) => {
    const [draft, setDraft] = useState(null);
    return <input className="route-label-input" maxLength="60" value={draft ?? (label?.trim() || defaultLabel)}
        onChange={event => {
            const value = event.target.value;
            setDraft(value);
            const trimmed = value.trim();
            onChange(trimmed === defaultLabel ? '' : trimmed);
        }} onBlur={() => setDraft(null)} />;
};

const LinkStyleSample = ({ preset }) => <svg className="routing-style-sample" viewBox="0 0 32 16" aria-hidden="true">
    <path d={preset.id === 'circuit' ? 'M2 12H8Q10 12 10 10V6Q10 4 12 4H29' :
        preset.id === 'step' ? 'M2 12H12Q16 12 16 8Q16 4 20 4H29' :
        preset.id === 'straight' ? 'M2 12L29 4' : preset.id === 'arc' ? 'M2 12Q14 -4 29 4' : 'M2 12C13 12 18 4 29 4'} />
    {preset.arrow && <path d="M24 1L29 4L24 7" />}
    {preset.id === 'flow' && <path d="M11 7L16 9L12 13" />}
    {preset.id === 'level' && <><circle cx="11" cy="10.8" r="1.4" fill="currentColor" /><circle cx="22" cy="5.1" r="2.3" fill="currentColor" /></>}
    {preset.id === 'level-segments' && <path d="M6 11.6Q9 11.4 12 10.1M19 6.7Q23 4.7 27 4.1" strokeWidth="var(--cable-sample-width)" />}
    {preset.id === 'level-meter' && <><circle cx="16" cy="8" r="6" fill="var(--paint-paper)" /><path d="M16 11V6" strokeWidth="var(--cable-sample-width)" /></>}
</svg>;

const BlockAppearanceMenu = ({ node, appearance, onChoose, onBack }) => <>
    <button type="button" role="menuitem" onClick={onBack}>‹ Back</button>
    <strong>{node.label}</strong>
    <div className="routing-appearance-options" role="group" aria-label="Block palette">
        <span>Block palette</span>
        {BLOCK_PALETTES.map(preset => <button key={preset.id} type="button" role="menuitemradio"
            aria-checked={(appearance?.palette || 'default') === preset.id} onClick={() => onChoose('palette', preset.id)}>
            <i aria-hidden="true" className="routing-palette-sample" style={{ background: preset.header, borderLeftColor: preset.cable }} />{preset.label}
        </button>)}
    </div>
    {node.outputs.some(group => group.endpoints.length > 0) && <div className="routing-appearance-options" role="group" aria-label="Outgoing links">
        <span>Outgoing links</span>
        {OUTGOING_LINK_STYLES.map(preset => <button key={preset.id} type="button" role="menuitemradio" title={preset.description}
            aria-checked={(appearance?.outgoing || 'default') === preset.id} onClick={() => onChoose('outgoing', preset.id)}>
            <span style={{ color: blockPalette(appearance?.palette).cable }}><LinkStyleSample preset={preset} /></span>{preset.label}
        </button>)}
    </div>}
</>;
const PatchbayHandleLayoutUpdater = ({ modelNodes }) => {
    const updateNodeInternals = useUpdateNodeInternals();
    const updateNodeInternalsRef = useRef(updateNodeInternals);
    updateNodeInternalsRef.current = updateNodeInternals;
    const nodeIdsRef = useRef([]);
    nodeIdsRef.current = modelNodes.map(node => node.id);
    const handleLayoutKey = modelNodes.map(node => `${node.id}:${node.data.handleLayoutKey}`).join('|');
    React.useEffect(() => {
        const frame = window.requestAnimationFrame(() => {
            nodeIdsRef.current.forEach(id => updateNodeInternalsRef.current(id));
        });
        return () => window.cancelAnimationFrame(frame);
    }, [handleLayoutKey]);
    return null;
};
const graphFitOptions = { padding: 0.15, maxZoom: 1, duration: 0 };
const PatchbayAutoFit = ({ visibleKey }) => {
    const { fitView } = useReactFlow();
    const previousKey = useRef(visibleKey);
    React.useEffect(() => {
        if (previousKey.current === visibleKey) return undefined;
        previousKey.current = visibleKey;
        if (!visibleKey) return undefined;
        const timer = window.setTimeout(() => fitView(graphFitOptions), 50);
        return () => window.clearTimeout(timer);
    }, [visibleKey, fitView]);
    return null;
};
const PatchbayCanvas = ({ modelNodes, edges, visibleKey, layoutResetVersion, onSavePosition,
    disabled, validConnection, onConnect, onReconnect, onEdgeClick, onPaneContextMenu,
    onNodeContextMenu, onEdgeContextMenu }) => {
    const [nodes, setNodes, onNodesChange] = useNodesState(modelNodes);
    const previousResetVersion = useRef(layoutResetVersion);
    React.useEffect(() => {
        const resetPositions = previousResetVersion.current !== layoutResetVersion;
        previousResetVersion.current = layoutResetVersion;
        setNodes(current => {
            const existing = new Map(current.map(node => [node.id, node]));
            return modelNodes.map(node => {
                const old = existing.get(node.id);
                return old ? { ...old, ...node,
                    position: resetPositions ? node.position : old.position,
                    measured: old.measured } : node;
            });
        });
    }, [modelNodes, layoutResetVersion, setNodes]);
    return <ReactFlow nodes={nodes} edges={edges} nodeTypes={flowNodeTypes} edgeTypes={flowEdgeTypes}
        fitView fitViewOptions={graphFitOptions} minZoom={0.45} maxZoom={2}
        panOnDrag zoomOnScroll={false} zoomOnPinch zoomOnDoubleClick={false}
        deleteKeyCode={null} selectionKeyCode={null} nodesConnectable={!disabled}
        edgesReconnectable={!disabled} isValidConnection={validConnection}
        onNodesChange={onNodesChange}
        onNodeDragStop={(event, node) => onSavePosition(node.id, node.position)}
        onConnect={onConnect} onReconnect={onReconnect}
        onEdgeClick={(event, edge) => onEdgeClick(edge.id)}
        onPaneContextMenu={event => { event.preventDefault(); onPaneContextMenu(event); }}
        onNodeContextMenu={(event, node) => { event.preventDefault(); onNodeContextMenu(event, node.id); }}
        onEdgeContextMenu={(event, edge) => { event.preventDefault(); onEdgeContextMenu(event, edge.id); }}>
        <PatchbayHandleLayoutUpdater modelNodes={modelNodes} />
        <Background color="var(--routing-grid)" gap={readThemeNumber('--graph-grid-gap')} />
        <PatchbayAutoFit visibleKey={visibleKey ? `${visibleKey}:${layoutResetVersion}` : ''} />
    </ReactFlow>;
};

const processName = group => group.label.split(' · ')[0].trim().toLocaleLowerCase();
const shortPortName = endpoint => endpoint.name.replace(/^TimoxVasio .+? (In|Out) (\d+)/, '$1 $2');
const runtimeKey = group => group.id.endsWith(':input') || group.id.endsWith(':output')
    ? group.id.replace(/:(input|output)$/, '') : group.id;
const graphNodes = (sources, destinations, sourceGroups, destinationGroups) => {
    const all = [...sourceGroups, ...destinationGroups];
    const runtimesByName = new Map();
    all.filter(group => group.kind.startsWith('virtual') &&
        !group.id.startsWith('profile:') && !group.id.startsWith('saved:')).forEach(group => {
        const name = processName(group);
        if (!runtimesByName.has(name)) runtimesByName.set(name, new Set());
        runtimesByName.get(name).add(runtimeKey(group));
    });
    const nodeKey = group => {
        if (group.clientRoutingNodeKey) return group.clientRoutingNodeKey;
        if (group.clientRoutingProcessKey) return `process:${group.clientRoutingProcessKey}`;
        if (group.bridgeId) return `wasapi:${group.bridgeId}`;
        if (group.id.startsWith('profile:') || group.id.startsWith('saved:')) {
            const name = processName(group);
            const runtimes = runtimesByName.get(name);
            return runtimes?.size === 1 ? `process:${[...runtimes][0]}` :
                `${group.id.startsWith('profile:') ? 'profile' : 'saved'}:${name}`;
        }
        return group.kind.startsWith('virtual') ? `process:${runtimeKey(group)}` : `physical:${group.id}`;
    };
    const nodes = new Map();
    const add = (group, side) => {
        const key = nodeKey(group);
        if (!nodes.has(key)) nodes.set(key, { key, label: group.label, type: group.clientRoutingNodeKey ? 'scmixer' : group.id.startsWith('profile:') ? 'profile' :
            group.id.startsWith('saved:') ? 'saved' :
            group.badgeType || (group.bridgeId ? 'wasapi' : group.kind.startsWith('physical') ? 'physical' : 'process'),
            bridgeId: group.bridgeId, bridgeKind: group.bridgeKind, readOnly: !!group.readOnly, inputs: [], outputs: [] });
        const node = nodes.get(key);
        node.readOnly ||= !!group.readOnly && !group.clientRoutingProcessKey;
        if ((node.type === 'profile' || node.type === 'saved') && !group.id.startsWith('profile:') && !group.id.startsWith('saved:')) {
            node.type = 'process'; node.label = group.label;
        }
        node[side === 'source' ? 'outputs' : 'inputs'].push(group);
    };
    sources.forEach(group => add(group, 'source'));
    destinations.forEach(group => add(group, 'destination'));
    return [...nodes.values()];
};

export const clientRoutingGraph = (reports, sourceGroups, destinationGroups) => {
    const inputNames = new Map(), processIds = new Set();
    for (const report of reports || []) {
        processIds.add(String(report.processId));
        const findEndpoint = (groups, direction, channel) => groups.find(group => group.kind === `virtual-${direction}` &&
            group.id.includes(`:${report.processId}:${direction}`))?.endpoints
            .find(endpoint => endpoint.channel === channel);
        for (const source of report.sources) {
            for (const channel of source.inputChannels) {
                const endpoint = findEndpoint(destinationGroups, 'input', channel);
                if (endpoint) inputNames.set(endpoint.id, `${source.name} · In ${channel}`);
            }
        }
    }
    const annotate = (groups, names, side) => groups.map(group => {
        const reportClient = [...processIds].some(pid => group.id.includes(`:${pid}:${side}`));
        const endpoints = group.endpoints.map(endpoint => names.has(endpoint.id)
            ? { ...endpoint, name: names.get(endpoint.id) } : endpoint);
        return { ...group, ...(reportClient ? { alwaysVisible: true } : {}), endpoints };
    });
    return { sources: annotate(sourceGroups, new Map(), 'output'),
        destinations: annotate(destinationGroups, inputNames, 'input') };
};

const layoutStorageKey = 'timoxvasio.patchbay.layout.v1';
const readNodeLayout = () => {
    try { return JSON.parse(window.localStorage.getItem(layoutStorageKey)) || {}; }
    catch { return {}; }
};

export default function RoutingPatchbay(props) {
    return <ReactFlowProvider><RoutingGraph {...props} /></ReactFlowProvider>;
}

function RoutingGraph({ sourceGroups = [], destinationGroups = [], routes = [], onToggleRoute,
    clientRoutings = [],
    testSignal, onAddSignalGenerator, onStartTestSignal = () => {}, onStopTestSignal = () => {},
    onReconnectRoute = () => {},
    selectedRouteId = null, onSelectRoute = () => {}, routeVisuals = {}, onChangeRouteVisual = () => {},
    onBulkChangeRouteVisuals = () => {}, onEditRoute = () => {}, confirmedRoutes = [], activeRoutes = [],
    meters = {}, disabled = false, profiles = emptyProfiles, onAssignProfile = async () => {},
    onShowProfiles = () => {},
    onRemoveProcessConfiguration = async () => {}, onTransferProcessConnections = () => {},
    onCreateConnection = () => {}, onShowProcessDetail = () => {}, onShowClientPerformance,
    onCreateBridge, onShowNativeAudio, onConfigurePwar, onEditBridge = () => {}, onRemoveBridge = () => {}, isConnectionAllowed = () => true }) {
    const { getNodes, zoomIn, zoomOut, fitView } = useReactFlow();
    const [contextMenu, setContextMenu] = useState(null);
    const contextMenuRef = useRef(null);
    const [routingTab, setRoutingTab] = useState('graph');
    const routingTabsId = React.useId();
    const [processDialogKey, setProcessDialogKey] = useState(null);
    React.useEffect(() => {
        if (!processDialogKey) return undefined;
        const closeOnEscape = event => { if (event.key === 'Escape') setProcessDialogKey(null); };
        document.addEventListener('keydown', closeOnEscape);
        return () => document.removeEventListener('keydown', closeOnEscape);
    }, [processDialogKey]);
    const [selectedSourceId, setSelectedSourceId] = useState(null);
    const connectedOnly = true;
    const [focusPairId, setFocusPairId] = useState('');
    const [matrixOpen, setMatrixOpen] = useState(false);
    const matrixCloseRef = useRef(null);
    const matrixTriggerRef = useRef(null);
    const graphRef = useRef(null);
    useCableLabelLayout(graphRef, getNodes);
    const [nodeLayout, setNodeLayout] = useState(readNodeLayout);
    const [blockAppearance, setBlockAppearance] = useState(readBlockAppearance);
    const [layoutResetVersion, setLayoutResetVersion] = useState(0);
    const [editingNodeKey, setEditingNodeKey] = useState(null);
    const [renameDraft, setRenameDraft] = useState('');
    const [selectedNodeKey, setSelectedNodeKey] = useState(null);
    const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
    React.useEffect(() => { if (!selectedRouteId) setConnectionDialogOpen(false); }, [selectedRouteId]);
    const [profileDraft, setProfileDraft] = useState({ inputChannels: 2, outputChannels: 2 });
    const [processBusy, setProcessBusy] = useState(false);
    const [processNotice, setProcessNotice] = useState('');
    const [confirmProcessRemoval, setConfirmProcessRemoval] = useState(false);
    const [transferTargetName, setTransferTargetName] = useState('');
    const [sourceSearch, setSourceSearch] = useState('');
    const [destinationSearch, setDestinationSearch] = useState('');
    const [collapsedGroups, setCollapsedGroups] = useState({});
    const [bulkOpen, setBulkOpen] = useState(false);
    const [bulkSearch, setBulkSearch] = useState('');
    const [bulkSelectedKeys, setBulkSelectedKeys] = useState([]);
    const [bulkLabel, setBulkLabel] = useState('');
    const [bulkUseLabel, setBulkUseLabel] = useState(false);
    const [bulkUseColor, setBulkUseColor] = useState(false);
    const [bulkNotice, setBulkNotice] = useState('');
    React.useEffect(() => {
        if (!selectedNodeKey && !connectionDialogOpen && !bulkOpen) return undefined;
        const closeOnEscape = event => {
            if (event.key !== 'Escape' || matrixOpen) return;
            setSelectedNodeKey(null); setConnectionDialogOpen(false); setBulkOpen(false);
        };
        document.addEventListener('keydown', closeOnEscape);
        return () => document.removeEventListener('keydown', closeOnEscape);
    }, [selectedNodeKey, connectionDialogOpen, bulkOpen, matrixOpen]);
    const selectedSourceRef = useRef(null);
    const selectSource = id => { selectedSourceRef.current = id; setSelectedSourceId(id); };
    const layoutKey = (group, side) => group.kind.startsWith('virtual')
        ? `${side}:app:${processName(group)}` : `${side}:${group.id}`;
    React.useEffect(() => {
        try { window.localStorage.setItem(layoutStorageKey, JSON.stringify(nodeLayout)); }
        catch { /* Local storage may be disabled. */ }
    }, [nodeLayout]);
    React.useEffect(() => { saveBlockAppearance(blockAppearance); }, [blockAppearance]);
    const internalRouting = clientRoutingGraph(clientRoutings, sourceGroups, destinationGroups);
    const graphSourceGroups = internalRouting.sources;
    const graphDestinationGroups = internalRouting.destinations;
    const sourceGroupByEndpoint = new Map(sourceGroups.flatMap(group => group.endpoints.map(endpoint => [endpoint.id, group])));
    const destinationGroupByEndpoint = new Map(destinationGroups.flatMap(group => group.endpoints.map(endpoint => [endpoint.id, group])));
    const stereoRoutes = new Map();
    for (const route of routes) {
        const sourceGroup = sourceGroupByEndpoint.get(route.sourceEndpointId);
        const destinationGroup = destinationGroupByEndpoint.get(route.destinationEndpointId);
        const sourceChannel = sourceGroup?.endpoints.find(endpoint => endpoint.id === route.sourceEndpointId)?.channel;
        const destinationChannel = destinationGroup?.endpoints.find(endpoint => endpoint.id === route.destinationEndpointId)?.channel;
        if (!Number.isInteger(sourceChannel) || !Number.isInteger(destinationChannel)) continue;
        const key = `${sourceGroup.id}|${destinationGroup.id}|${Math.floor((sourceChannel - 1) / 2)}|${Math.floor((destinationChannel - 1) / 2)}`;
        if (!stereoRoutes.has(key)) stereoRoutes.set(key, []);
        stereoRoutes.get(key).push({ id: route.id, sourceChannel, destinationChannel });
    }
    const stereoRouteSides = new Map();
    for (const pair of stereoRoutes.values()) {
        if (pair.length !== 2 || Math.abs(pair[0].sourceChannel - pair[1].sourceChannel) !== 1 ||
            Math.abs(pair[0].destinationChannel - pair[1].destinationChannel) !== 1) continue;
        const left = pair[0].sourceChannel < pair[1].sourceChannel ? pair[0] : pair[1];
        const right = left === pair[0] ? pair[1] : pair[0];
        stereoRouteSides.set(left.id, 'L');
        stereoRouteSides.set(right.id, 'R');
    }
    const connectionPairs = [...new Map(routes.map(route => {
        const source = sourceGroupByEndpoint.get(route.sourceEndpointId);
        const destination = destinationGroupByEndpoint.get(route.destinationEndpointId);
        if (!source || !destination) return null;
        const id = `${source.id}|${destination.id}`;
        return [id, { id, label: `${source.label} → ${destination.label}` }];
    }).filter(Boolean)).values()];
    const effectiveFocusPairId = connectionPairs.some(pair => pair.id === focusPairId) ? focusPairId : '';
    const confirmedByPair = new Map(confirmedRoutes.map(route => [`${route.sourceEndpointId}|${route.destinationEndpointId}`, route]));
    const activePairs = new Set(activeRoutes.map(route => `${route.sourceEndpointId}|${route.destinationEndpointId}`));
    const activeRouteById = new Map(activeRoutes.map(route => [route.id, route]));
    const routeState = route => {
        const key = `${route.sourceEndpointId}|${route.destinationEndpointId}`;
        const saved = confirmedByPair.get(key);
        return !saved || saved.mute !== route.mute || saved.gainDb !== route.gainDb
            ? 'pending' : activeRouteById.has(route.id) || activePairs.has(key) ? 'active' : 'saved';
    };
    const focusedRoutes = connectedOnly && effectiveFocusPairId ? routes.filter(route => {
        const source = sourceGroupByEndpoint.get(route.sourceEndpointId);
        const destination = destinationGroupByEndpoint.get(route.destinationEndpointId);
        return `${source?.id}|${destination?.id}` === effectiveFocusPairId;
    }) : routes;
    const linkedSources = new Set(focusedRoutes.map(route => route.sourceEndpointId));
    const linkedDestinations = new Set(focusedRoutes.map(route => route.destinationEndpointId));
    const allLinkedSources = new Set(routes.map(route => route.sourceEndpointId));
    const allLinkedDestinations = new Set(routes.map(route => route.destinationEndpointId));
    const allNodes = graphNodes(graphSourceGroups, graphDestinationGroups, graphSourceGroups, graphDestinationGroups);
    const allNodesByKey = new Map(allNodes.map(node => [node.key, node]));
    const nodeKeyByGroup = new Map(allNodes.flatMap(node => [
        ...node.outputs.map(group => [`source:${group.id}`, node.key]),
        ...node.inputs.map(group => [`destination:${group.id}`, node.key])
    ]));
    const groupKey = (side, group) => nodeKeyByGroup.get(`${side}:${group.id}`) || `${side}:${group.id}`;
    const appearanceKeyCounts = new Map();
    const applicationAppearanceKeys = new Map();
    for (const node of allNodes) {
        if (!['process', 'profile', 'saved'].includes(node.type)) continue;
        const key = `application:${processName(node)}`;
        applicationAppearanceKeys.set(node.key, key);
        appearanceKeyCounts.set(key, (appearanceKeyCounts.get(key) || 0) + 1);
    }
    const appearanceFor = nodeKey => {
        const applicationKey = applicationAppearanceKeys.get(nodeKey);
        return appearanceKeyCounts.get(applicationKey) === 1 ? applicationKey : nodeKey;
    };
    const portPresentation = new Map(allNodes.map(node => {
        const inputs = node.inputs.flatMap(group => group.endpoints);
        const outputs = node.outputs.flatMap(group => group.endpoints);
        const unusedCount = inputs.filter(port => !allLinkedDestinations.has(port.id)).length +
            outputs.filter(port => !allLinkedSources.has(port.id)).length;
        return [node.key, { unusedCount, compactByDefault: inputs.length + outputs.length > 8,
            preference: blockAppearance[appearanceFor(node.key)]?.showUnusedPorts }];
    }));
    const focusGroups = (groups, linked, side) => groups.map(group => {
        const ports = portPresentation.get(groupKey(side, group));
        const showUnused = ports?.preference ?? (group.alwaysVisible && !ports?.compactByDefault);
        return showUnused ? group : { ...group, endpoints: group.endpoints.filter(endpoint =>
            linked.has(endpoint.id) || endpoint.id === selectedSourceId) };
    });
    const searchableSources = focusGroups(graphSourceGroups, linkedSources, 'source');
    const searchableDestinations = selectedSourceId === TEST_SIGNAL_SOURCE_ID
        ? graphDestinationGroups : focusGroups(graphDestinationGroups, linkedDestinations, 'destination');
    const sources = withSearch(searchableSources, sourceSearch, testSignal?.active ? TEST_SIGNAL_SOURCE_ID : undefined);
    const destinations = withSearch(searchableDestinations, destinationSearch);
    const nodes = graphNodes(sources, destinations, graphSourceGroups, graphDestinationGroups);
    const showPortDisclosure = !sourceSearch.trim() && !destinationSearch.trim() && !effectiveFocusPairId &&
        selectedSourceId !== TEST_SIGNAL_SOURCE_ID;
    const sourceAppearance = route => {
        const group = sourceGroupByEndpoint.get(route.sourceEndpointId);
        return group && blockAppearance[appearanceFor(groupKey('source', group))];
    };
    const routeTypeFor = route => [route.sourceEndpointId, route.destinationEndpointId].some(id => id.startsWith('wasapi:')) ? 'wasapi' : 'asio';
    const defaultRouteLabel = route => {
        const side = stereoRouteSides.get(route.id);
        return `${routeTypeFor(route).toUpperCase()}${side ? ` ${side}` : ''}`;
    };
    const selectedNode = allNodes.find(node => node.key === selectedNodeKey);
    const selectedProcessName = selectedNode?.label.split(' · ')[0].trim();
    const assignedProfile = profiles.find(profile => profile.processName.toLocaleLowerCase() === selectedProcessName?.toLocaleLowerCase());
    const includesProfile = !!assignedProfile;
    const runtimePrefix = selectedNode?.key.startsWith('process:') ? `virtual:${selectedNode.key.slice(8)}:` : null;
    const profilePrefix = selectedProcessName ? `virtual:timoxvasio:app:${selectedProcessName.toLocaleLowerCase()}:` : null;
    const processRoutes = selectedNode ? routes.filter(route => [route.sourceEndpointId, route.destinationEndpointId]
        .some(id => (runtimePrefix && id.startsWith(runtimePrefix)) ||
            (profilePrefix && id.toLocaleLowerCase().startsWith(profilePrefix)))) : [];
    const transferTargets = selectedNode?.type === 'saved' ? allNodes.filter(node => node.type === 'process' &&
        processName({ label: node.label }) !== selectedProcessName?.toLocaleLowerCase()) : [];
    const transferPreview = transferTargetName && selectedProcessName
        ? transferProcessConnections(routes, selectedProcessName, transferTargetName) : null;
    React.useEffect(() => {
        if (!selectedNodeKey) return;
        setTransferTargetName('');
        const profile = profiles.find(item => item.processName.toLocaleLowerCase() === selectedProcessName?.toLocaleLowerCase());
        setProfileDraft({ inputChannels: profile?.inputChannels || 2, outputChannels: profile?.outputChannels || 2 });
    }, [selectedNodeKey, selectedProcessName, profiles]);
    const isCollapsed = (group, side) => {
        const node = allNodesByKey.get(groupKey(side, group));
        return !sourceSearch.trim() && !destinationSearch.trim() &&
            (collapsedGroups[groupKey(side, group)] ??
                (!connectedOnly && (node?.inputs.concat(node.outputs).reduce((count, item) => count + item.endpoints.length, 0) || group.endpoints.length) > 8));
    };
    const visibleSourceIds = new Set(sources.filter(group => !isCollapsed(group, 'source'))
        .flatMap(group => group.endpoints.map(endpoint => endpoint.id)));
    const visibleDestinationIds = new Set(destinations.filter(group => !isCollapsed(group, 'destination'))
        .flatMap(group => group.endpoints.map(endpoint => endpoint.id)));
    const sourceMap = new Map(sourceGroups.flatMap(group => group.endpoints.map(endpoint => [endpoint.id, group.kind])));
    const selectedKind = sourceMap.get(selectedSourceId);
    const selectedRoute = routes.find(route => route.id === selectedRouteId);
    const matrixSource = selectedRoute ? sourceGroupByEndpoint.get(selectedRoute.sourceEndpointId) : null;
    const matrixDestination = selectedRoute ? destinationGroupByEndpoint.get(selectedRoute.destinationEndpointId) : null;
    const matrixRoutes = matrixSource && matrixDestination ? routes.filter(route =>
        sourceGroupByEndpoint.get(route.sourceEndpointId)?.id === matrixSource.id &&
        destinationGroupByEndpoint.get(route.destinationEndpointId)?.id === matrixDestination.id) : [];
    React.useEffect(() => {
        if (!matrixOpen) return undefined;
        const trigger = matrixTriggerRef.current || graphRef.current;
        matrixCloseRef.current?.focus();
        const handleKeyDown = event => {
            if (event.key === 'Escape') setMatrixOpen(false);
            if (event.key === 'Tab') {
                event.preventDefault();
                matrixCloseRef.current?.focus();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            trigger?.focus();
        };
    }, [matrixOpen]);
    const selectedVisual = selectedRoute && routeVisuals[routeVisualKey(selectedRoute)];
    const selectedPalette = blockPalette(selectedRoute && sourceAppearance(selectedRoute)?.palette);
    const endpointNames = new Map([...sourceGroups, ...destinationGroups]
        .flatMap(group => group.endpoints.map(endpoint => [endpoint.id, endpoint.name])));
    const describeRoute = route => `${routeVisuals[routeVisualKey(route)]?.label ? `${routeVisuals[routeVisualKey(route)].label} · ` : ''}${endpointNames.get(route.sourceEndpointId) || route.sourceEndpointId} → ${endpointNames.get(route.destinationEndpointId) || route.destinationEndpointId}`;
    const bulkQuery = bulkSearch.trim().toLocaleLowerCase();
    const bulkVisibleRoutes = routes.filter(route => !bulkQuery || describeRoute(route).toLocaleLowerCase().includes(bulkQuery));
    const bulkSelectedRoutes = routes.filter(route => bulkSelectedKeys.includes(routeVisualKey(route)));
    const toggleBulkRoute = (key, selected) => setBulkSelectedKeys(current => selected
        ? [...new Set([...current, key])] : current.filter(item => item !== key));
    const routeVisible = route => visibleSourceIds.has(route.sourceEndpointId) && visibleDestinationIds.has(route.destinationEndpointId);
    const selectedRouteVisible = !!(selectedRoute && routeVisible(selectedRoute));
    const hiddenRouteCount = routes.filter(route => !routeVisible(route)).length;
    const openContextMenu = (event, kind, id = null) => {
        setContextMenu({ kind, id, x: Math.min(event.clientX, window.innerWidth - 250),
            y: Math.min(event.clientY, window.innerHeight - 250) });
    };
    React.useEffect(() => {
        if (!contextMenu) return undefined;
        contextMenuRef.current?.querySelector('button:not(:disabled)')?.focus();
        const dismiss = event => {
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            setContextMenu(null);
        };
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('keydown', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('keydown', dismiss);
        };
    }, [contextMenu]);
    const contextNode = contextMenu?.kind === 'node' ? allNodes.find(node => node.key === contextMenu.id) : null;
    const contextRoute = contextMenu?.kind === 'edge' ? routes.find(route => route.id === contextMenu.id) : null;
    const routesForNode = node => routes.filter(route => {
        const ids = [...node.inputs, ...node.outputs].flatMap(group => group.endpoints.map(endpoint => endpoint.id));
        const appPrefix = `virtual:timoxvasio:app:${node.label.split(' · ')[0].trim().toLocaleLowerCase()}:`;
        return [route.sourceEndpointId, route.destinationEndpointId].some(id =>
            ids.includes(id) || (node.type !== 'physical' && id.toLocaleLowerCase().startsWith(appPrefix)));
    });
    const contextNodeRoutes = contextNode ? routesForNode(contextNode) : [];
    const processDialogNode = allNodes.find(node => node.key === processDialogKey);
    const processDialogRoutes = processDialogNode ? routesForNode(processDialogNode) : [];
    const menuAction = callback => { setContextMenu(null); callback(); };
    const showAppearance = appearance => setContextMenu(current => ({ ...current, appearance }));
    const contextMenuInset = readThemeNumber('--space-2');
    const contextMenuTop = contextMenu ? Math.max(contextMenuInset, Math.min(contextMenu.y,
        window.innerHeight - readThemeNumber(contextMenu.appearance ? '--appearance-menu-height' : '--routing-menu-height'))) : contextMenuInset;
    const navigateContextMenu = event => {
        const { key } = event;
        if (key === 'ArrowRight' && event.target.getAttribute('aria-haspopup') === 'menu') {
            event.preventDefault();
            showAppearance(true);
        } else if (key === 'ArrowLeft' && contextMenu.appearance) {
            event.preventDefault();
            showAppearance(false);
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
            event.preventDefault();
            const items = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
            const index = items.indexOf(document.activeElement);
            const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 :
                (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
        }
    };
    const setAppearanceField = (nodeKeys, field, value) => {
        if (!nodeKeys.length) return;
        setBlockAppearance(current => {
            const next = { ...current };
            for (const nodeKey of nodeKeys) {
                const key = appearanceFor(nodeKey);
                next[key] = { palette: 'default', outgoing: 'default', ...next[key], [field]: value };
            }
            return next;
        });
    };
    const chooseAppearance = (field, value) => setAppearanceField([contextNode.key], field, value);
    const showConnectedPorts = blocks => {
        const keys = blocks.filter(node => {
            const ports = portPresentation.get(node.key);
            return node.type !== 'testSignal' && ports.unusedCount > 0 &&
                (ports.preference ?? (!ports.compactByDefault && [...node.inputs, ...node.outputs].some(group => group.alwaysVisible)));
        }).map(node => node.key);
        setAppearanceField(keys, 'showUnusedPorts', false);
    };

    const setAllGroupsCollapsed = collapsed => {
        setCollapsedGroups(Object.fromEntries([
            ...sourceGroups.map(group => [groupKey('source', group), collapsed]),
            ...destinationGroups.map(group => [groupKey('destination', group), collapsed])
        ]));
        if (collapsed) selectSource(null);
    };

    const showConnectionView = () => {
        setFocusPairId('');
        setSourceSearch(''); setDestinationSearch('');
        setAllGroupsCollapsed(false);
        showConnectedPorts(allNodes);
        selectSource(null);
    };

    const revealRoute = (route, focus = false) => {
        if (!route) return;
        const sourceGroup = sourceGroups.find(group => group.endpoints.some(endpoint => endpoint.id === route.sourceEndpointId));
        const destinationGroup = destinationGroups.find(group => group.endpoints.some(endpoint => endpoint.id === route.destinationEndpointId));
        if (!sourceGroup || !destinationGroup) return;
        onSelectRoute(route.id);
        setSourceSearch(focus ? sourceGroup.endpoints.find(endpoint => endpoint.id === route.sourceEndpointId).name : '');
        setDestinationSearch(focus ? destinationGroup.endpoints.find(endpoint => endpoint.id === route.destinationEndpointId).name : '');
        setCollapsedGroups(current => ({ ...current,
            [groupKey('source', sourceGroup)]: false,
            [groupKey('destination', destinationGroup)]: false
        }));
    };
    const revealSelectedRoute = () => revealRoute(selectedRoute);

    const connect = (destinationId, destinationKind) => {
        const sourceId = selectedSourceRef.current;
        if (disabled || !sourceId || !permitted(sourceMap.get(sourceId), destinationKind) || !isConnectionAllowed(sourceId, destinationId)) return;
        onToggleRoute(sourceId, destinationId);
        selectSource(null);
    };

    const renderPorts = (groups, side) => groups.map(group => <div className="patchbay-port-group" key={group.id}>
        {groups.length > 1 && <small>{group.id.startsWith('profile:') ? 'Channel profile' :
            group.id.startsWith('saved:') ? 'Configured ports' : 'Open ports'}</small>}
        <ul>{group.endpoints.map(endpoint => {
            const handleType = group.badgeType === 'wasapiApp' ? 'wasapiApp' : group.kind;
            const connected = side === 'destination' && allLinkedDestinations.has(endpoint.id);
            const invalid = side === 'destination' && selectedSourceId &&
                (!permitted(selectedKind, group.kind) || !isConnectionAllowed(selectedSourceId, endpoint.id));
            return <li key={endpoint.id}>
                <button type="button" className={`patchbay-port nodrag ${side}${selectedSourceId === endpoint.id ? ' selected' : ''}${connected ? ' linked' : ''}${selectedRoute && (side === 'source' ? selectedRoute.sourceEndpointId : selectedRoute.destinationEndpointId) === endpoint.id ? ' route-selected' : ''}`}
                    data-port-id={endpoint.id} data-side={side} disabled={disabled || !!invalid || group.readOnly}
                    aria-pressed={side === 'source' ? selectedSourceId === endpoint.id : undefined}
                    aria-label={side === 'source' ? `${group.label}, ${endpoint.name}, select as source` :
                        `${group.label}, ${endpoint.name}${connected ? ', connected' : ''}${selectedSourceId ? ', select as destination' : ''}`}
                    title={endpoint.name}
                    onClick={() => { if (group.readOnly) return; if (side === 'source') selectSource(endpoint.id);
                        else connect(endpoint.id, group.kind); }}>
                    {side === 'destination' && <Handle type="target" id={endpoint.id} position={Position.Left}
                        isConnectable={!disabled && !group.readOnly} className={`patchbay-flow-handle ${handleType}`} />}
                    <span>{shortPortName(endpoint)}</span>
                    {meters[endpoint.meterEndpointId || endpoint.id]?.peakDbfs != null && (() => {
                        const meter = meters[endpoint.meterEndpointId || endpoint.id];
                        const peak = meterPeakDbfs(meter);
                        const levelPercent = Math.max(0, Math.min(100, (peak + 90) / 90 * 100));
                        const signalPresent = peak > -90;
                        const lufs = meter.shortTermLufs;
                        return <span className={`patchbay-signal-meter${signalPresent ? ' present' : ''}`}
                            title={`Niveau de crête affiché : ${peak.toFixed(1)} dBFS. LUFS court terme : ${typeof lufs === 'number' ? `${lufs.toFixed(1)} LUFS` : 'mesure en cours (fenêtre de 3 s)'}.`}>
                            <span className="patchbay-signal-meter-track" aria-hidden="true">
                                <span style={{ width: `${levelPercent}%` }} />
                            </span>
                            <small className="patchbay-level">{peak.toFixed(0)} dBFS</small>
                            <small className="patchbay-lufs">{typeof lufs === 'number' ? `${lufs.toFixed(0)} LUFS` : '… LUFS'}</small>
                        </span>;
                    })()}
                    {side === 'source' && <Handle type="source" id={endpoint.id} position={Position.Right}
                        isConnectable={!disabled && !group.readOnly} className={`patchbay-flow-handle ${handleType}`} />}
                </button>
            </li>;
        })}</ul>
    </div>);

    const renderNode = node => {
        const groups = [...node.inputs, ...node.outputs];
        const collapsed = groups.length > 0 && isCollapsed(groups[0], node.inputs.length ? 'destination' : 'source');
        const nodeKey = node.key;
        const palette = blockPalette(blockAppearance[appearanceFor(nodeKey)]?.palette);
        const legacyGroup = node.outputs[0] || node.inputs[0];
        const legacySide = node.outputs.length ? 'source' : 'destination';
        const layout = nodeLayout[nodeKey] || nodeLayout[layoutKey(legacyGroup, legacySide)] || {};
        const endpointIds = new Set(groups.flatMap(group => group.endpoints.map(endpoint => endpoint.id)));
        const linkCount = focusedRoutes.filter(route => endpointIds.has(route.sourceEndpointId) || endpointIds.has(route.destinationEndpointId)).length;
        const fullNode = allNodesByKey.get(node.key) || node;
        const hasVisiblePorts = groups.some(group => group.endpoints.length > 0);
        const { unusedCount } = portPresentation.get(node.key);
        const showUnused = groups.reduce((count, group) => count + group.endpoints.length, 0) ===
            [...fullNode.inputs, ...fullNode.outputs].reduce((count, group) => count + group.endpoints.length, 0);
        const hasAllocatedAsioChannels = [...fullNode.inputs, ...fullNode.outputs].some(group =>
            group.kind.startsWith('virtual') && !group.id.startsWith('profile:') && !group.id.startsWith('saved:') && group.endpoints.length > 0);
        const profile = profiles.find(item => item.processName.toLocaleLowerCase() === processName(fullNode));
        const capacity = (side, field, routeField) => {
            const endpoints = fullNode[side].flatMap(group => group.endpoints);
            const channelKey = endpoint => endpoint.id.match(/:(\d+)$/)?.[1] || endpoint.id;
            const linked = new Set(routes.map(route => route[routeField]));
            const used = new Set(endpoints.filter(endpoint => linked.has(endpoint.id)).map(channelKey)).size;
            const available = Math.max(profile?.[field] || 0,
                ...endpoints.map(endpoint => Number(endpoint.id.match(/:(\d+)$/)?.[1]) || 0),
                new Set(endpoints.map(channelKey)).size);
            return { used, available };
        };
        const inputs = capacity('inputs', 'inputChannels', 'destinationEndpointId');
        const outputs = capacity('outputs', 'outputChannels', 'sourceEndpointId');
        const client = [...fullNode.inputs, ...fullNode.outputs].find(group => group.clientPid != null);
        const activity = client?.activity;
        const observed = activity?.available && activity.stable;
        const receivingCallbacks = observed && activity.state === 'running' && activity.callbackCount > 0 &&
            Number.isFinite(activity.lastCallbackAgeMs) && activity.lastCallbackAgeMs <= 500;
        const activityLabel = receivingCallbacks ? 'ASIO callbacks active' : observed ? 'No recent ASIO callback' : 'ASIO activity unavailable';
        return <section className={`patchbay-interface ${node.type}`} data-node-key={nodeKey} aria-label={layout.label || node.label}
            data-block-palette={palette?.accent ? palette.id : undefined}
            style={palette?.accent ? { '--block-accent': palette.accent, '--block-header': palette.header } : undefined}>
        <div className="patchbay-interface-title"><div className="patchbay-group-toggle">
            <button type="button" className="patchbay-disclosure-button nodrag" aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${layout.label || node.label}`}
            data-group-key={nodeKey} aria-expanded={!collapsed}
            disabled={!!(sourceSearch.trim() || destinationSearch.trim())}
            onClick={() => {
                setCollapsedGroups(current => ({ ...current, [nodeKey]: !collapsed }));
                if (collapsed) showConnectedPorts([fullNode]);
                if (!collapsed && endpointIds.has(selectedSourceId)) selectSource(null);
            }}>{collapsed ? '▸' : '▾'}</button>
            <RoutingTypeBadge type={node.type} direction={node.type === 'wasapiApp' ? 'copyIntoTimox' :
                node.type === 'wasapi' ? node.bridgeKind === 'render' ? 'outOfTimox' :
                    node.bridgeKind === 'endpointLoopback' ? 'copyIntoTimox' : 'inputIntoTimox' :
                    ['physical', 'process'].includes(node.type) ? 'duplex' : undefined} />
            <strong title={layout.label || node.label}>{layout.label || node.label}</strong>
            {client && onShowClientPerformance && <button type="button" className={`patchbay-activity nodrag nopan${receivingCallbacks ? ' active' : ''}`}
                aria-label={`Open Performance for ${layout.label || node.label} (${activityLabel})`}
                title={`${activityLabel} · View application counters`}
                onClick={() => onShowClientPerformance(client.clientDriverId, client.clientPid)} />}
            <span>{linkCount} {linkCount === 1 ? 'link' : 'links'}</span>
        </div>
        </div>
        {node.type === 'testSignal' && testSignal && <div className={`patchbay-test-controls nodrag${testSignal.active ? ' running' : ''}`} role="group" aria-label="Signal generator controls">
            <span role="status">{testSignalStatus}</span>
            <button type="button" onClick={testSignal.active ? onStopTestSignal : onStartTestSignal}>
                {testSignal.active ? 'Stop test signal' : 'Start test signal'}
            </button>
        </div>}
        <div className="patchbay-capacity" title="Connected channels / available channel capacity">
            {node.type === 'process' && !hasAllocatedAsioChannels ? 'ASIO client connected · no channels allocated' :
                node.type === 'process' && !hasVisiblePorts ? 'ASIO client connected · channels allocated, no linked ports shown' :
                    `In ${inputs.used}/${inputs.available} · Out ${outputs.used}/${outputs.available} used`}
        </div>
        {editingNodeKey === nodeKey && createPortal(<div className="routing-dialog-backdrop"><div className="routing-dialog" role="dialog" aria-modal="true" aria-label="Rename block">
        <h2>Rename block</h2><form className="patchbay-node-editor" onSubmit={event => {
            event.preventDefault();
            setNodeLayout(current => ({ ...current, [nodeKey]: { ...current[nodeKey], label: renameDraft.trim().slice(0, 60) } }));
            setEditingNodeKey(null);
        }}>
            <input autoFocus className="nodrag" aria-label={`Display name for ${node.label}`} maxLength="60" value={renameDraft}
                onChange={event => setRenameDraft(event.target.value)} />
            <button type="submit">Save</button><button type="button" onClick={() => setEditingNodeKey(null)}>Cancel</button>
        </form></div></div>, document.body)}
        {!collapsed && hasVisiblePorts && <div className={`patchbay-node-ports${node.inputs.length && node.outputs.length ? '' : ' single-sided'}`}>
            {node.inputs.length > 0 && <div className="patchbay-node-inputs"><span className="patchbay-port-heading">Inputs</span>{renderPorts(node.inputs, 'destination')}</div>}
            {node.outputs.length > 0 && <div className="patchbay-node-outputs"><span className="patchbay-port-heading">Outputs</span>{renderPorts(node.outputs, 'source')}</div>}
        </div>}
        {!collapsed && showPortDisclosure && unusedCount > 0 && node.type !== 'testSignal' &&
            <button type="button" className="patchbay-unused-ports nodrag nopan" aria-expanded={showUnused}
                aria-label={`${showUnused ? 'Hide' : 'Show'} ${unusedCount} unused ${unusedCount === 1 ? 'port' : 'ports'} on ${layout.label || node.label}`}
                onClick={() => {
                    setAppearanceField([node.key], 'showUnusedPorts', !showUnused);
                    if (showUnused && endpointIds.has(selectedSourceId) && !allLinkedSources.has(selectedSourceId)) selectSource(null);
                }}>{showUnused ? 'Hide unused ports' : `+${unusedCount} unused ${unusedCount === 1 ? 'port' : 'ports'}`}</button>}
    </section>;
    };

    const columnY = [30, 30, 30];
    const defaultNodeWidth = patchbayNodeWidth();
    const flowNodes = nodes.map(node => {
        const column = ['physical', 'wasapi', 'wasapiApp', 'testSignal'].includes(node.type) ? node.outputs.length ? 0 : 2 : 1;
        const groups = [...node.inputs, ...node.outputs];
        const portCount = groups.reduce((total, group) => total + group.endpoints.length, 0);
        const collapsed = groups.length && isCollapsed(groups[0], node.inputs.length ? 'destination' : 'source');
        const disclosureHeight = showPortDisclosure && portPresentation.get(node.key).unusedCount && node.type !== 'testSignal' ? 30 : 0;
        const blockHeight = (collapsed ? 66 : 82 + portCount * 35 + disclosureHeight) + (node.type === 'testSignal' ? 74 : 0);
        const base = { x: 30 + column * (defaultNodeWidth + 75), y: columnY[column] };
        columnY[column] += blockHeight + 36;
        const legacyGroup = node.outputs[0] || node.inputs[0];
        const layout = nodeLayout[node.key] || nodeLayout[layoutKey(legacyGroup, node.outputs.length ? 'source' : 'destination')] || {};
        const handleLayoutKey = collapsed ? 'collapsed' : [...node.inputs, ...node.outputs].map(group =>
            `${group.id}[${group.endpoints.map(endpoint => endpoint.id).join(',')}]`).join('|');
        return { id: node.key, type: 'patchbay', style: { width: defaultNodeWidth }, position: { x: layout.x ?? base.x + (layout.dx || 0),
            y: layout.y ?? base.y + (layout.dy || 0) }, data: { render: () => renderNode(node),
                layoutColumn: column, layoutHeight: blockHeight, handleLayoutKey },
            draggable: true, selectable: false };
    });
    const visibleNodeKeys = new Set(flowNodes.map(node => node.id));
    const visibleKey = flowNodes.map(node => node.id).sort().join('|') +
        `:${connectedOnly}:${effectiveFocusPairId}:${sourceSearch}:${destinationSearch}`;
    const cableHitWidth = readThemeNumber('--cable-hit-width');
    const cableArrowSize = readThemeNumber('--cable-arrow-size');
    const flowEdges = routes.filter(route => routeVisible(route)).map(route => {
        const sourceGroup = sourceGroupByEndpoint.get(route.sourceEndpointId);
        const destinationGroup = destinationGroupByEndpoint.get(route.destinationEndpointId);
        const source = sourceGroup && groupKey('source', sourceGroup);
        const target = destinationGroup && groupKey('destination', destinationGroup);
        if (!visibleNodeKeys.has(source) || !visibleNodeKeys.has(target)) return null;
        const state = routeState(route);
        const selected = route.id === selectedRouteId;
        const routeType = routeTypeFor(route);
        const stereoSide = stereoRouteSides.get(route.id);
        const sourceId = activeRouteById.get(route.id)?.sourceEndpointId ?? route.sourceEndpointId;
        const meter = meters[sourceId];
        const gainDb = route.gainDb ?? 0;
        const sourceLevel = meterPeakDbfs(meter);
        const routeLevel = sourceLevel + gainDb;
        const signalFlowing = Number.isFinite(sourceLevel) && state === 'active' && !route.mute && routeLevel > -90;
        const testSignalFlowing = testSignal?.active && route.sourceEndpointId === TEST_SIGNAL_SOURCE_ID && state === 'active' && !route.mute;
        const visual = routeVisuals[routeVisualKey(route)];
        const customLabel = visual?.label?.trim();
        const blockStyle = blockAppearance[appearanceFor(source)];
        const outgoing = OUTGOING_LINK_STYLES.find(preset => preset.id === visual?.outgoing)
            || OUTGOING_LINK_STYLES.find(preset => preset.id === blockStyle?.outgoing) || OUTGOING_LINK_STYLES[0];
        const color = cableColor(blockPalette(blockStyle?.palette), visual);
        const baseWidth = testSignalFlowing ? '--cable-width-test-signal' : selected ? '--cable-width-selected' :
            routeType === 'wasapi' ? (state === 'active' ? '--cable-width-wasapi' : '--cable-width-wasapi-saved') :
                state === 'active' ? '--cable-width-active' : '--cable-width-saved';
        const routeLufs = Number.isFinite(meter?.shortTermLufs) ? meter.shortTermLufs + gainDb : -60;
        const levelFraction = signalFlowing ? Math.min(1, Math.max(0, (routeLufs + 60) / 60)) : null;
        return { id: route.id, source, target, sourceHandle: route.sourceEndpointId,
            targetHandle: route.destinationEndpointId, type: 'routing-link', interactionWidth: cableHitWidth,
            reconnectable: !disabled, selected, animated: outgoing.id === 'default' && routeType === 'asio' && signalFlowing && !testSignalFlowing,
            markerEnd: outgoing.arrow ? { type: MarkerType.ArrowClosed, color: route.mute ? 'var(--cable-muted)' : color,
                width: cableArrowSize, height: cableArrowSize, markerUnits: 'userSpaceOnUse' } : undefined,
            className: `connection ${routeType}-link ${state}${route.mute ? ' muted' : ''}${selected ? ' selected' : selectedRouteId && !testSignalFlowing ? ' subdued' : ''}`,
            style: { stroke: color,
                strokeWidth: `var(${baseWidth})`,
                strokeDasharray: routeType === 'wasapi' ? 'none' : route.mute ? 'var(--cable-dash-muted)' : state === 'pending' ? 'var(--cable-dash-pending)' : undefined },
            data: { routeType, testSignalFlowing, outgoingStyle: outgoing.id, levelFraction, showFlow: outgoing.id === 'flow' && signalFlowing,
                meterCode: customLabel ? Array.from(customLabel).slice(0, 2).join('') : stereoSide || (routeType === 'wasapi' ? 'WA' : 'AS'),
                label: `${customLabel || defaultRouteLabel(route)}${route.gainDb > 0 ? ' ▲' : ''}` },
            ariaLabel: `${routeType === 'wasapi' ? 'WASAPI bridge' : 'ASIO'}${stereoSide ? ` ${stereoSide} channel` : ''}: ${describeRoute(route)}${testSignalFlowing ? ' · test signal flowing' : signalFlowing ? ' · estimated signal from source level and gain' : ''}` };
    }).filter(Boolean);
    const meterBundles = new Map(), circuitBundles = new Map();
    for (const edge of flowEdges) {
        const key = JSON.stringify([edge.source, edge.target].sort());
        const bundle = edge.data.outgoingStyle === 'level-meter' ? meterBundles :
            edge.data.outgoingStyle === 'circuit' ? circuitBundles : null;
        if (!bundle) continue;
        if (!bundle.has(key)) bundle.set(key, []);
        bundle.get(key).push(edge);
    }
    for (const bundle of circuitBundles.values()) {
        bundle.sort((a, b) => a.id.localeCompare(b.id)).forEach((edge, index) => { edge.data.circuitLane = index; });
    }
    for (const bundle of meterBundles.values()) {
        const span = Math.min(72, 32 * (bundle.length - 1));
        bundle.forEach((edge, index) => {
            const position = bundle.length === 1 ? 50 : 50 - span / 2 + span * index / (bundle.length - 1);
            edge.data.meterPosition = edge.source < edge.target ? position : 100 - position;
        });
    }
    const hasTestRoute = routes.some(route => route.sourceEndpointId === TEST_SIGNAL_SOURCE_ID);
    const testSignalStatus = !hasTestRoute ? 'Select Fixed sine, choose an output, then apply configuration.' :
        !testSignal?.active ? '1 kHz · −30 dBFS' : flowEdges.some(edge => edge.data.testSignalFlowing)
            ? 'Test signal running' : 'No active test route visible';
    // A collapsed block hides handles/cables, but remains connected for layout.
    const layoutEdges = routes.map(route => {
        const sourceGroup = sourceGroupByEndpoint.get(route.sourceEndpointId);
        const destinationGroup = destinationGroupByEndpoint.get(route.destinationEndpointId);
        const source = sourceGroup && groupKey('source', sourceGroup);
        const target = destinationGroup && groupKey('destination', destinationGroup);
        return visibleNodeKeys.has(source) && visibleNodeKeys.has(target) ? { source, target } : null;
    }).filter(Boolean);
    const validFlowConnection = connection => {
        const sourceGroup = sourceGroupByEndpoint.get(connection.sourceHandle);
        const destinationGroup = destinationGroupByEndpoint.get(connection.targetHandle);
        return !!sourceGroup && !!destinationGroup && permitted(sourceGroup.kind, destinationGroup.kind) &&
            isConnectionAllowed(connection.sourceHandle, connection.targetHandle);
    };
    const autoArrange = () => {
        const arranged = arrangePatchbayNodes(getNodes(), layoutEdges);
        setNodeLayout(current => {
            const next = { ...current };
            const models = new Map(nodes.map(node => [node.key, node]));
            for (const { id, position } of arranged) {
                const model = models.get(id);
                if (!model) continue;
                const group = model.outputs[0] || model.inputs[0];
                const previous = current[id] || current[layoutKey(group, model.outputs.length ? 'source' : 'destination')] || {};
                next[id] = { ...previous, ...position };
            }
            return next;
        });
        setLayoutResetVersion(current => current + 1);
    };

    return <div className="patchbay" style={{ '--selected-route-color': cableColor(selectedPalette, selectedVisual) }}>
        <div className="routing-view-tabs" role="tablist" aria-label="Routing views">
            {['graph', 'help'].map(tab => <button key={tab} type="button" role="tab" id={`${routingTabsId}-${tab}-tab`}
                aria-controls={`${routingTabsId}-${tab}-panel`} aria-selected={routingTab === tab} tabIndex={routingTab === tab ? 0 : -1}
                onClick={() => { setContextMenu(null); setRoutingTab(tab); }}
                onKeyDown={event => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const next = event.key === 'Home' ? 'graph' : event.key === 'End' ? 'help' : tab === 'graph' ? 'help' : 'graph';
                    setContextMenu(null); setRoutingTab(next);
                    document.getElementById(`${routingTabsId}-${next}-tab`)?.focus();
                }}>{tab === 'graph' ? 'Graph' : 'Help'}</button>)}
        </div>
        <div className="routing-view-panel" role="tabpanel" id={`${routingTabsId}-graph-panel`} aria-labelledby={`${routingTabsId}-graph-tab`} hidden={routingTab !== 'graph'}>
        <PatchbayGraphToolbar filtersActive={Boolean(sourceSearch.trim() || destinationSearch.trim() || effectiveFocusPairId)}
            onClearFilters={() => { setSourceSearch(''); setDestinationSearch(''); setFocusPairId(''); }}
            onExpandAll={showConnectionView} onCollapseAll={() => setAllGroupsCollapsed(true)}
            onRevealConnection={routes.length ? () => revealRoute(selectedRoute || routes[0], true) : undefined}
            hasSelection={Boolean(selectedSourceId)} onCancelSelection={() => selectSource(null)}
            onResetLayout={Object.keys(nodeLayout).length ? () => { setNodeLayout({}); setLayoutResetVersion(current => current + 1); } : undefined}
            onZoomOut={() => zoomOut()} onZoomIn={() => zoomIn()} onRecenter={() => fitView(graphFitOptions)}
            onAutoArrange={autoArrange} hasNodes={flowNodes.length > 0}
            profileCount={profiles.length} onShowProfiles={onShowProfiles}>
            <ChannelSearch label="Search sources" groups={searchableSources} value={sourceSearch} onChange={setSourceSearch} />
            <ChannelSearch label="Search destinations" groups={searchableDestinations} value={destinationSearch} onChange={setDestinationSearch} />
            {connectedOnly && connectionPairs.length > 0 && <label className="patchbay-focus">Connection pair
                <select value={effectiveFocusPairId} onChange={event => { setFocusPairId(event.target.value); setMatrixOpen(false); selectSource(null); }}>
                    <option value="">All saved connections</option>
                    {connectionPairs.map(pair => <option key={pair.id} value={pair.id}>{pair.label}</option>)}
                </select>
            </label>}
        </PatchbayGraphToolbar>
        <div className="patchbay-workspace">
        <div className="patchbay-flow" role="region" aria-label="Graphical connections"
            ref={graphRef}
            onContextMenu={event => {
                if (event.defaultPrevented) return;
                event.preventDefault();
                openContextMenu(event, 'pane');
            }}
            tabIndex="0" onKeyDown={event => {
                if (event.key === 'Escape') { selectSource(null); setContextMenu(null); }
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const block = event.target.closest('[data-node-key]');
                    if (block) {
                        const { left, bottom } = block.getBoundingClientRect();
                        openContextMenu({ clientX: left, clientY: bottom }, 'node', block.dataset.nodeKey);
                    } else setContextMenu({ kind: 'pane', x: 24, y: 140 });
                }
            }}>
            <PatchbayCanvas modelNodes={flowNodes} edges={flowEdges}
                visibleKey={flowNodes.length ? visibleKey : ''} layoutResetVersion={layoutResetVersion}
                disabled={disabled} validConnection={validFlowConnection}
                onSavePosition={(nodeId, position) => setNodeLayout(current => ({ ...current,
                    [nodeId]: { ...current[nodeId], x: position.x, y: position.y } }))}
                onConnect={connection => {
                    if (!disabled && validFlowConnection(connection))
                        onToggleRoute(connection.sourceHandle, connection.targetHandle);
                    selectSource(null);
                }}
                onReconnect={(edge, connection) => {
                    if (!disabled && validFlowConnection(connection))
                        onReconnectRoute(edge.id, connection.sourceHandle, connection.targetHandle);
                }}
                onEdgeClick={routeId => { setSelectedNodeKey(null); onSelectRoute(routeId); }}
                onPaneContextMenu={event => openContextMenu(event, 'pane')}
                onNodeContextMenu={(event, nodeId) => openContextMenu(event, 'node', nodeId)}
                onEdgeContextMenu={(event, routeId) => openContextMenu(event, 'edge', routeId)} />
            {!flowNodes.length && <div className="patchbay-flow-empty" role="status">
                <strong>No visible connections</strong>
                <span>{sourceSearch || destinationSearch ? 'The current search hides every port.' :
                    connectedOnly && routes.length ? 'This connection pair has no visible ports.' :
                        connectedOnly ? 'No connections are configured yet.' : 'No ports are currently available.'}</span>
                {(sourceSearch || destinationSearch) && <button type="button" onClick={() => {
                    setSourceSearch(''); setDestinationSearch('');
                }}>Clear searches</button>}

            </div>}
        </div>
        {(selectedNode || (selectedRoute && connectionDialogOpen) || bulkOpen) && createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
            if (event.target === event.currentTarget) {
                setSelectedNodeKey(null); setConnectionDialogOpen(false); setBulkOpen(false);
            }
        }}><aside className="patchbay-inspector patchbay-inspector-dialog" role="dialog" aria-modal="true"
            aria-label={selectedNode ? 'Process configuration' : bulkOpen ? 'Group connection appearance' : 'Connection properties'}>
            <div className="routing-dialog-heading"><h2>{selectedNode ? 'Process configuration' : bulkOpen ? 'Group connection appearance' : 'Connection properties'}</h2>
                <button type="button" onClick={() => { setSelectedNodeKey(null); setConnectionDialogOpen(false); setBulkOpen(false); }}>Close</button></div>
            {selectedNode ? <div className="patchbay-process-editor">
                <h3>{selectedNode.type === 'profile' ? 'Channel profile' :
                    selectedNode.type === 'saved' ? 'Process not open' : 'Process configuration'}</h3>
                <strong>{selectedNode.label}</strong>
                <p className="hint">{selectedNode.type === 'profile' ? 'This channel profile is waiting for the application to open.' :
                    selectedNode.type === 'saved' ? 'These connections belong to this executable name. They will activate when that process opens the matching ASIO channels.' :
                    'Assign channel capacity to this process. The profile applies to this executable when it next opens ASIO.'}</p>
                {selectedNode.type === 'process' && <>
                    <label>Input channels<input aria-label="Process profile input channels" type="number" min="1" max="256"
                        value={profileDraft.inputChannels} onChange={event => setProfileDraft(current => ({ ...current,
                            inputChannels: Number(event.target.value) }))} /></label>
                    <label>Output channels<input aria-label="Process profile output channels" type="number" min="1" max="256"
                        value={profileDraft.outputChannels} onChange={event => setProfileDraft(current => ({ ...current,
                            outputChannels: Number(event.target.value) }))} /></label>
                    <button type="button" disabled={disabled || processBusy || !Number.isInteger(profileDraft.inputChannels) ||
                        !Number.isInteger(profileDraft.outputChannels) || profileDraft.inputChannels < 1 ||
                        profileDraft.outputChannels < 1 || profileDraft.inputChannels > 256 || profileDraft.outputChannels > 256}
                        onClick={async () => {
                            setProcessBusy(true); setProcessNotice('');
                            try { await onAssignProfile(selectedProcessName, profileDraft);
                                setProcessNotice('Profile saved. Restart the application to use the new channel capacity.'); }
                            catch (error) { setProcessNotice(error.message); }
                            finally { setProcessBusy(false); }
                        }}>{assignedProfile ? 'Update assigned profile' : 'Assign profile to this process'}</button>
                </>}
                <p className="hint">{processRoutes.length} saved {processRoutes.length === 1 ? 'connection' : 'connections'} belong to this executable.</p>
                {selectedNode.type === 'saved' && processRoutes.length > 0 && transferTargets.length > 0 &&
                    <div className="process-connection-transfer">
                        <label>Move saved connections to an open process
                            <select value={transferTargetName} onChange={event => setTransferTargetName(event.target.value)}>
                                <option value="">Choose a process</option>
                                {transferTargets.map(node => <option key={node.key} value={node.label.split(' · ')[0].trim()}>{node.label}</option>)}
                            </select>
                        </label>
                        <button type="button" disabled={disabled || !transferTargetName}
                            onClick={() => {
                                onTransferProcessConnections(selectedProcessName, transferTargetName);
                                setSelectedNodeKey(null);
                            }}>Move {processRoutes.length} connections to draft</button>
                        {transferPreview && <p className="hint">{transferPreview.moved - transferPreview.duplicates} new links; {transferPreview.duplicates} already exist on the target and keep their current settings.</p>}
                        <p className="hint">The old executable name is replaced in these connections. Review the draft before applying it.</p>
                    </div>}
                {(processRoutes.length > 0 || (includesProfile && assignedProfile)) && <>
                    <button type="button" className="remove-process-configuration" disabled={disabled || processBusy}
                        onClick={() => setConfirmProcessRemoval(true)}>Remove this configuration…</button>
                    {confirmProcessRemoval && <div className="process-remove-confirm" role="alert">
                        <p>Remove {processRoutes.length} saved {processRoutes.length === 1 ? 'connection' : 'connections'}{includesProfile && assignedProfile ? ' and the assigned profile' : ''}? Audio routing will briefly pause. The Windows process stays open.</p>
                        <button type="button" disabled={processBusy} onClick={async () => {
                            setProcessBusy(true); setProcessNotice('');
                            try { await onRemoveProcessConfiguration({ processName: selectedProcessName,
                                runtimePrefix, includeProfile: includesProfile });
                                setConfirmProcessRemoval(false); setSelectedNodeKey(null); }
                            catch (error) { setProcessNotice(error.message); }
                            finally { setProcessBusy(false); }
                        }}>{includesProfile && assignedProfile ? 'Remove connections and profile' : 'Remove process connections'}</button>
                        <button type="button" onClick={() => setConfirmProcessRemoval(false)}>Cancel</button>
                    </div>}
                </>}
                {processNotice && <p className="patchbay-status" role="status">{processNotice}</p>}
            </div> : <>
            {bulkOpen ? <div className="bulk-route-editor">
                <label className="bulk-route-search">Find connections
                    <input value={bulkSearch} onChange={event => setBulkSearch(event.target.value)} placeholder="Label or channel" />
                </label>
                <div className="bulk-route-list" role="group" aria-label="Connections to customize">
                    {bulkVisibleRoutes.length ? bulkVisibleRoutes.map(route => <label key={routeVisualKey(route)}>
                        <input className="bulk-route-checkbox" type="checkbox"
                            checked={bulkSelectedKeys.includes(routeVisualKey(route))}
                            onChange={event => { toggleBulkRoute(routeVisualKey(route), event.target.checked); setBulkNotice(''); }} />
                        <span>{describeRoute(route)}</span>
                    </label>) : <p>No matching connections.</p>}
                </div>
                <div className="bulk-route-actions">
                    <button type="button" onClick={() => setBulkSelectedKeys(current =>
                        [...new Set([...current, ...bulkVisibleRoutes.map(routeVisualKey)])])} disabled={!bulkVisibleRoutes.length}>Select shown</button>
                    <button type="button" onClick={() => setBulkSelectedKeys([])} disabled={!bulkSelectedRoutes.length}>Clear selection</button>
                </div>
                <p className="bulk-route-count">{bulkSelectedRoutes.length} {bulkSelectedRoutes.length === 1 ? 'connection' : 'connections'} selected</p>
                <label className="bulk-property-toggle"><input type="checkbox" checked={bulkUseLabel}
                    onChange={event => setBulkUseLabel(event.target.checked)} /> Apply label</label>
                <input className="bulk-label-input" aria-label="New connection label" maxLength="60" value={bulkLabel} placeholder="e.g. Headphone"
                    onChange={event => { setBulkLabel(event.target.value); setBulkUseLabel(true); setBulkNotice(''); }} />
                <label className="bulk-property-toggle"><input type="checkbox" checked={bulkUseColor}
                    onChange={event => setBulkUseColor(event.target.checked)} /> Restore block cable colors</label>
                <button type="button" className="bulk-apply"
                    disabled={!bulkSelectedRoutes.length || (!bulkUseLabel && !bulkUseColor)}
                    onClick={() => {
                        onBulkChangeRouteVisuals(bulkSelectedRoutes, {
                            ...(bulkUseLabel ? { label: bulkLabel.slice(0, 60) } : {}),
                            ...(bulkUseColor ? { variant: null } : {})
                        });
                        setBulkNotice(`Appearance updated for ${bulkSelectedRoutes.length} ${bulkSelectedRoutes.length === 1 ? 'connection' : 'connections'}.`);
                    }}>Apply appearance to selected</button>
                <p className="route-visual-note">Appearance only · audio routes are unchanged.</p>
                {bulkNotice && <p className="bulk-notice" role="status">{bulkNotice}</p>}
            </div> : <>
            <p className="patchbay-status" aria-live="polite">{selectedSourceId
                ? 'Source selected. Choose a compatible destination; press Escape to cancel.'
                : selectedRoute
                    ? `Selected connection: ${selectedVisual?.label ? `${selectedVisual.label} · ` : ''}${endpointNames.get(selectedRoute.sourceEndpointId) || selectedRoute.sourceEndpointId} → ${endpointNames.get(selectedRoute.destinationEndpointId) || selectedRoute.destinationEndpointId}${selectedRouteVisible ? '.' : ' (hidden by collapsed groups or filters).'}`
                    : `${routes.length} configured ${routes.length === 1 ? 'connection' : 'connections'}${hiddenRouteCount ? `; ${hiddenRouteCount} hidden by collapsed groups or filters` : ''}.`}</p>
            {selectedRoute ? <div className="patchbay-selection-actions">
            <div className="connection-state" aria-label="Selected connection state">
                <strong className={`connection-status ${routeState(selectedRoute)}`}>{routeState(selectedRoute) === 'active' ? '● Active' :
                    routeState(selectedRoute) === 'saved' ? '◉ Saved · waiting for channels' : '◌ Pending application'}</strong>
                <span>{selectedRoute.mute ? 'Muted' : 'Sound enabled'}</span>
                <span>{selectedRoute.gainDb > 0 ? `▲ +${selectedRoute.gainDb} dB gain` : `${selectedRoute.gainDb ?? 0} dB gain`}</span>
            </div>
            <div className="route-visual-editor">
                <label>Connection label
                    <RouteLabelInput key={routeVisualKey(selectedRoute)} label={selectedVisual?.label} defaultLabel={defaultRouteLabel(selectedRoute)}
                        onChange={value => onChangeRouteVisual(selectedRoute, 'label', value)} />
                </label>
                <label>Connection style
                    <select value={selectedVisual?.outgoing || ''} onChange={event => onChangeRouteVisual(selectedRoute, 'outgoing', event.target.value)}>
                        <option value="">Follow source block</option>
                        {OUTGOING_LINK_STYLES.map(style => <option key={style.id} value={style.id}>{style.label}</option>)}
                    </select>
                </label>
                <fieldset className="route-color-variants"><legend>Connection color · {selectedPalette.label}</legend>
                    <div className="route-color-swatches">
                        {[selectedPalette.cable, ...cableVariants(selectedPalette)].map((color, index) => {
                            const variant = index === 0 ? null : index - 1;
                            const label = index ? `Variant ${index}` : 'Block color';
                            return <button key={label} type="button" title={label} aria-label={label}
                                aria-pressed={cableVariant(selectedVisual) === variant} style={{ '--swatch': color }}
                                onClick={() => onChangeRouteVisual(selectedRoute, 'variant', variant)} />;
                        })}
                    </div>
                </fieldset>
                <span className="route-visual-note">Appearance only · saved locally for this source and destination.</span>
            </div>
            <div className="route-audio-editor">
                <label>Gain (dB)
                    <input className="route-gain-input" type="number" min="-120" max="24" step="0.1"
                        disabled={disabled} value={selectedRoute.gainDb ?? 0}
                        onChange={event => onEditRoute(selectedRoute.id, 'gainDb', Number(event.target.value))} />
                </label>
                <label className="route-mute-label"><input className="route-mute-input" type="checkbox"
                    disabled={disabled} checked={!!selectedRoute.mute}
                    onChange={event => onEditRoute(selectedRoute.id, 'mute', event.target.checked)} /> Mute</label>
            </div>
            {!selectedRouteVisible && <button type="button" className="reveal-selected-connection" onClick={revealSelectedRoute}>
                Show selected connection
            </button>}
            <button type="button" className="inspect-connection-matrix" ref={matrixTriggerRef} aria-haspopup="dialog"
                onClick={() => setMatrixOpen(true)}>Inspect channel matrix</button>
            <button type="button" className="remove-selected-connection" disabled={disabled}
                onClick={() => {
                    onToggleRoute(selectedRoute.sourceEndpointId, selectedRoute.destinationEndpointId);
                    setConnectionDialogOpen(false);
                    onSelectRoute(null);
                }}>Remove selected connection</button>
            </div> : <p className="patchbay-inspector-empty">Select a cable or choose a connection above to edit it.</p>}
            </>}
            </>}
        </aside></div>, document.body)}
        </div>
        {matrixOpen && matrixSource && matrixDestination && createPortal(<div className="connection-matrix-backdrop" onMouseDown={event => {
            if (event.target === event.currentTarget) setMatrixOpen(false);
        }}>
            <div className="connection-matrix" role="dialog" aria-modal="true" aria-labelledby="connection-matrix-title">
                <div className="connection-matrix-header"><div>
                    <h2 id="connection-matrix-title">Channel matrix</h2>
                    <p>{matrixSource.label} → {matrixDestination.label}</p>
                </div><button type="button" ref={matrixCloseRef} onClick={() => setMatrixOpen(false)} aria-label="Close channel matrix">Close</button></div>
                <div className="connection-matrix-scroll"><table><thead><tr><th scope="col">Output / input</th>
                    {matrixDestination.endpoints.map(endpoint =>
                        <th key={endpoint.id} scope="col" title={endpoint.name}>{endpoint.name}</th>)}</tr></thead><tbody>
                    {matrixSource.endpoints.map(source =>
                        <tr key={source.id}><th scope="row" title={source.name}>{source.name}</th>
                            {matrixDestination.endpoints.map(destination => {
                                const linked = matrixRoutes.some(route => route.sourceEndpointId === source.id && route.destinationEndpointId === destination.id);
                                return <td key={destination.id}><button type="button" className={`connection-matrix-cell${linked ? ' linked' : ''}`}
                                    disabled={disabled} aria-pressed={linked}
                                    aria-label={`${linked ? 'Remove' : 'Add'} ${source.name} to ${destination.name}`}
                                    onClick={() => onToggleRoute(source.id, destination.id)}>{linked ? '●' : '·'}</button></td>;
                            })}</tr>)}</tbody></table></div>
            </div></div>, document.body)}
        {processDialogNode && createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
            if (event.target === event.currentTarget) setProcessDialogKey(null);
        }}><div className="routing-dialog" role="dialog" aria-modal="true" aria-label="Process connections">
            <div className="routing-dialog-heading"><h2>{processDialogNode.label} · Connections</h2>
                <button type="button" onClick={() => setProcessDialogKey(null)}>Close</button></div>
            <p className="hint">Choose one connection to edit or remove. Removing changes the draft until you apply the configuration.</p>
            <div className="process-dialog-routes">{processDialogRoutes.map(route => <div key={route.id}>
                <span>{describeRoute(route)}</span>
                <button type="button" onClick={() => { setSelectedNodeKey(null); setBulkOpen(false);
                    onSelectRoute(route.id); setConnectionDialogOpen(true); setProcessDialogKey(null); }}>Edit…</button>
                <button type="button" disabled={disabled} onClick={() =>
                    onToggleRoute(route.sourceEndpointId, route.destinationEndpointId)}>Remove</button>
            </div>)}</div>
        </div></div>, document.body)}
        {contextMenu && createPortal(<div className="patchbay-context-menu" role="menu" ref={contextMenuRef}
            aria-label={contextMenu.appearance ? 'Block appearance' : contextMenu.kind === 'pane' ? 'Graph actions' :
                contextMenu.kind === 'node' ? contextNode?.type === 'process' ? 'Process actions' : 'Block actions' : 'Connection actions'}
            style={{ left: Math.max(contextMenuInset, contextMenu.x), top: contextMenuTop, maxHeight: `calc(100vh - ${contextMenuTop}px - var(--space-2))` }}
            onKeyDown={navigateContextMenu}
            onPointerDown={event => event.stopPropagation()}>
            {contextMenu.appearance && contextNode ? <BlockAppearanceMenu node={contextNode}
                appearance={blockAppearance[appearanceFor(contextNode.key)]} onChoose={chooseAppearance} onBack={() => showAppearance(false)} /> : <>
            {contextMenu.kind === 'pane' && <button type="button" role="menuitem"
                onClick={() => menuAction(onCreateConnection)}>Create a new connection</button>}
            {contextMenu.kind === 'pane' && testSignal && onAddSignalGenerator && !sourceGroupByEndpoint.has(TEST_SIGNAL_SOURCE_ID) &&
                <button type="button" role="menuitem" disabled={disabled} onClick={() => menuAction(() => {
                    setSourceSearch('');
                    onAddSignalGenerator();
                })}>Add signal generator</button>}
            {contextMenu.kind === 'pane' && onCreateBridge && <button type="button" role="menuitem" disabled={disabled}
                onClick={() => menuAction(onCreateBridge)}>Add Windows audio bridge…</button>}
            {contextMenu.kind === 'pane' && onConfigurePwar && <button type="button" role="menuitem"
                onClick={() => menuAction(onConfigurePwar)}>Manage PWAR client…</button>}
            {contextMenu.kind === 'pane' && onShowNativeAudio && <button type="button" role="menuitem"
                onClick={() => menuAction(onShowNativeAudio)}>Native Windows audio status…</button>}
            {contextMenu.kind === 'pane' && <button type="button" role="menuitem"
                onClick={() => menuAction(() => onShowProcessDetail(null))}>Process and channel detail</button>}
            {contextMenu.kind === 'pane' && routes.length > 0 && <button type="button" role="menuitem"
                onClick={() => menuAction(() => { setBulkSelectedKeys([]); setSelectedNodeKey(null);
                    setConnectionDialogOpen(false); setBulkOpen(true); })}>Edit appearance of several connections…</button>}
            {contextNode && <button type="button" className="routing-appearance-entry" role="menuitem" aria-haspopup="menu"
                onClick={() => showAppearance(true)}>Appearance…</button>}
            {contextNode?.readOnly && <><strong>{contextNode.label}</strong><p>Internal routing reported by SCMixer.</p></>}
            {contextNode && !contextNode.readOnly && <>
                <strong>{contextNode.label}</strong>
                <button type="button" role="menuitem" onClick={() => menuAction(() => {
                    const layout = nodeLayout[contextNode.key] || {};
                    setEditingNodeKey(contextNode.key);
                    setRenameDraft(layout.label || contextNode.label);
                })}>Rename block…</button>
                {!['physical', 'wasapi', 'wasapiApp', 'testSignal'].includes(contextNode.type) && <>
                <button type="button" role="menuitem" onClick={() => menuAction(() => {
                    setSelectedNodeKey(contextNode.key); setConnectionDialogOpen(false);
                    setBulkOpen(false); setConfirmProcessRemoval(false); setProcessNotice('');
                    onSelectRoute(null);
                })}>Configure process…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    onCreateConnection(contextNode.label.split(' · ')[0].trim()))}>Add a connection…</button>
                <button type="button" role="menuitem" disabled={!contextNodeRoutes.length}
                    onClick={() => menuAction(() => setProcessDialogKey(contextNode.key))}>Remove a connection…</button>
                <button type="button" role="menuitem" disabled={!contextNodeRoutes.length}
                    onClick={() => menuAction(() => setProcessDialogKey(contextNode.key))}>Modify a connection…</button>
                <button type="button" role="menuitem" disabled={!contextNodeRoutes.length}
                    onClick={() => menuAction(() => { setBulkSelectedKeys(contextNodeRoutes.map(routeVisualKey));
                        setBulkOpen(true); setSelectedNodeKey(null); })}>Edit appearance of process connections…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    onShowProcessDetail(contextNode.label.split(' · ')[0].trim()))}>Process and channel detail</button>
                </>}
                {contextNode.type === 'physical' && <button type="button" role="menuitem"
                    onClick={() => menuAction(onCreateConnection)}>Add a connection…</button>}
                {contextNode.type === 'testSignal' && <button type="button" role="menuitem"
                    onClick={() => menuAction(() => selectSource(TEST_SIGNAL_SOURCE_ID))}>Select as source</button>}
                {['wasapi', 'wasapiApp'].includes(contextNode.type) && <>
                    <button type="button" role="menuitem" disabled={disabled} onClick={() => menuAction(() => onEditBridge(contextNode.bridgeId))}>Configure Windows audio bridge…</button>
                    <button type="button" role="menuitem" disabled={disabled} onClick={() => menuAction(() => onRemoveBridge(contextNode.bridgeId))}>Remove Windows audio bridge…</button>
                    <button type="button" role="menuitem" disabled={disabled} onClick={() => menuAction(onCreateConnection)}>Add a connection…</button>
                </>}
            </>}
            {contextRoute && <>
                <strong>{describeRoute(contextRoute)}</strong>
                <button type="button" role="menuitem" onClick={() => menuAction(() => {
                    setSelectedNodeKey(null); setBulkOpen(false); onSelectRoute(contextRoute.id);
                    setConnectionDialogOpen(true);
                })}>Edit this connection…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() => {
                    setSelectedNodeKey(null); setBulkOpen(false); setConnectionDialogOpen(false);
                    onSelectRoute(contextRoute.id); setMatrixOpen(true);
                })}>Inspect channel matrix</button>
                <button type="button" role="menuitem" disabled={disabled}
                    onClick={() => menuAction(() => onEditRoute(contextRoute.id, 'mute', !contextRoute.mute))}>
                    {contextRoute.mute ? 'Unmute this connection' : 'Mute this connection'}</button>
                <button type="button" role="menuitem" disabled={disabled}
                    onClick={() => menuAction(() => {
                        onToggleRoute(contextRoute.sourceEndpointId, contextRoute.destinationEndpointId);
                        setConnectionDialogOpen(false);
                        if (selectedRouteId === contextRoute.id) onSelectRoute(null);
                    })}>Remove this connection</button>
            </>}
            </>}
        </div>, document.body)}
        </div>
        <div className="routing-view-panel" role="tabpanel" id={`${routingTabsId}-help-panel`} aria-labelledby={`${routingTabsId}-help-tab`} hidden={routingTab !== 'help'}>
            <RoutingHelp />
        </div>
    </div>;
}
