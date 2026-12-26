import { circuitPoints } from './patchbay-circuit';

const spacing = 9;
const blockMargin = 6;
const stub = 8;
const fanHeight = 36;

const isVertical = (a, b) => a.x === b.x;
const overlap = (a, b) => Math.min(a.to, b.to) - Math.max(a.from, b.from) > -spacing;
// Two links on one line are harder to read than two that cross.
const crosses = (a, b) => {
    if (a.vertical === b.vertical) return Math.abs(a.at - b.at) < spacing / 2 && Math.min(a.to, b.to) > Math.max(a.from, b.from) ? 2 : 0;
    return a.at > b.from && a.at < b.to && b.at > a.from && b.at < a.to;
};
const spans = points => points.slice(1).map((point, index) => {
    const previous = points[index], vertical = isVertical(previous, point);
    const [p, q] = vertical ? [previous.y, point.y] : [previous.x, point.x];
    return { vertical, at: vertical ? point.x : point.y, from: Math.min(p, q), to: Math.max(p, q) };
});

// How far a segment can move sideways before it touches a block.
const freeRoom = (segment, boxes) => {
    let low = -Infinity, high = Infinity;
    for (const box of boxes) {
        const [from, to, start, end] = segment.vertical
            ? [box.y, box.y + box.height, box.x, box.x + box.width] : [box.x, box.x + box.width, box.y, box.y + box.height];
        if (to + blockMargin <= segment.from || from - blockMargin >= segment.to) continue;
        if (end <= segment.at) low = Math.max(low, end + blockMargin);
        else if (start >= segment.at) high = Math.min(high, start - blockMargin);
    }
    return [low, high];
};

// Spreads the links of one port. Links going up leave above those going down, and the one that
// turns first stays outside, so that links of one port do not cross each other.
const fanOut = (links, portOf, reach) => {
    const order = link => { const { dx, dy } = reach(link); return Math.sign(dy) * (1e6 - Math.min(Math.abs(dx), 9e5)); };
    const ports = new Map(), offsets = new Map();
    for (const link of links) ports.set(portOf(link), [...(ports.get(portOf(link)) || []), link]);
    for (const group of ports.values()) {
        const step = Math.min(spacing, fanHeight / Math.max(1, group.length - 1));
        group.sort((a, b) => order(a) - order(b) || reach(a).dy - reach(b).dy || (a.id < b.id ? -1 : 1))
            .forEach((link, index) => offsets.set(link.id, (index - (group.length - 1) / 2) * step));
    }
    return offsets;
};

// Joins a spread link to the centre of its port.
const joinPort = (points, offset, direction) => {
    const { x, y } = points[0];
    return offset ? [{ x, y: y - offset }, { x: x + direction * stub, y: y - offset }, { x: x + direction * stub, y }, ...points.slice(1)] : points;
};

