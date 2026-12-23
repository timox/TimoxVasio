import { readThemeNumber } from './theme/read-theme-token';

const columnGap = 160;
const rowGap = 72;
const groupGap = 112;
export const patchbayNodeWidth = () => readThemeNumber('--patchbay-node-width');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

// Keep existing and explicitly placed blocks fixed. Work in graph coordinates so
// zoom and pan cannot send a new client back to the default columns at the origin.
export function placeNewBlocks(nodes, existing = new Map()) {
    const fresh = node => !node.parentId && !existing.has(node.id) && !node.data?.savedPosition;
    if (!nodes.some(fresh)) return nodes;
    const zones = new Map(nodes.filter(n => n.type === 'attachment-zone').map(n => [n.parentId, n]));
    const box = node => {
        const zone = zones.get(node.id);
        return { ...node.position, width: node.measured?.width || node.style?.width || patchbayNodeWidth(),
            height: Math.max(node.measured?.height || node.data?.layoutHeight || 150,
                zone ? zone.position.y + zone.style.height : 0) };
    };
    const occupied = nodes.filter(node => !node.parentId && !fresh(node)).map(box);
    // A new session has no anchor yet. Keep the original three-column layout
    // for small graphs, and grow larger batches around their first block.
    if (!occupied.length && nodes.filter(fresh).length <= 3) return nodes;
    const first = !occupied.length && nodes.find(fresh);
    if (first) occupied.push(box(first));
    const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const cx = median(occupied.map(r => r.x + r.width / 2));
    const cy = median(occupied.map(r => r.y + r.height / 2));
    const gap = 36;
    return nodes.map(node => {
        if (node === first || !fresh(node)) return node;
        const { width, height } = box(node);
        let best, distance = Infinity;
        const consider = (x, y) => {
            const score = (x + width / 2 - cx) ** 2 + (y + height / 2 - cy) ** 2;
            if (score >= distance || occupied.some(r => x < r.x + r.width + gap && x + width + gap > r.x &&
                y < r.y + r.height + gap && y + height + gap > r.y)) return;
            best = { x, y };
            distance = score;
        };
        for (const r of occupied) {
            consider(r.x, r.y + r.height + gap);
            consider(r.x, r.y - height - gap);
            consider(r.x + r.width + gap, r.y);
            consider(r.x - width - gap, r.y);
        }
        occupied.push({ ...best, width, height });
        return { ...node, position: best };
    });
}

// Strongly connected blocks share a column.
const sharedRanks = (ids, outgoing) => {
    const index = new Map(), low = new Map(), stack = [], onStack = new Set(), sccOf = new Map(), sccs = [];
    let nextIndex = 0;
    const visit = id => {
        index.set(id, nextIndex); low.set(id, nextIndex++); stack.push(id); onStack.add(id);
        [...outgoing.get(id)].sort(compare).forEach(target => {
            if (!index.has(target)) { visit(target); low.set(id, Math.min(low.get(id), low.get(target))); }
            else if (onStack.has(target)) low.set(id, Math.min(low.get(id), index.get(target)));
        });
        if (low.get(id) === index.get(id)) {
            const members = []; let member;
            do { member = stack.pop(); onStack.delete(member); members.push(member); sccOf.set(member, sccs.length); } while (member !== id);
            sccs.push(members);
        }
    };
    ids.forEach(id => { if (!index.has(id)) visit(id); });
    const predecessors = sccs.map(() => new Set());
    outgoing.forEach((targets, source) => targets.forEach(target => {
        if (sccOf.get(source) !== sccOf.get(target)) predecessors[sccOf.get(target)].add(sccOf.get(source));
    }));
    const ranks = new Map();
    const rank = component => {
        if (!ranks.has(component)) ranks.set(component, Math.max(0, ...[...predecessors[component]].map(parent => rank(parent) + 1)));
        return ranks.get(component);
    };
    sccs.forEach((_, component) => rank(component));
    return id => rank(sccOf.get(id));
};

// Return links do not merge columns: the few links that go backwards are ignored.
const signalRanks = (ids, outgoing, incoming) => {
    const left = [], right = [], waiting = new Set(ids);
    const degree = (id, links) => [...links.get(id)].filter(other => waiting.has(other)).length;
    while (waiting.size) {
        const candidates = [...waiting];
        const sink = candidates.find(id => !degree(id, outgoing) && degree(id, incoming));
        const next = sink ?? candidates.find(id => !degree(id, incoming)) ??
            candidates.reduce((best, id) => degree(id, outgoing) - degree(id, incoming) >
                degree(best, outgoing) - degree(best, incoming) ? id : best);
        waiting.delete(next);
        if (sink) right.unshift(next); else left.push(next);
    }
    const sequence = new Map([...left, ...right].map((id, i) => [id, i])), ranks = new Map();
    [...sequence.keys()].forEach(id => ranks.set(id, Math.max(0, ...[...incoming.get(id)]
        .filter(parent => sequence.get(parent) < sequence.get(id)).map(parent => ranks.get(parent) + 1))));
    return id => ranks.get(id);
};

