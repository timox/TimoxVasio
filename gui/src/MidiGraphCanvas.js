import React, { useEffect, useRef } from 'react';
import { ReactFlow, Background, Handle, Position, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MIDI_DOMAIN_NODE, MIDI_ROUTER_NODE, ENGINE_CLOCK_NODE } from './midi-model';
import RoutingEdge from './RoutingEdge';
import { readThemeNumber } from './theme/read-theme-token';
import './MidiDomain.css';
const MidiFlowNode = ({ data }) => data.render();
const nodeTypes = { midi: MidiFlowNode };
const edgeTypes = { circuit: RoutingEdge };
export const midiFitOptions = { padding: 0.15, maxZoom: 1 };

// Derive the domain bounds without changing the saved layout/profile format.
export function synchronizedDomainNodes(nodes, edges = []) {
    const internal = nodes.filter(node => node.id === ENGINE_CLOCK_NODE || node.id.startsWith('midi-alias:'));
    const widthOf = node => node.measured?.width || 240;
    const heightOf = node => node.measured?.height || 160;
    const minX = Math.min(400, ...internal.map(node => node.position.x)) - 24;
    const minY = Math.min(0, ...internal.map(node => node.position.y)) - 96;
    const right = Math.max(minX + 720, ...internal.map(node => node.position.x + widthOf(node) + 24));
    const bottom = Math.max(minY + 440, ...internal.map(node => node.position.y + heightOf(node) + 48));
    const occupied = [];
    const projected = nodes.map(node => {
        if (node.id === MIDI_ROUTER_NODE) return { ...node, zIndex: 2, draggable: false,
            style: { ...node.style, width: 320 }, position: { x: (minX + right - 320) / 2, y: minY - 44 } };
        if (internal.includes(node)) return { ...node, zIndex: 1 };
        const width = widthOf(node), height = heightOf(node);
        const position = { ...node.position };
        if (position.x < right && position.x + width > minX && position.y < bottom && position.y + height > minY) {
            const destination = node.data?.model?.ports?.length && node.data.model.ports.every(port => port.side === 'destination');
            position.x = destination ? right + 56 : minX - width - 56;
        }
        let collision;
        while ((collision = occupied.find(box => position.x < box.x + box.width + 24 && position.x + width + 24 > box.x &&
            position.y < box.y + box.height + 24 && position.y + height + 24 > box.y))) position.y = collision.y + collision.height + 24;
        occupied.push({ ...position, width, height });
        return { ...node, zIndex: 1, position };
    });
    const gates = edges.filter(edge => edge.data?.assignment).flatMap(edge => {
        const { aliasId, side } = edge.data.assignment;
        const alias = projected.find(node => node.id === aliasId);
        if (!alias) return [];
        return [{ id: `midi-boundary:${edge.id}`, type: 'midi',
            position: { x: (side === 'in' ? minX : right) - 5, y: alias.position.y + heightOf(alias) - 24 },
            draggable: false, connectable: false, selectable: false, focusable: false, zIndex: 2,
            className: 'midi-boundary-node', width: 10, height: 10, measured: { width: 10, height: 10 }, style: { width: 10, height: 10 },
            data: { render: () => <div className="midi-boundary-gate" aria-label="Port assignment boundary">
                <Handle type={side === 'in' ? 'target' : 'source'} id="assignment"
                    position={side === 'in' ? Position.Left : Position.Right} isConnectable={false} />
            </div> } }];
    });
    return [{ id: MIDI_DOMAIN_NODE, type: 'midi', position: { x: minX, y: minY },
        width: right - minX, height: bottom - minY,
        measured: { width: right - minX, height: bottom - minY },
        draggable: false, selectable: false, connectable: false, focusable: false, zIndex: 0, className: 'midi-domain-background',
        style: { width: right - minX, height: bottom - minY, pointerEvents: 'none' },
        data: { render: () => <div className="midi-synchronized-domain" role="group" aria-label="Synchronized MIDI domain">
            <strong>Synchronized MIDI domain</strong></div> } }, ...projected, ...gates];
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
    const domainNodes = synchronizedDomainNodes(nodes, edges);
    const domainEdges = edges.map(edge => !edge.data?.assignment ? edge : {
        ...edge, ...(edge.data.assignment.side === 'in'
            ? { target: `midi-boundary:${edge.id}`, targetHandle: 'assignment' }
            : { source: `midi-boundary:${edge.id}`, sourceHandle: 'assignment' })
    });
    return <ReactFlow nodes={domainNodes} edges={domainEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} defaultEdgeOptions={{ zIndex: 1 }}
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
        <div className="midi-domain-legend" role="group" aria-label="MIDI connection legend">
            <span>Ordinary connection</span><span>Synchronized connection</span><span>Assignment (not a route)</span>
        </div>
        <MidiFitView viewKey={modelNodes.length ? JSON.stringify([layoutRevision, monitorLayout, ...modelNodes.map(node => node.id)]) : ''} />
    </ReactFlow>;
}
