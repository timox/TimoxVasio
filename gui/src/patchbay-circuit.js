import { readThemeNumber } from './theme/read-theme-token';

const clearance = 16;
const bendCost = 25;

const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const ordered = values => [...new Set(values)].sort((a, b) => a - b);
const pointInside = (point, box) => point.x > box.left && point.x < box.right &&
    point.y > box.top && point.y < box.bottom;
const segmentClear = (a, b, boxes) => !boxes.some(box => a.y === b.y
    ? a.y > box.top && a.y < box.bottom && Math.max(a.x, b.x) > box.left && Math.min(a.x, b.x) < box.right
    : a.x > box.left && a.x < box.right && Math.max(a.y, b.y) > box.top && Math.min(a.y, b.y) < box.bottom);

const enqueue = (queue, entry) => {
    let low = 0, high = queue.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (queue[mid].priority > entry.priority) low = mid + 1;
        else high = mid;
    }
    queue.splice(low, 0, entry);
};

// Search only endpoint and rectangle-border coordinates. A turn has a small
// cost so equally short paths prefer a few long segments.
const orthogonalPath = (start, end, boxes) => {
    const xs = ordered([start.x, end.x, ...boxes.flatMap(box => [box.left, box.right])]);
    const ys = ordered([start.y, end.y, ...boxes.flatMap(box => [box.top, box.bottom])]);
    const first = { point: start, col: xs.indexOf(start.x), row: ys.indexOf(start.y), axis: 0, cost: 0 };
    const queue = [{ ...first, priority: distance(start, end) }];
    const steps = [[1, 0], [-1, 0], [0, -1], [0, 1]];
    const best = new Map();
    while (queue.length) {
        const current = queue.pop();
        const key = (current.row * xs.length + current.col) * 2 + current.axis;
        if (best.has(key) && best.get(key) <= current.cost) continue;
        best.set(key, current.cost);
        if (current.point.x === end.x && current.point.y === end.y) {
            const points = [];
            for (let edge = current; edge; edge = edge.previous) points.push(edge.point);
            return points.reverse();
        }
        for (const [dx, dy] of steps) {
            const col = current.col + dx, row = current.row + dy;
            const x = xs[col], y = ys[row];
            if (x === undefined || y === undefined) continue;
            const point = { x, y };
            if (!segmentClear(current.point, point, boxes)) continue;
            const axis = dx ? 0 : 1;
            const cost = current.cost + distance(current.point, point) + (axis === current.axis ? 0 : bendCost);
            const nextKey = (row * xs.length + col) * 2 + axis;
            if (best.has(nextKey) && best.get(nextKey) <= cost) continue;
            enqueue(queue, { point, col, row, axis, cost, priority: cost + distance(point, end), previous: current });
        }
    }
    return null;
};

const simplify = points => {
    const corners = [];
    for (const point of points) {
        const last = corners[corners.length - 1];
        const previous = corners[corners.length - 2];
        if (last && !distance(last, point)) continue;
        if (previous && ((previous.x === last.x && last.x === point.x) ||
            (previous.y === last.y && last.y === point.y)) &&
            distance(previous, point) === distance(previous, last) + distance(last, point)) corners.pop();
        corners.push(point);
    }
    return corners;
};

export const circuitPoints = ({ source, target, sourceX, sourceY, targetX, targetY }, nodes, lane = 0) => {
    const margin = clearance + Math.min(lane, 5) * 5;
    const boxes = nodes.map(({ id, x, y, width, height }) => ({ id,
        left: x - margin, right: x + width + margin, top: y - margin, bottom: y + height + margin }));
    const from = { x: sourceX, y: sourceY }, to = { x: targetX, y: targetY };
    const start = { x: Math.max(sourceX + margin, boxes.find(box => box.id === source)?.right ?? -Infinity), y: sourceY };
    const end = { x: Math.min(targetX - margin, boxes.find(box => box.id === target)?.left ?? Infinity), y: targetY };
    if (boxes.some(box => pointInside(start, box) || pointInside(end, box)) ||
        !segmentClear(from, start, boxes.filter(box => box.id !== source)) ||
        !segmentClear(end, to, boxes.filter(box => box.id !== target))) return null;
    if (start.x <= end.x) {
        const gap = end.x - start.x;
        const trunk = start.x + gap / 2 + Math.min(lane * 8, gap / 4);
        const direct = [start, { x: trunk, y: start.y }, { x: trunk, y: end.y }, end];
        if (direct.slice(1).every((point, index) => segmentClear(direct[index], point, boxes)))
            return simplify([from, ...direct, to]);
    }
    const middle = orthogonalPath(start, end, boxes);
    return middle && simplify([from, ...middle, to]);
};

export const getCircuitPath = (geometry, nodes, lane) => circuitPathFrom(circuitPoints(geometry, nodes, lane));

export const circuitPathFrom = (points, labelAt) => {
    if (!points || points.length < 2) return null;
    const cornerRadius = readThemeNumber('--circuit-corner-radius');
    let path = `M${points[0].x},${points[0].y}`;
    let labelDistance = -1;
    let label = points[0];
    for (let i = 1; i < points.length; i++) {
        const before = points[i - 1], corner = points[i], after = points[i + 1];
        const length = distance(before, corner);
        const horizontal = before.y === corner.y;
        const score = length + (horizontal && length >= 64 ? 10000 : 0);
        if (score > labelDistance) {
            labelDistance = score;
            label = { x: (before.x + corner.x) / 2, y: (before.y + corner.y) / 2 };
        }
        if (after) {
            const radius = Math.min(cornerRadius, length / 2, distance(corner, after) / 2);
            const inset = (a, b) => `${a.x + Math.sign(b.x - a.x) * radius},${a.y + Math.sign(b.y - a.y) * radius}`;
            path += ` L${inset(corner, before)} Q${corner.x},${corner.y} ${inset(corner, after)}`;
        } else path += ` L${corner.x},${corner.y}`;
    }
    label = labelAt || label;
    return [path, label.x, label.y];
};
