import React, { useEffect, useRef } from 'react';
import { ReactFlow, Background, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MIDI_DOMAIN_NODE, MIDI_ROUTER_NODE, ENGINE_CLOCK_NODE } from './midi-model';
import RoutingEdge from './RoutingEdge';
import { readThemeNumber } from './theme/read-theme-token';
const MidiFlowNode = ({ data }) => data.render();
const nodeTypes = { midi: MidiFlowNode };
const edgeTypes = { circuit: RoutingEdge };
export const midiFitOptions = { padding: 0.15, maxZoom: 1 };

// Derive the domain bounds without changing the saved layout/profile format.
export function synchronizedDomainNodes(nodes) {
    const internal = nodes.filter(node => node.id === ENGINE_CLOCK_NODE || node.id.startsWith('midi-alias:'));
    const minX = Math.min(400, ...internal.map(node => node.position.x)) - 40;
    const minY = Math.min(0, ...internal.map(node => node.position.y)) - 240;
    const right = Math.max(minX + 900, ...internal.map(node => node.position.x + (node.measured?.width || 320) + 40));
    const bottom = Math.max(minY + 520, ...internal.map(node => node.position.y + (node.measured?.height || 220) + 40));
    const occupied = [];
    return [{ id: MIDI_DOMAIN_NODE, type: 'midi', position: { x: minX, y: minY },
        draggable: false, selectable: false, connectable: false, focusable: false, zIndex: 0, className: 'midi-domain-background',
        style: { width: right - minX, height: bottom - minY, pointerEvents: 'none' },
        data: { render: () => <div className="midi-synchronized-domain" role="group" aria-label="Synchronized MIDI domain">
            <strong>Synchronized MIDI domain</strong></div> } }, ...nodes.map(node => {
        if (node.id === MIDI_ROUTER_NODE) return { ...node, zIndex: 1, draggable: false, position: { x: minX, y: minY + 36 } };
        if (node.id.startsWith('midi-alias:')) return { ...node, zIndex: 1, position: { ...node.position, x: minX } };
        if (node.id === ENGINE_CLOCK_NODE) return { ...node, zIndex: 1, position: { ...node.position, x: Math.max(minX + 400, node.position.x) } };
        const width = node.measured?.width || 320, height = node.measured?.height || 220;
        const position = { ...node.position };
        if (position.x < right && position.x + width > minX &&
            position.y < bottom && position.y + height > minY) position.x = minX - width - 80;
        let collision;
        while ((collision = occupied.find(box => position.x < box.x + box.width + 40 && position.x + width + 40 > box.x &&
            position.y < box.y + box.height + 40 && position.y + height + 40 > box.y))) position.y = collision.y + collision.height + 40;
        occupied.push({ ...position, width, height });
        return { ...node, zIndex: 1, position };
    })];
}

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

export default function MidiGraphCanvas({ modelNodes, edges, layoutRevision, isValidConnection, onConnect, onSavePosition,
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
    return <ReactFlow nodes={synchronizedDomainNodes(nodes)} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView fitViewOptions={midiFitOptions} minZoom={0.45} maxZoom={2}
        panOnDrag zoomOnScroll={false} zoomOnPinch zoomOnDoubleClick={false}
        deleteKeyCode={null} selectionKeyCode={null} isValidConnection={isValidConnection}
        onNodesChange={onNodesChange}
        onNodeDragStop={(event, node) => onSavePosition(node.id, node.position)}
        onConnect={onConnect}
        onPaneContextMenu={event => { event.preventDefault(); onPaneContextMenu(event); }}
        onNodeContextMenu={(event, node) => { event.preventDefault(); node.id === MIDI_DOMAIN_NODE ? onPaneContextMenu(event) : onNodeContextMenu(event, node.id); }}
        onEdgeContextMenu={(event, edge) => { event.preventDefault(); onEdgeContextMenu(event, edge.id); }}>
        <Background color="var(--routing-grid)" gap={readThemeNumber('--graph-grid-gap')} />
        <MidiFitView viewKey={modelNodes.length ? JSON.stringify([layoutRevision, ...modelNodes.map(node => node.id)]) : ''} />
    </ReactFlow>;
}
