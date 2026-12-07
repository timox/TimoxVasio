import React, { useRef, useState } from 'react';
import RoutingHelp from './RoutingHelp';
import { createPortal } from 'react-dom';
import { ReactFlow, ReactFlowProvider, Background, MarkerType, MiniMap, useNodesState, useReactFlow, useUpdateNodeInternals } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { readThemeNumber } from './theme/read-theme-token';
import { routeVisualKey } from './route-visuals';
import { OUTGOING_LINK_STYLES, blockPalette, cableColor, cableVariant, cableVariants, readBlockAppearance, saveBlockAppearance } from './routing-appearance';
import { transferProcessConnections } from './process-connection-transfer';
import { arrangePatchbayNodes, patchbayNodeWidth } from './patchbay-layout';
import RoutingEdge from './RoutingEdge';
import PatchbayNode from './PatchbayNode';
import PatchbayContextMenu from './PatchbayContextMenu';
import { meterPeakDbfs, processName } from './patchbay-rules';
import { belongsToApplication, describeEndpoint, isWasapiEndpoint, meterFraction, routeAllowed, signalPresent, stereoPair } from './audio-capabilities';
import { usePatchbayLayout } from './patchbay-layout-preferences';
import { useCableLabelLayout } from './patchbay-label-layout';
import PatchbayGraphToolbar from './PatchbayGraphToolbar';
import AttachmentZone, { attachmentZoneHeight, clearAttachmentZones, placeAttachmentZones } from './AttachmentZone';
import PluginCard from './PluginCard';

const emptyProfiles = [];
export const TEST_SIGNAL_SOURCE_ID = 'test-signal:source';
const channelSearchName = (group, endpoint) => `${group.label} ${endpoint.name}`;

const withSearch = (groups, search, keepGroupId) => {
    const query = search.trim().toLocaleLowerCase();
    return groups.map(group => ({ ...group, endpoints: group.endpoints.filter(endpoint =>
        !query || group.id === keepGroupId || `${channelSearchName(group, endpoint)} ${group.report?.displayName || ''} ${endpoint.channel || ''}`.toLocaleLowerCase().includes(query)) }))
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
const flowNodeTypes = { patchbay: PatchbayFlowNode, 'attachment-zone': AttachmentZone, 'plugin-card': PluginCard };
const flowEdgeTypes = { 'routing-link': RoutingEdge };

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
    const [nodes, setNodes, applyNodeChanges] = useNodesState(modelNodes);
    // Zones follow the measured size of their block: placed again whenever it changes.
    const onNodesChange = React.useCallback(changes => {
        applyNodeChanges(changes);
        if (changes.some(change => change.type === 'dimensions')) setNodes(placeAttachmentZones);
    }, [applyNodeChanges, setNodes]);
    const previousResetVersion = useRef(layoutResetVersion);
    React.useEffect(() => {
        const resetPositions = previousResetVersion.current !== layoutResetVersion;
        previousResetVersion.current = layoutResetVersion;
        setNodes(current => {
            const existing = new Map(current.map(node => [node.id, node]));
            return placeAttachmentZones(modelNodes.map(node => {
                const old = existing.get(node.id);
                return old ? { ...old, ...node,
                    position: resetPositions || node.parentId ? node.position : old.position,
                    measured: old.measured } : node;
            }));
        });
    }, [modelNodes, layoutResetVersion, setNodes]);
    // A zone that appears, grows or is dropped over blocks pushes them under it; once a drag ends.
    React.useEffect(() => {
        if (nodes.some(node => node.dragging)) return;
        const moved = clearAttachmentZones(nodes);
        if (!moved.size) return;
        setNodes(current => current.map(node => moved.has(node.id) ? { ...node, position: moved.get(node.id) } : node));
        moved.forEach((position, id) => onSavePosition(id, position));
    }, [nodes, setNodes, onSavePosition]);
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
        onNodeContextMenu={(event, node) => { event.preventDefault(); if (!node.data.hostOnly) onNodeContextMenu(event, node.id); }}
        onEdgeContextMenu={(event, edge) => { event.preventDefault(); onEdgeContextMenu(event, edge.id); }}>
        <PatchbayHandleLayoutUpdater modelNodes={modelNodes} />
        <Background color="var(--routing-grid)" gap={readThemeNumber('--graph-grid-gap')} />
        {nodes.length > 0 && <MiniMap ariaLabel="Routing minimap" nodeColor="var(--routing-outline)"
            bgColor="var(--surface-card)" maskColor="transparent" maskStrokeColor="var(--accent)"
            style={{ width: readThemeNumber('--routing-map-width') || undefined,
                height: readThemeNumber('--routing-map-height') || undefined }}
            maskStrokeWidth={readThemeNumber('--routing-map-viewport-stroke') || undefined} />}
        <PatchbayAutoFit visibleKey={visibleKey ? `${visibleKey}:${layoutResetVersion}` : ''} />
    </ReactFlow>;
};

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
        if (group.physicalDriverId) return `physical:${group.physicalDriverId}`;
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
        if (!nodes.has(key)) nodes.set(key, { key, label: group.physicalDriverName || group.label, type: group.clientRoutingNodeKey ? 'scmixer' : group.id.startsWith('profile:') ? 'profile' :
            group.id.startsWith('saved:') ? 'saved' :
            group.badgeType || (group.bridgeId ? 'wasapi' : group.kind.startsWith('physical') ? 'physical' : 'process'),
            bridgeId: group.bridgeId, bridgeKind: group.bridgeKind, physicalDriverId: group.physicalDriverId,
            readOnly: !!group.readOnly, inputs: [], outputs: [] });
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
    const byPid = new Map();
    for (const report of reports || []) {
        if (!byPid.has(report.processId)) byPid.set(report.processId, []);
        byPid.get(report.processId).push(report);
    }
    const annotate = (groups, input) => groups.map(group => {
        if (group.kind !== (input ? 'virtual-input' : 'virtual-output')) return group;
        const pid = group.clientPid ?? group.endpoints.map(port => describeEndpoint(port).processId).find(id => id != null);
        const publications = byPid.get(pid);
        if (!publications) return group;
        const report = publications.find(item => item.attachment) || publications.find(item => item.displayName) || publications[0];
        const ports = publications.flatMap(item => (input ? item.sources : item.outputs) || []);
        const channels = input ? 'inputChannels' : 'outputChannels';
        const endpoints = group.endpoints.map(endpoint => {
            const names = ports.filter(port => port[channels].includes(endpoint.channel)).map(port => port.active === false && report.attachment
                ? (input ? 'IN : son de la piste du DAW' : 'OUT : reste sur la piste du DAW') : port.name);
            return names.length ? { ...endpoint, name: `${[...new Set(names)].join(' / ')} · ${input ? 'In' : 'Out'} ${endpoint.channel}` } : endpoint;
        });
        return { ...group, report, alwaysVisible: true, endpoints };
    });
    return { sources: annotate(sourceGroups, false), destinations: annotate(destinationGroups, true) };
};

