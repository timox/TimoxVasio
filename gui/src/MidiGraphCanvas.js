import React, { useEffect, useRef } from 'react';
import { ReactFlow, Background, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import RoutingEdge from './RoutingEdge';
import { CircuitTracks } from './CircuitTracks';
import { readThemeNumber } from './theme/read-theme-token';
const MidiFlowNode = ({ data }) => data.render();
const nodeTypes = { midi: MidiFlowNode };
const edgeTypes = { circuit: RoutingEdge };
export const midiFitOptions = { padding: 0.15, maxZoom: 1 };

// Recenters when blocks appear or disappear (ports load after the first render).
function MidiFitView({ viewKey }) {
    const { fitView } = useReactFlow();
    useEffect(() => {
        if (!viewKey) return undefined;
        const timer = window.setTimeout(() => fitView(midiFitOptions), 50);
        return () => window.clearTimeout(timer);
    }, [viewKey, fitView]);
    return null;
}

export default function MidiGraphCanvas({ modelNodes, edges, layoutRevision, monitorLayout, isValidConnection, onConnect, onSavePosition,
    onPaneContextMenu, onNodeContextMenu, onEdgeContextMenu }) {
    const [nodes, setNodes, onNodesChange] = useNodesState(modelNodes);
    const previousRevision = useRef(layoutRevision);
    useEffect(() => {
        const resetPositions = previousRevision.current !== layoutRevision;
        previousRevision.current = layoutRevision;
        setNodes(current => {
            const existing = new Map(current.map(node => [node.id, node]));
            return modelNodes.map(node => {
                const old = existing.get(node.id);
                return old ? { ...old, ...node, position: resetPositions ? node.position : old.position, measured: old.measured } : node;
            });
        });
    }, [modelNodes, setNodes, layoutRevision]);
    return <CircuitTracks edges={edges}><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} defaultEdgeOptions={{ zIndex: 1 }}
        fitView fitViewOptions={midiFitOptions} minZoom={0.45} maxZoom={2}
        panOnDrag zoomOnScroll={false} zoomOnPinch zoomOnDoubleClick={false}
        deleteKeyCode={null} selectionKeyCode={null} isValidConnection={isValidConnection}
        onNodesChange={onNodesChange}
        onNodeDragStop={(event, node) => onSavePosition(node.id, node.position)}
        onConnect={onConnect}
        onPaneContextMenu={event => { event.preventDefault(); onPaneContextMenu(event); }}
        onNodeContextMenu={(event, node) => { event.preventDefault(); onNodeContextMenu(event, node.id); }}
        onEdgeContextMenu={(event, edge) => { event.preventDefault(); onEdgeContextMenu(event, edge.id); }}>
        <Background color="var(--routing-grid)" gap={readThemeNumber('--graph-grid-gap')} />
        <MidiFitView viewKey={modelNodes.length ? JSON.stringify([layoutRevision, monitorLayout, ...modelNodes.map(node => node.id)]) : ''} />
    </ReactFlow></CircuitTracks>;
}
