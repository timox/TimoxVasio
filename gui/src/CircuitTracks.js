import React, { createContext, useContext, useMemo } from 'react';
import { useStore } from '@xyflow/react';
import { circuitTracks, placeLabels } from './circuit-tracks';

const Tracks = createContext(null);
export const useCircuitTrack = id => useContext(Tracks)?.get(id);

// Blocks with the centre of each port, in graph coordinates.
const selectBlocks = state => [...state.nodeLookup.values()].flatMap(node => {
    const { width, height } = node.measured, { x, y } = node.internals.positionAbsolute;
    if (!(width > 0 && height > 0)) return [];
    const ports = ['source', 'target'].flatMap(type => (node.internals.handleBounds?.[type] || []).map(port => ({
        type, id: port.id, position: port.position, x: x + port.x + port.width / 2, y: y + port.y + port.height / 2,
        left: x + port.x, right: x + port.x + port.width })));
    return [{ id: node.id, x, y, width, height, ports }];
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Routes every circuit link together, so that no two links share a line.
export function CircuitTracks({ edges, children }) {
    const blocks = useStore(selectBlocks, same);
    const tracks = useMemo(() => {
        const port = (block, type, id) => blocks.find(item => item.id === block)?.ports.find(item => item.type === type && item.id === id);
        const paths = circuitTracks(edges.filter(edge => edge.data?.outgoingStyle === 'circuit').flatMap(edge => {
            const from = port(edge.source, 'source', edge.sourceHandle), to = port(edge.target, 'target', edge.targetHandle);
            // The hidden taps under a block keep their own path.
            return from?.position === 'right' && to?.position === 'left' ? [{ id: edge.id, source: edge.source, target: edge.target,
                sourceHandle: edge.sourceHandle, targetHandle: edge.targetHandle, sourceX: from.right, sourceY: from.y, targetX: to.left, targetY: to.y }] : [];
        }), blocks);
        const labels = placeLabels(paths, new Map(edges.map(edge => [edge.id, edge.data?.label])));
        return new Map([...paths].map(([id, points]) => [id, { points, label: labels.get(id) }]));
    }, [edges, blocks]);
    return <Tracks.Provider value={tracks}>{children}</Tracks.Provider>;
}
