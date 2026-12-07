import React from 'react';
import { readThemeNumber } from './theme/read-theme-token';
import './AttachmentZone.css';

// Translucent zone under a process block. Being inside it means being attached to that process:
// no link is drawn. It is a child node of the block, so it moves with it.
export const attachmentZoneHeight = cardCount => {
    const padding = (readThemeNumber('--attachment-zone-padding') || 0);
    const card = (readThemeNumber('--attachment-card-height') || 0);
    const gap = (readThemeNumber('--attachment-card-gap') || 0);
    return 2 * padding + cardCount * card + Math.max(0, cardCount - 1) * gap;
};

// Places each zone around its block, the cards under the block, from the block's measured size once
// React Flow knows it. The zone extends by its inset on every side of the block; its fill leaves the
// block's own area clear (a hole of the block's size), so the block keeps its look.
export const placeAttachmentZones = nodes => {
    const offset = (readThemeNumber('--attachment-zone-offset') || 0);
    const inset = (readThemeNumber('--attachment-zone-inset') || 0);
    const padding = (readThemeNumber('--attachment-zone-padding') || 0);
    const pitch = (readThemeNumber('--attachment-card-height') || 0) + (readThemeNumber('--attachment-card-gap') || 0);
    const blocks = new Map(nodes.map(node => [node.id, node]));
    const size = block => ({ width: block.measured?.width ?? block.style?.width ?? 0,
        height: block.measured?.height ?? block.data?.layoutHeight ?? 0 });
    const place = (node, position, style) =>
        node.position?.x === position.x && node.position?.y === position.y &&
        Object.entries(style).every(([key, value]) => node.style?.[key] === value)
            ? node : { ...node, position, style: { ...node.style, ...style } };
    return nodes.map(node => {
        if (node.type === 'attachment-zone') {
            const block = blocks.get(node.parentId);
            if (!block) return node;
            const { width, height } = size(block);
            return place(node, { x: -inset, y: -inset }, { width: width + 2 * inset,
                height: inset + height + offset + attachmentZoneHeight(node.data.cardCount || 0),
                '--attachment-hole-width': `${width}px`, '--attachment-hole-height': `${height}px` });
        }
        if (node.type === 'plugin-card') {
            const block = blocks.get(blocks.get(node.parentId)?.parentId);
            if (!block) return node;
            const { width, height } = size(block);
            return place(node, { x: inset + padding, y: inset + height + offset + padding + (node.data.cardIndex || 0) * pitch },
                { width: Math.max(0, width - 2 * padding) });
        }
        return node;
    });
};

// Moves down, just under the zone, every block that a zone covers; a block moved this way pushes in
// turn the blocks it now covers. Only blocks starting below the one that pushes move, always
// downwards, so the passes end. Returns the moved blocks' new positions by id.
export const clearAttachmentZones = nodes => {
    const clearance = (readThemeNumber('--attachment-zone-clearance') || 0);
    const blocks = nodes.filter(node => !node.parentId);
    const positions = new Map(blocks.map(node => [node.id, { ...node.position }]));
    const size = node => ({ width: node.measured?.width ?? node.style?.width ?? 0,
        height: node.measured?.height ?? node.data?.layoutHeight ?? 0 });
    const zones = nodes.filter(node => node.type === 'attachment-zone' && positions.has(node.parentId));
    const moved = new Map();
    for (let pass = 0; pass <= blocks.length; pass += 1) {
        const obstacles = [
            ...zones.map(zone => {
                const host = positions.get(zone.parentId);
                return { owner: zone.parentId, ownerTop: host.y, x: host.x + zone.position.x,
                    y: host.y + zone.position.y, width: zone.style?.width || 0, height: zone.style?.height || 0 };
            }),
            ...blocks.filter(node => moved.has(node.id)).map(node => {
                const position = positions.get(node.id);
                return { owner: node.id, ownerTop: position.y, ...position, ...size(node) };
            }),
        ];
        let changed = false;
        for (const obstacle of obstacles) {
            const bottom = obstacle.y + obstacle.height;
            for (const node of blocks) {
                if (node.id === obstacle.owner) continue;
                const position = positions.get(node.id);
                const { width, height } = size(node);
                if (position.y <= obstacle.ownerTop || position.x >= obstacle.x + obstacle.width ||
                    position.x + width <= obstacle.x || position.y >= bottom || position.y + height <= obstacle.y) continue;
                position.y = bottom + clearance;
                moved.set(node.id, position);
                changed = true;
            }
        }
        if (!changed) break;
    }
    return moved;
};

export default function AttachmentZone({ data }) {
    return <div className={`patchbay-attachment-zone ${data.blockType}`} role="group"
        aria-label={`Plug-ins attached to ${data.label}`}
        style={data.palette?.accent ? { '--block-accent': data.palette.accent } : undefined}>
        <div className="patchbay-attachment-zone-hole" />
    </div>;
}