export default function RoutingPatchbay(props) {
    return <ReactFlowProvider><RoutingGraph {...props} /></ReactFlowProvider>;
}

function RoutingGraph({ sourceGroups = [], destinationGroups = [], routes = [], onToggleRoute,
    clientRoutings = [], routingCapabilities, endpointIndex,
    testSignal, onAddSignalGenerator, onStartTestSignal = () => {}, onStopTestSignal = () => {},
    onReconnectRoute = () => {},
    selectedRouteId = null, onSelectRoute = () => {}, routeVisuals = {}, onChangeRouteVisual = () => {},
    onBulkChangeRouteVisuals = () => {}, onEditRoute = () => {}, confirmedRoutes = [], activeRoutes = [],
    meters = {}, disabled = false, profiles = emptyProfiles, onAssignProfile = async () => {},
    onShowProfiles = () => {}, configurationActions, configurationNotice,
    onRemoveProcessConfiguration = async () => {}, onTransferProcessConnections = () => {},
    onCreateConnection = () => {}, onShowProcessDetail = () => {}, onShowClientPerformance,
    onCreateBridge, onShowNativeAudio, onConfigurePwar, onEditBridge = () => {}, onRemoveBridge = () => {}, isConnectionAllowed = () => true }) {
    const { getNodes, updateNode, zoomIn, zoomOut, fitView } = useReactFlow();
    const [contextMenu, setContextMenu] = useState(null);
    const contextMenuRef = useRef(null);
    const contextMenuTrigger = useRef(null);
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
    const [nodeLayout, setNodeLayout] = usePatchbayLayout();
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
        const sourcePort = sourceGroup?.endpoints.find(endpoint => endpoint.id === route.sourceEndpointId);
        const destinationPort = destinationGroup?.endpoints.find(endpoint => endpoint.id === route.destinationEndpointId);
        const sourceChannel = sourcePort?.channel;
        const destinationChannel = destinationPort?.channel;
        if (!Number.isInteger(sourceChannel) || !Number.isInteger(destinationChannel)) continue;
        const key = `${sourceGroup.id}|${destinationGroup.id}|${stereoPair(sourcePort)}|${stereoPair(destinationPort)}`;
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
    const layoutFor = (key, saved = nodeLayout) => {
        const node = allNodesByKey.get(key);
        if (!node) return saved[key] || {};
        const source = node.outputs[0];
        const destination = node.inputs[0];
        if (!node.physicalDriverId) return saved[key] || saved[layoutKey(source || destination, source ? 'source' : 'destination')] || {};
        return {
            ...saved[`source:${node.physicalDriverId}:input`],
            ...saved[`physical:${node.physicalDriverId}:input`],
            ...saved[`destination:${node.physicalDriverId}:output`],
            ...saved[`physical:${node.physicalDriverId}:output`],
            ...saved[key]
        };
    };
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
    const blockAppearanceFor = (key, saved = blockAppearance) => {
        const driverId = allNodesByKey.get(key)?.physicalDriverId;
        if (!driverId) return saved[appearanceFor(key)];
        return { ...saved[`physical:${driverId}:output`], ...saved[`physical:${driverId}:input`], ...saved[key] };
    };
    const portPresentation = new Map(allNodes.map(node => {
        const inputs = node.inputs.flatMap(group => group.endpoints);
        const outputs = node.outputs.flatMap(group => group.endpoints);
        const unusedCount = inputs.filter(port => !allLinkedDestinations.has(port.id)).length +
            outputs.filter(port => !allLinkedSources.has(port.id)).length;
        return [node.key, { unusedCount, compactByDefault: inputs.length + outputs.length > 8,
            preference: blockAppearanceFor(node.key)?.showUnusedPorts }];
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
        return group && blockAppearanceFor(groupKey('source', group));
    };
    const routeTypeFor = route => [route.sourceEndpointId, route.destinationEndpointId].some(id => isWasapiEndpoint(describeEndpoint(id, endpointIndex))) ? 'wasapi' : 'asio';
    const defaultRouteLabel = route => {
        const side = stereoRouteSides.get(route.id);
        return `${routeTypeFor(route).toUpperCase()}${side ? ` ${side}` : ''}`;
    };
    const selectedNode = allNodes.find(node => node.key === selectedNodeKey);
    const selectedProcessName = selectedNode?.label.split(' · ')[0].trim();
    const assignedProfile = profiles.find(profile => profile.processName.toLocaleLowerCase() === selectedProcessName?.toLocaleLowerCase());
    const includesProfile = !!assignedProfile;
    const selectedGroups = selectedNode?.type === 'process' ? [...selectedNode.inputs, ...selectedNode.outputs] : [];
    const liveClientGroup = selectedGroups.find(group => group.clientPid != null);
    const selectedClient = liveClientGroup ? { processId: liveClientGroup.clientPid, driverId: liveClientGroup.clientDriverId, routingInstance: liveClientGroup.routingInstance } :
        selectedGroups.flatMap(group => group.endpoints).map(port => describeEndpoint(port, endpointIndex))
            .find(port => port.processId != null);
    const processRoutes = selectedNode ? routes.filter(route => [route.sourceEndpointId, route.destinationEndpointId]
        .some(id => belongsToApplication(describeEndpoint(id, endpointIndex), selectedProcessName, selectedClient))) : [];
    const transferTargets = selectedNode?.type === 'saved' ? allNodes.filter(node => node.type === 'process' &&
        processName({ label: node.label }) !== selectedProcessName?.toLocaleLowerCase()) : [];
    const transferPreview = transferTargetName && selectedProcessName
        ? transferProcessConnections(routes, selectedProcessName, transferTargetName, endpointIndex) : null;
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
    const endpointNames = new Map([...graphSourceGroups, ...graphDestinationGroups]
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
    const saveNodePosition = (nodeId, position) => setNodeLayout(current => ({ ...current,
        [nodeId]: { ...layoutFor(nodeId, current), x: position.x, y: position.y } }));
    const openContextMenu = (event, kind, id = null) => {
        if ((kind === 'edge' && !routes.some(route => route.id === id)) ||
            (kind === 'node' && !allNodesByKey.has(id))) return;
        contextMenuTrigger.current = event.target?.closest('[tabindex]') || document.activeElement;
        setContextMenu({ kind, id, x: event.clientX ?? 0, y: event.clientY ?? 0 });
    };
    React.useEffect(() => {
        if (!contextMenu) return undefined;
        contextMenuRef.current?.querySelector('button:not(:disabled)')?.focus();
        const dismiss = event => {
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            setContextMenu(null);
            if (event.type === 'keydown') contextMenuTrigger.current?.focus();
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
        const name = processName(node);
        return [route.sourceEndpointId, route.destinationEndpointId].some(id =>
            ids.includes(id) || (node.type !== 'physical' && node.type !== 'process' && belongsToApplication(describeEndpoint(id, endpointIndex), name)));
    });
    const contextNodeRoutes = contextNode ? routesForNode(contextNode) : [];
    const processDialogNode = allNodes.find(node => node.key === processDialogKey);
    const processDialogRoutes = processDialogNode ? routesForNode(processDialogNode) : [];
    const menuAction = (callback, restoreFocus = false) => {
        setContextMenu(null);
        callback();
        if (restoreFocus) {
            const trigger = contextMenuTrigger.current;
            requestAnimationFrame(() => (trigger?.isConnected ? trigger : graphRef.current)?.focus());
        }
    };
    const showAppearance = appearance => setContextMenu(current => ({ ...current, appearance }));
    const setAppearanceField = (nodeKeys, field, value) => {
        if (!nodeKeys.length) return;
        setBlockAppearance(current => {
            const next = { ...current };
            for (const nodeKey of nodeKeys) {
                const key = appearanceFor(nodeKey);
                next[key] = { palette: 'default', outgoing: 'default', ...blockAppearanceFor(nodeKey, next), [field]: value };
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
        setCollapsedGroups(Object.fromEntries(allNodes.map(node => [node.key, collapsed])));
        if (collapsed) selectSource(null);
    };

    const expandAll = () => {
        setFocusPairId('');
        setSourceSearch(''); setDestinationSearch('');
        setAllGroupsCollapsed(false);
        const keys = allNodes.filter(node => portPresentation.get(node.key).unusedCount > 0).map(node => node.key);
        setAppearanceField(keys, 'showUnusedPorts', true);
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
        if (disabled || !sourceId || !routeAllowed(sourceMap.get(sourceId), destinationKind, routingCapabilities) || !isConnectionAllowed(sourceId, destinationId)) return;
        onToggleRoute(sourceId, destinationId);
        selectSource(null);
    };

    const renderNode = (node, layout, collapsed) => {
        const nodeKey = node.key;
        const fullNode = allNodesByKey.get(nodeKey) || node;
        return <PatchbayNode node={node} fullNode={fullNode} layout={layout} collapsed={collapsed}
            palette={blockPalette(blockAppearanceFor(nodeKey)?.palette)}
            routes={routes} focusedRoutes={focusedRoutes} profiles={profiles}
            filtering={!!(sourceSearch.trim() || destinationSearch.trim())}
            unusedCount={portPresentation.get(nodeKey).unusedCount} showPortDisclosure={showPortDisclosure}
            onToggleCollapsed={endpointIds => {
                setCollapsedGroups(current => ({ ...current, [nodeKey]: !collapsed }));
                if (collapsed) showConnectedPorts([fullNode]);
                if (!collapsed && endpointIds.has(selectedSourceId)) selectSource(null);
            }}
            onToggleUnused={(showUnused, endpointIds) => {
                setAppearanceField([nodeKey], 'showUnusedPorts', !showUnused);
                if (showUnused && endpointIds.has(selectedSourceId) && !allLinkedSources.has(selectedSourceId)) selectSource(null);
            }}
            onShowClientPerformance={onShowClientPerformance} testSignal={testSignal} testSignalStatus={testSignalStatus}
            onStartTestSignal={onStartTestSignal} onStopTestSignal={onStopTestSignal}
            renaming={editingNodeKey === nodeKey} renameDraft={renameDraft} onRenameChange={setRenameDraft}
            onCancelRename={() => setEditingNodeKey(null)}
            onRename={label => {
                setNodeLayout(current => ({ ...current, [nodeKey]: { ...layoutFor(nodeKey, current), label } }));
                setEditingNodeKey(null);
            }}
            portActions={{ allLinkedDestinations, selectedSourceId, selectedKind, isConnectionAllowed, selectedRoute, disabled, selectSource, connect, meters, routingCapabilities }} />;
    };

    const contextMenuSections = [];
    if (contextMenu?.kind === 'pane') contextMenuSections.push({ items: [
        { label: 'Create a new connection', action: onCreateConnection },
        testSignal && onAddSignalGenerator && !sourceGroupByEndpoint.has(TEST_SIGNAL_SOURCE_ID) && {
            label: 'Add signal generator', disabled, action: () => { setSourceSearch(''); onAddSignalGenerator(); }
        },
        onCreateBridge && { label: 'Add Windows audio bridge…', action: onCreateBridge, disabled },
        onConfigurePwar && { label: 'Manage PWAR client…', action: onConfigurePwar },
        onShowNativeAudio && { label: 'Native Windows audio status…', action: onShowNativeAudio },
        { label: 'Process and channel detail', action: () => onShowProcessDetail(null) },
        routes.length > 0 && { label: 'Edit appearance of several connections…', action: () => {
            setBulkSelectedKeys([]); setSelectedNodeKey(null);
            setConnectionDialogOpen(false); setBulkOpen(true);
        } }
    ] });
    if (contextNode) {
        contextMenuSections.push({ items: [{ label: 'Appearance…', opensAppearance: true }] });
        const items = [];
        const { type, label, key, bridgeId, readOnly } = contextNode;
        if (!readOnly) {
            items.push({ label: 'Rename block…', action: () => {
                setEditingNodeKey(key);
                setRenameDraft(layoutFor(key).label || label);
            } });
            if (!['physical', 'wasapi', 'wasapiApp', 'testSignal'].includes(type)) {
                const name = label.split(' · ')[0].trim();
                const hasRoutes = contextNodeRoutes.length > 0;
                items.push(
                    { label: 'Configure process…', action: () => {
                        setSelectedNodeKey(key); setConnectionDialogOpen(false);
                        setBulkOpen(false); setConfirmProcessRemoval(false); setProcessNotice('');
                        onSelectRoute(null);
                    } },
                    { label: 'Add a connection…', action: () => onCreateConnection(name) },
                    { label: 'Remove a connection…', disabled: !hasRoutes, action: () => setProcessDialogKey(key) },
                    { label: 'Modify a connection…', disabled: !hasRoutes, action: () => setProcessDialogKey(key) },
                    { label: 'Edit appearance of process connections…', disabled: !hasRoutes, action: () => {
                        setBulkSelectedKeys(contextNodeRoutes.map(routeVisualKey));
                        setBulkOpen(true); setSelectedNodeKey(null);
                    } },
                    { label: 'Process and channel detail', action: () => onShowProcessDetail(name) }
                );
            }
            // Inactive blocks ("Process not open", "Saved profile") exist only through their saved
            // connections or profile: removing them removes the block.
            if (['saved', 'profile'].includes(type)) items.push({ label: 'Remove this block…', critical: true, disabled,
                action: () => {
                    setSelectedNodeKey(key); setConnectionDialogOpen(false); setBulkOpen(false);
                    setProcessNotice(''); onSelectRoute(null); setConfirmProcessRemoval(true);
                } });
            if (type === 'physical') items.push({ label: 'Add a connection…', action: onCreateConnection });
            if (type === 'testSignal') items.push({ label: 'Select as source', action: () => selectSource(TEST_SIGNAL_SOURCE_ID) });
            if (['wasapi', 'wasapiApp'].includes(type)) items.push(
                { label: 'Configure Windows audio bridge…', disabled, action: () => onEditBridge(bridgeId) },
                { label: 'Remove Windows audio bridge…', disabled, action: () => onRemoveBridge(bridgeId) },
                { label: 'Add a connection…', action: onCreateConnection }
            );
        }
        contextMenuSections.push({ heading: label, description: readOnly ? 'Internal routing reported by SCMixer.' : '', items });
    }
    if (contextRoute) {
        const { id, sourceEndpointId, destinationEndpointId, mute } = contextRoute;
        contextMenuSections.push({ heading: describeRoute(contextRoute), items: [
            { label: 'Modify connection…', key: 'Enter', shortcut: 'Enter', action: () => {
                setSelectedNodeKey(null); setBulkOpen(false); onSelectRoute(id);
                setConnectionDialogOpen(true);
            } },
            { label: mute ? 'Unmute' : 'Mute', key: 'm', shortcut: 'M', disabled, action: () => onEditRoute(id, 'mute', !mute) },
            { label: 'Appearance…', action: () => {
                setSelectedNodeKey(null); setBulkOpen(false); onSelectRoute(id);
                setConnectionDialogOpen('appearance');
            } },
            { label: 'Channel matrix…', action: () => {
                setSelectedNodeKey(null); setBulkOpen(false); setConnectionDialogOpen(false);
                onSelectRoute(id); setMatrixOpen(true);
            } }
        ] }, { separator: true, items: [
            { label: 'Remove connection', key: 'delete', shortcut: 'Del', critical: true, disabled, action: () => {
                onToggleRoute(sourceEndpointId, destinationEndpointId);
                setConnectionDialogOpen(false);
                if (selectedRouteId === id) onSelectRoute(null);
            } }
        ] });
    }

    // Plug-in inserts attached to a host process, grouped under the host's block. The host is the
    // engine-resolved hostApplication; its block is the ASIO client or process copy with that PID.
    // The publishing client draws no block: it is a card in the host's zone, its ports the card's points.
    const nodePids = node => new Set([...node.inputs, ...node.outputs].flatMap(group => [group.clientPid,
        ...(group.processIds || []), ...group.endpoints.map(port => describeEndpoint(port).processId)]));
    const attachedByHost = new Map();
    const cardHost = new Map();
    for (const report of clientRoutings) {
        const hostPid = report.attachment?.kind === 'pluginInsert' ? report.attachment.hostApplication?.processId : null;
        if (hostPid == null) continue;
        const host = nodes.find(node => nodePids(node).has(hostPid));
        const client = nodes.find(node => nodePids(node).has(report.processId));
        if (!host || !client || host === client || cardHost.has(client.key)) continue;
        if (!attachedByHost.has(host.key)) attachedByHost.set(host.key, []);
        attachedByHost.get(host.key).push({ report, client });
        cardHost.set(client.key, host.key);
    }
    const zoneHeights = new Map([...attachedByHost].map(([key, reports]) => [key, attachmentZoneHeight(reports.length)]));
    const zoneOffset = readThemeNumber('--attachment-zone-offset') || 0;
    const columnY = [30, 30, 30];
    const defaultNodeWidth = patchbayNodeWidth();
    const flowNodes = nodes.filter(node => !cardHost.has(node.key)).map(node => {
        const fullNode = allNodesByKey.get(node.key);
        const duplexDriver = fullNode.physicalDriverId && fullNode.inputs.length && fullNode.outputs.length;
        const column = !duplexDriver && ['physical', 'wasapi', 'wasapiApp', 'testSignal'].includes(node.type)
            ? fullNode.outputs.length ? 0 : 2 : 1;
        const groups = [...node.inputs, ...node.outputs];
        const portCount = groups.reduce((total, group) => total + group.endpoints.length, 0);
        const collapsed = groups.length && isCollapsed(groups[0], node.inputs.length ? 'destination' : 'source');
        const disclosureHeight = showPortDisclosure && portPresentation.get(node.key).unusedCount && node.type !== 'testSignal' ? 30 : 0;
        const blockHeight = (collapsed ? 66 : 82 + portCount * 35 + disclosureHeight) + (node.type === 'testSignal' ? 74 : 0);
        const base = { x: 30 + column * (defaultNodeWidth + 75), y: columnY[column] };
        columnY[column] += blockHeight + 36 + (zoneHeights.has(node.key) ? zoneHeights.get(node.key) + zoneOffset : 0);
        const layout = layoutFor(node.key);
        const handleLayoutKey = collapsed ? 'collapsed' : [...node.inputs, ...node.outputs].map(group =>
            `${group.id}[${group.endpoints.map(endpoint => endpoint.id).join(',')}]`).join('|');
        return { id: node.key, type: 'patchbay', style: { width: defaultNodeWidth }, position: { x: layout.x ?? base.x + (layout.dx || 0),
            y: layout.y ?? base.y + (layout.dy || 0) }, data: { render: () => renderNode(node, layout, collapsed),
                layoutColumn: column, layoutHeight: blockHeight, handleLayoutKey },
            draggable: true, selectable: false };
    });
    // Children after their block (React Flow requirement). A zone is placed by placeAttachmentZones.
    const zoneNodes = flowNodes.filter(node => attachedByHost.has(node.id)).map(block => {
        const host = nodes.find(node => node.key === block.id);
        return { id: `attachment-zone:${block.id}`, type: 'attachment-zone', parentId: block.id,
            position: { x: 0, y: 0 },
            style: { width: defaultNodeWidth, height: block.data.layoutHeight + zoneOffset + zoneHeights.get(block.id), pointerEvents: 'none' },
            draggable: false, selectable: false, connectable: false, focusable: false,
            data: { hostOnly: true, blockType: host.type, cardCount: attachedByHost.get(block.id).length, label: layoutFor(block.id).label || host.label,
                palette: blockPalette(blockAppearanceFor(block.id)?.palette), handleLayoutKey: '' } };
    });
    // A point is routed by TimoxVasio when a published port with that channel is active; otherwise
    // the channel stays in the host.
    const cardHeight = readThemeNumber('--attachment-card-height') || 0;
    const cardGap = readThemeNumber('--attachment-card-gap') || 0;
    const zonePadding = readThemeNumber('--attachment-zone-padding') || 0;
    const cardNodes = zoneNodes.flatMap(zone => attachedByHost.get(zone.parentId).map(({ report, client }, index) => {
        const full = allNodesByKey.get(client.key) || client;
        const points = (groups, ports, channels) => groups.flatMap(group => group.endpoints).map(endpoint => ({
            id: endpoint.id, disabled,
            active: (ports || []).some(port => port.active !== false && port[channels].includes(endpoint.channel)) }));
        const inputs = points(full.inputs, report.sources, 'inputChannels');
        const outputs = points(full.outputs, report.outputs, 'outputChannels');
        const plugin = report.attachment.pluginProcess;
        return { id: client.key, type: 'plugin-card', parentId: zone.id,
            position: { x: zonePadding, y: zonePadding + index * (cardHeight + cardGap) }, // placed by placeAttachmentZones
            style: { width: defaultNodeWidth },
            draggable: false, selectable: false, focusable: false,
            data: { hostOnly: true, blockType: zone.data.blockType, palette: zone.data.palette, cardIndex: index,
                processName: plugin?.processName || report.processName, processId: plugin?.processId,
                title: `${report.attachment.label} · ${report.processName} · PID ${report.processId}`, inputs, outputs,
                handleLayoutKey: [...inputs, ...outputs].map(point => `${point.id}:${point.active}`).join('|') } };
    }));
    const visibleNodeKeys = new Set([...flowNodes, ...cardNodes].map(node => node.id));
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
        const signalFlowing = Number.isFinite(sourceLevel) && state === 'active' && !route.mute && signalPresent(routeLevel, routingCapabilities);
        const testSignalFlowing = testSignal?.active && route.sourceEndpointId === TEST_SIGNAL_SOURCE_ID && state === 'active' && !route.mute;
        const visual = routeVisuals[routeVisualKey(route)];
        const customLabel = visual?.label?.trim();
        const blockStyle = blockAppearanceFor(source);
        const outgoing = OUTGOING_LINK_STYLES.find(preset => preset.id === visual?.outgoing)
            || OUTGOING_LINK_STYLES.find(preset => preset.id === blockStyle?.outgoing) || OUTGOING_LINK_STYLES[0];
        const color = route.mute ? 'var(--cable-muted)' : testSignalFlowing ? 'var(--routing-test-signal)' : cableColor(blockPalette(blockStyle?.palette), visual);
        const baseWidth = testSignalFlowing ? '--cable-width-test-signal' : selected ? '--cable-width-selected' :
            routeType === 'wasapi' ? (state === 'active' ? '--cable-width-wasapi' : '--cable-width-wasapi-saved') :
                state === 'active' ? '--cable-width-active' : '--cable-width-saved';
        const routeLufs = Number.isFinite(meter?.shortTermLufs) ? meter.shortTermLufs + gainDb : null;
        const levelFraction = signalFlowing ? meterFraction(routeLufs, 'Lufs', routingCapabilities) : null;
        return { id: route.id, source, target, sourceHandle: route.sourceEndpointId,
            targetHandle: route.destinationEndpointId, type: 'routing-link', interactionWidth: cableHitWidth,
            reconnectable: !disabled, selected, animated: outgoing.id === 'default' && routeType === 'asio' && signalFlowing && !testSignalFlowing,
            markerEnd: outgoing.arrow ? { type: MarkerType.ArrowClosed, color,
                width: cableArrowSize, height: cableArrowSize, markerUnits: 'userSpaceOnUse' } : undefined,
            className: `connection ${routeType}-link ${state}${route.mute ? ' muted' : ''}${selected ? ' selected' : selectedRouteId && !testSignalFlowing ? ' subdued' : ''}`,
            style: { stroke: color,
                strokeWidth: `var(${baseWidth})`,
                strokeDasharray: routeType === 'wasapi' ? 'none' : route.mute ? 'var(--cable-dash-muted)' : state === 'pending' ? 'var(--cable-dash-pending)' : undefined },
            data: { routeType, testSignalFlowing, outgoingStyle: outgoing.id, levelFraction, showFlow: outgoing.id === 'flow' && signalFlowing,
                meterCode: customLabel ? Array.from(customLabel).slice(0, 2).join('') : stereoSide || (routeType === 'wasapi' ? 'WA' : 'AS'),
                // A card's cables carry no default label: only one given in Appearance.
                label: customLabel || !(cardHost.has(source) || cardHost.has(target))
                    ? `${customLabel || defaultRouteLabel(route)}${route.gainDb > 0 ? ' ▲' : ''}` : '' },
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
        // A card's cables lay out against its host's block.
        return visibleNodeKeys.has(source) && visibleNodeKeys.has(target)
            ? { source: cardHost.get(source) || source, target: cardHost.get(target) || target } : null;
    }).filter(Boolean);
    const validFlowConnection = connection => {
        const sourceGroup = sourceGroupByEndpoint.get(connection.sourceHandle);
        const destinationGroup = destinationGroupByEndpoint.get(connection.targetHandle);
        return !!sourceGroup && !!destinationGroup && routeAllowed(sourceGroup.kind, destinationGroup.kind, routingCapabilities) &&
            isConnectionAllowed(connection.sourceHandle, connection.targetHandle);
    };
    const autoArrange = () => {
        // A block with a zone occupies down to the zone's bottom, so nothing is placed under the zone.
        const current = getNodes();
        const zones = new Map(current.filter(node => node.parentId).map(node => [node.parentId, node]));
        const arranged = arrangePatchbayNodes(current.filter(node => !node.parentId).map(node => {
            const zone = zones.get(node.id);
            if (!zone) return node;
            const blockHeight = node.measured?.height ?? node.data?.layoutHeight ?? 0;
            return { ...node, measured: { ...node.measured,
                height: Math.max(blockHeight, zone.position.y + (zone.style?.height || 0)) } };
        }), layoutEdges);
        setNodeLayout(current => {
            const next = { ...current };
            const models = new Map(nodes.map(node => [node.key, node]));
            for (const { id, position } of arranged) {
                const model = models.get(id);
                if (!model) continue;
                next[id] = { ...layoutFor(id, current), ...position };
            }
            return next;
        });
        setLayoutResetVersion(current => current + 1);
    };

    return <div className="patchbay" style={{ '--selected-route-color': cableColor(selectedPalette, selectedVisual) }}>
        <PatchbayGraphToolbar viewTabs={<div className="routing-view-tabs" role="tablist" aria-label="Routing views">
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
        </div>}
            graphVisible={routingTab === 'graph'} configurationActions={configurationActions} configurationNotice={configurationNotice}
            filtersActive={Boolean(sourceSearch.trim() || destinationSearch.trim() || effectiveFocusPairId)}
            onClearFilters={() => { setSourceSearch(''); setDestinationSearch(''); setFocusPairId(''); }}
            onExpandAll={expandAll} onCollapseAll={() => setAllGroupsCollapsed(true)}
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
        <div className="routing-view-panel" role="tabpanel" id={`${routingTabsId}-graph-panel`} aria-labelledby={`${routingTabsId}-graph-tab`} hidden={routingTab !== 'graph'}>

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
                const blockId = event.target.matches('[data-testid^="rf__node-"]') ? event.target.dataset.id : null;
                if (blockId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
                    const node = getNodes().find(item => item.id === blockId);
                    if (node) {
                        event.preventDefault();
                        const step = readThemeNumber('--graph-grid-gap');
                        const position = { x: node.position.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0),
                            y: node.position.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0) };
                        updateNode(blockId, { position });
                        saveNodePosition(blockId, position);
                    }
                }
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const edge = event.target.closest('[data-testid^="rf__edge-"]');
                    if (edge) {
                        const { left, bottom } = edge.getBoundingClientRect();
                        openContextMenu({ clientX: left, clientY: bottom, target: edge }, 'edge', edge.dataset.testid.slice('rf__edge-'.length));
                        return;
                    }
                    const block = event.target.closest('[data-node-key]');
                    if (block) {
                        const { left, bottom } = block.getBoundingClientRect();
                        openContextMenu({ clientX: left, clientY: bottom, target: block }, 'node', block.dataset.nodeKey);
                    } else {
                        const { left, top } = graphRef.current.getBoundingClientRect();
                        openContextMenu({ clientX: left, clientY: top, target: graphRef.current }, 'pane');
                    }
                }
            }}>
            <PatchbayCanvas modelNodes={zoneNodes.length ? [...flowNodes, ...zoneNodes, ...cardNodes] : flowNodes} edges={flowEdges}
                visibleKey={flowNodes.length ? visibleKey : ''} layoutResetVersion={layoutResetVersion}
                disabled={disabled} validConnection={validFlowConnection}
                onSavePosition={saveNodePosition}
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
            <details className="patchbay-legend" onContextMenu={event => event.stopPropagation()}>
                <summary>Legend</summary>
                <div>
                    <span><i className="legend-asio" aria-hidden="true" />Physical ASIO</span>
                    <span><i className="legend-application" aria-hidden="true" />Application</span>
                    <span><i className="legend-wasapi" aria-hidden="true" />WASAPI</span>
                    <span><i className="legend-scmixer" aria-hidden="true" />SCMixer</span>
                    <span><svg viewBox="0 0 22 8" aria-hidden="true"><path className="legend-pending" d="M0 4h22" /></svg>Pending cable</span>
                    <span><svg viewBox="0 0 22 8" aria-hidden="true"><path className="legend-muted" d="M0 4h22" /></svg>Muted cable</span>
                </div>
            </details>
        </div>
        {(selectedNode || (selectedRoute && connectionDialogOpen) || bulkOpen) && createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
            if (event.target === event.currentTarget) {
                setSelectedNodeKey(null); setConnectionDialogOpen(false); setBulkOpen(false);
            }
        }}><aside className="patchbay-inspector patchbay-inspector-dialog" role="dialog" aria-modal="true"
            aria-label={selectedNode ? 'Process configuration' : bulkOpen ? 'Group connection appearance' : connectionDialogOpen === 'appearance' ? 'Connection appearance' : 'Connection properties'}>
            <div className="routing-dialog-heading"><h2>{selectedNode ? 'Process configuration' : bulkOpen ? 'Group connection appearance' : connectionDialogOpen === 'appearance' ? 'Connection appearance' : 'Connection properties'}</h2>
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
                                client: selectedClient, includeProfile: includesProfile });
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
            {connectionDialogOpen !== 'appearance' && <><div className="route-audio-editor">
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
            <details className="route-reconnect">
                <summary>Reconnect cable</summary>
                <form key={routeVisualKey(selectedRoute)} className="route-audio-editor" onSubmit={event => {
                    event.preventDefault();
                    const { source, destination } = event.currentTarget.elements;
                    const sourceGroup = sourceGroupByEndpoint.get(source.value);
                    const destinationGroup = destinationGroupByEndpoint.get(destination.value);
                    if (!sourceGroup || !destinationGroup || !routeAllowed(sourceGroup.kind, destinationGroup.kind, routingCapabilities) ||
                        !isConnectionAllowed(source.value, destination.value)) {
                        destination.setCustomValidity('Choose a compatible source and destination.');
                        destination.reportValidity();
                        return;
                    }
                    onReconnectRoute(selectedRoute.id, source.value, destination.value);
                    event.currentTarget.closest('details').open = false;
                }} onChange={event => event.currentTarget.elements.destination.setCustomValidity('')}>
                    <label>Source channel<select name="source" defaultValue={selectedRoute.sourceEndpointId} disabled={disabled}>
                        {[...sourceGroupByEndpoint].filter(([, group]) => !group.readOnly).map(([id]) =>
                            <option key={id} value={id}>{endpointNames.get(id) || id}</option>)}
                    </select></label>
                    <label>Destination channel<select name="destination" defaultValue={selectedRoute.destinationEndpointId} disabled={disabled}>
                        {[...destinationGroupByEndpoint].filter(([, group]) => !group.readOnly).map(([id]) =>
                            <option key={id} value={id}>{endpointNames.get(id) || id}</option>)}
                    </select></label>
                    <button type="submit" disabled={disabled}>Reconnect</button>
                </form>
            </details>
            <button type="button" className="remove-selected-connection" disabled={disabled}
                onClick={() => {
                    onToggleRoute(selectedRoute.sourceEndpointId, selectedRoute.destinationEndpointId);
                    setConnectionDialogOpen(false);
                    onSelectRoute(null);
                }}>Remove selected connection</button></>}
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
        {contextMenu && <PatchbayContextMenu contextMenu={contextMenu} contextNode={contextNode} contextMenuRef={contextMenuRef}
            appearance={contextNode && blockAppearanceFor(contextNode.key)}
            showAppearance={showAppearance} chooseAppearance={chooseAppearance} onAction={menuAction}
            sections={contextMenuSections} />}
        </div>
        <div className="routing-view-panel" role="tabpanel" id={`${routingTabsId}-help-panel`} aria-labelledby={`${routingTabsId}-help-tab`} hidden={routingTab !== 'help'}>
            <RoutingHelp />
        </div>
    </div>;
}