// Every link keeps its own line from port to port. Links that would run on the same line
// get parallel tracks, in the order that crosses the fewest other links.
export function circuitTracks(links, boxes) {
    const leaving = fanOut(links, link => JSON.stringify([link.source, link.sourceHandle]), link => ({ dx: link.targetX - link.sourceX, dy: link.targetY - link.sourceY }));
    const arriving = fanOut(links, link => JSON.stringify([link.target, link.targetHandle ?? link.targetY]), link => ({ dx: link.sourceX - link.targetX, dy: link.sourceY - link.targetY }));
    const routes = links.map(link => ({ id: link.id, net: link.id,
        points: circuitPoints({ ...link, sourceY: link.sourceY + leaving.get(link.id), targetY: link.targetY + arriving.get(link.id) }, boxes)
            ?.map(point => ({ ...point })) })).filter(route => route.points);
    const count = () => {
        const all = routes.map(route => ({ net: route.net, spans: spans(route.points) }));
        let total = 0;
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++)
            if (all[i].net !== all[j].net) for (const a of all[i].spans) for (const b of all[j].spans) total += crosses(a, b);
        return total;
    };
    const moveTo = (segment, at) => {
        const axis = segment.vertical ? 'x' : 'y';
        segment.route.points[segment.index][axis] = at;
        segment.route.points[segment.index + 1][axis] = at;
    };
    let remaining = links.length <= 60 ? 400 : 0; // Bounds the ordering work on large maps.
    for (const vertical of [true, false]) {
        // The first and last segments stay on their ports; every other one can move sideways.
        const segments = routes.flatMap(route => spans(route.points).map((span, index) => ({ ...span, route, index }))
            .filter(segment => segment.vertical === vertical && segment.index > 0 && segment.index < route.points.length - 2));
        const pending = new Set([...segments].sort((a, b) => a.at - b.at || a.from - b.from));
        for (const first of pending) {
            pending.delete(first);
            const cluster = [first];
            for (let i = 0; i < cluster.length; i++) for (const other of pending)
                if (Math.abs(other.at - cluster[i].at) < spacing && overlap(other, cluster[i])) { cluster.push(other); pending.delete(other); }
            const tracks = [...new Set(cluster.map(segment => segment.route.net))];
            if (tracks.length < 2) continue;
            const rooms = cluster.map(segment => freeRoom(segment, boxes));
            const low = Math.max(...rooms.map(room => room[0])), high = Math.min(...rooms.map(room => room[1]));
            const step = Math.min(spacing, Math.max(0, high - low) / (tracks.length - 1));
            const width = step * (tracks.length - 1);
            const middle = cluster.reduce((sum, segment) => sum + segment.at, 0) / cluster.length;
            const start = Math.max(low, Math.min(high - width, middle - width / 2));
            const place = () => cluster.forEach(segment => moveTo(segment, start + step * tracks.indexOf(segment.route.net)));
            place();
            let best = remaining ? count() : 0;
            for (let improved = true; improved && remaining > 0;) {
                improved = false;
                for (let i = 0; i + 1 < tracks.length && remaining > 0; i++) {
                    remaining--;
                    [tracks[i], tracks[i + 1]] = [tracks[i + 1], tracks[i]];
                    place();
                    const total = count();
                    if (total < best) { best = total; improved = true; }
                    else { [tracks[i], tracks[i + 1]] = [tracks[i + 1], tracks[i]]; place(); }
                }
            }
        }
    }
    return new Map(routes.map(({ id, points }) => {
        const joined = joinPort(points, leaving.get(id), 1);
        return [id, joinPort(joined.reverse(), arriving.get(id), -1).reverse()];
    }));
}

const labelHeight = 22;
const labelWidth = text => text.length * 7 + 20;

// Puts each label on its own link, away from the other labels and, where possible, from the other links.
export function placeLabels(tracks, texts) {
    const lines = [...tracks].map(([id, points]) => ({ id, spans: spans(points) }));
    const placed = [], positions = new Map();
    for (const { id, spans: own } of lines) {
        const text = texts.get(id);
        if (!text) continue;
        const width = labelWidth(text);
        let best = null;
        for (const span of own) for (const part of [.5, .3, .7, .15, .85]) {
            const along = span.from + (span.to - span.from) * part;
            const [x, y] = span.vertical ? [span.at, along] : [along, span.at];
            const covers = (left, right, top, bottom) => left < x + width / 2 && right > x - width / 2 && top < y + labelHeight / 2 && bottom > y - labelHeight / 2;
            const labels = placed.filter(box => covers(box.x - box.width / 2, box.x + box.width / 2, box.y - labelHeight / 2, box.y + labelHeight / 2)).length;
            const links = lines.filter(line => line.id !== id && line.spans.some(other => other.vertical
                ? covers(other.at, other.at, other.from, other.to) : covers(other.from, other.to, other.at, other.at))).length;
            const cramped = span.vertical || span.to - span.from < width;
            const cost = labels * 1000 + links * 40 + (cramped ? 60 : 0) + Math.abs(part - .5) * 20 - Math.min(span.to - span.from, 400) / 20;
            if (!best || cost < best.cost) best = { x, y, width, cost };
        }
        if (best) { placed.push(best); positions.set(id, best); }
    }
    return positions;
}
