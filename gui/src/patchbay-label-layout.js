import { useLayoutEffect } from 'react';

const padding = 4;
const pathStops = [.5, .38, .62, .26, .74, .14, .86, .06, .94];

export function placeCableLabel(anchor, size, candidates, occupied) {
    const anchors = [anchor, ...candidates];
    const fits = ({ x, y }) => !occupied.some(box =>
        Math.abs(box.x - x) < (box.width + size.width) / 2 + padding &&
        Math.abs(box.y - y) < (box.height + size.height) / 2 + padding);
    const onPath = anchors.find(fits);
    if (onPath) return { x: onPath.x, y: onPath.y, tether: 0 };

    for (let lane = 1; lane <= occupied.length + 1; lane++) {
        const distance = lane * (size.height + padding);
        for (const tether of [-distance, distance]) {
            const origin = anchors.find(point => fits({ x: point.x, y: point.y + tether }));
            if (origin) return { x: origin.x, y: origin.y + tether, tether };
        }
    }
    return { ...anchor, tether: 0 };
}

export function useCableLabelLayout(graphRef, getNodes) {
    useLayoutEffect(() => {
        const graph = graphRef.current;
        if (!graph) return undefined;
        let frame;
        const layout = () => {
            frame = undefined;
            const paths = new Map([...graph.querySelectorAll('.react-flow__edge-path')].map(path => [path.id, path]));
            // A child node's position is relative to its parent: add the parents' positions.
            const nodes = getNodes();
            const byId = new Map(nodes.map(node => [node.id, node]));
            const origin = node => {
                let x = 0, y = 0;
                for (let item = node; item; item = byId.get(item.parentId)) { x += item.position.x; y += item.position.y; }
                return { x, y };
            };
            const occupied = nodes.flatMap(node => {
                const { width, height } = node.measured || {};
                if (!width || !height) return [];
                const { x, y } = origin(node);
                return [{ x: x + width / 2, y: y + height / 2, width, height }];
            });
            // Text a node draws outside its box (a card's side labels) is occupied too.
            for (const element of graph.querySelectorAll('[data-label-obstacle]')) {
                const node = byId.get(element.closest('.react-flow__node')?.dataset.id);
                const { offsetWidth: width, offsetHeight: height } = element;
                if (!node || !width || !height) continue;
                const { x, y } = origin(node);
                occupied.push({ x: x + element.offsetLeft + width / 2, y: y + element.offsetTop + height / 2, width, height });
            }
            const labels = [...graph.querySelectorAll('[data-cable-label]')];
            for (const label of labels.filter(label => label.dataset.meterPosition !== undefined)) {
                const path = paths.get(label.dataset.cableLabel);
                if (!path?.getTotalLength) continue;
                const point = path.getPointAtLength(path.getTotalLength() * Number(label.dataset.meterPosition) / 100);
                occupied.push({ x: point.x, y: point.y, width: 44, height: 44 });
            }
            for (const label of labels.filter(label => label.dataset.meterPosition === undefined)) {
                const { offsetWidth: width, offsetHeight: height } = label;
                if (!width || !height) continue;
                const anchor = { x: Number(label.dataset.labelX), y: Number(label.dataset.labelY) };
                const path = paths.get(label.dataset.cableLabel);
                const length = path?.getTotalLength?.() || 0;
                const positions = length ? pathStops.map(stop => path.getPointAtLength(length * stop)) : [];
                const placement = placeCableLabel(anchor, { width, height }, positions, occupied);
                occupied.push({ x: placement.x, y: placement.y, width, height });
                label.style.setProperty('--cable-label-x', `${placement.x - anchor.x}px`);
                label.style.setProperty('--cable-label-y', `${placement.y - anchor.y}px`);
                label.style.setProperty('--cable-tether-length', `${Math.max(0, Math.abs(placement.tether) - height / 2)}px`);
                label.dataset.cableTether = placement.tether < 0 ? 'below' : placement.tether > 0 ? 'above' : '';
            }
        };
        const schedule = () => { frame ??= window.requestAnimationFrame(layout); };
        const observer = new MutationObserver(schedule);
        observer.observe(graph, { subtree: true, childList: true, attributes: true,
            attributeFilter: ['d', 'data-label-x', 'data-label-y', 'data-label-text', 'data-meter-position'] });
        const panel = graph.closest('[role="tabpanel"]');
        if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
        schedule();
        return () => { observer.disconnect(); window.cancelAnimationFrame(frame); };
    }, [graphRef, getNodes]);
}