// Signal chains flow left to right. Feedback cycles share a layer, or
// follow the signal with followSignal (MIDI, where most blocks both send and receive); independent
// graphs get separate rectangles, packed into shelves instead of one tall pile.
export const arrangePatchbayNodes = (nodes, edges = [], { followSignal = false } = {}) => {
    if (!nodes.length) return [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    const ids = [...byId.keys()].sort(compare);
    const outgoing = new Map(ids.map(id => [id, new Set()]));
    const incoming = new Map(ids.map(id => [id, new Set()]));
    edges.forEach(({ source, target }) => {
        if (source !== target && byId.has(source) && byId.has(target)) {
            outgoing.get(source).add(target);
            incoming.get(target).add(source);
        }
    });
    const defaultWidth = patchbayNodeWidth();
    const size = id => {
        const node = byId.get(id);
        return { width: positive(node.measured?.width, defaultWidth),
            height: positive(node.measured?.height, positive(node.data?.layoutHeight, 150)) };
    };
    const rank = followSignal ? signalRanks(ids, outgoing, incoming) : sharedRanks(ids, outgoing);

    const seen = new Set(), groups = [];
    ids.forEach(root => {
        if (seen.has(root)) return;
        const members = [], pending = [root]; seen.add(root);
        while (pending.length) {
            const id = pending.pop(); members.push(id);
            [...outgoing.get(id), ...incoming.get(id)].forEach(neighbor => {
                if (!seen.has(neighbor)) { seen.add(neighbor); pending.push(neighbor); }
            });
        }
        const layers = [];
        members.sort(compare).forEach(id => {
            const level = rank(id);
            if (!layers[level]) layers[level] = [];
            layers[level].push(id);
        });
        // Barycentric sweeps reduce crossings with deterministic tie-breaking.
        for (let pass = 0; pass < 4; pass++) {
            const forward = pass % 2 === 0;
            const order = layers.map((_, i) => i);
            if (!forward) order.reverse();
            order.forEach(level => {
                const positions = new Map(layers.flatMap(layer => layer.map((id, i) => [id, i])));
                const score = id => {
                    const neighbors = [...(forward ? incoming : outgoing).get(id)]
                        .filter(other => rank(other) !== level);
                    return neighbors.length ? neighbors.reduce((sum, other) => sum + positions.get(other), 0) / neighbors.length : positions.get(id);
                };
                layers[level].sort((a, b) => score(a) - score(b) || compare(a, b));
            });
        }
        // The averages above settle on near misses: swap neighbours while it removes crossings.
        const links = members.flatMap(id => [...outgoing.get(id)].filter(other => rank(other) !== rank(id))
            .map(other => rank(id) < rank(other) ? [id, other] : [other, id]));
        const crossings = () => {
            const height = new Map(layers.flatMap(layer => layer.map((id, i) => [id, i - (layer.length - 1) / 2])));
            const at = ([from, to], level) => height.get(from) + (height.get(to) - height.get(from)) *
                (level - rank(from)) / (rank(to) - rank(from));
            let total = 0;
            for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) {
                const start = Math.max(rank(links[i][0]), rank(links[j][0])), end = Math.min(rank(links[i][1]), rank(links[j][1]));
                if (start < end && (at(links[i], start) - at(links[j], start)) * (at(links[i], end) - at(links[j], end)) < 0) total++;
            }
            return total;
        };
        let remaining = followSignal && links.length <= 80 ? 300 : 0, fewest = remaining ? crossings() : 0;
        for (let improved = true; improved && fewest && remaining > 0;) {
            improved = false;
            for (const layer of layers) for (let i = 0; i + 1 < layer.length && remaining > 0; i++) {
                remaining--;
                [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
                const total = crossings();
                if (total < fewest) { fewest = total; improved = true; }
                else [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
            }
        }
        // Wide fan-outs and feedback groups also need spatial distribution:
        // wrap a large rank into lanes before positioning the next rank.
        const layouts = layers.map(layer => {
            const averageWidth = layer.reduce((sum, id) => sum + size(id).width, 0) / layer.length;
            const averageHeight = layer.reduce((sum, id) => sum + size(id).height, 0) / layer.length;
            const lanes = layer.length < (followSignal ? 9 : 4) ? 1 : Math.min(layer.length, Math.max(2, Math.ceil(Math.sqrt(layer.length * averageHeight * 1.7 / averageWidth))));
            const widths = Array(lanes).fill(0), heights = Array(Math.ceil(layer.length / lanes)).fill(0);
            layer.forEach((id, i) => {
                widths[i % lanes] = Math.max(widths[i % lanes], size(id).width);
                heights[Math.floor(i / lanes)] = Math.max(heights[Math.floor(i / lanes)], size(id).height);
            });
            const offset = (values, at) => values.slice(0, at).reduce((sum, value) => sum + value + rowGap, 0);
            return { width: offset(widths, widths.length) - rowGap, height: offset(heights, heights.length) - rowGap,
                positions: layer.map((id, i) => [id, { x: offset(widths, i % lanes),
                    y: offset(heights, Math.floor(i / lanes)) + (heights[Math.floor(i / lanes)] - size(id).height) / 2 }]) };
        });
        const height = Math.max(...layouts.map(layout => layout.height)), positions = new Map();
        let x = 0;
        layouts.forEach(layout => {
            layout.positions.forEach(([id, position]) => positions.set(id, { x: x + position.x, y: (height - layout.height) / 2 + position.y }));
            x += layout.width + columnGap;
        });
        groups.push({ key: members[0], positions, width: x - columnGap, height, count: members.length });
    });
    groups.sort((a, b) => b.count - a.count || compare(a.key, b.key));
    const area = groups.reduce((sum, group) => sum + (group.width + groupGap) * (group.height + groupGap), 0);
    const targetWidth = Math.max(...groups.map(group => group.width), Math.sqrt(area * 1.7));
    const positions = new Map();
    let x = 30, y = 30, shelfHeight = 0;
    groups.forEach(group => {
        if (x > 30 && x - 30 + group.width > targetWidth) { x = 30; y += shelfHeight + groupGap; shelfHeight = 0; }
        group.positions.forEach((position, id) => positions.set(id, { x: x + position.x, y: y + position.y }));
        x += group.width + groupGap; shelfHeight = Math.max(shelfHeight, group.height);
    });
    return nodes.map(node => ({ ...node, position: positions.get(node.id) }));
};
