import { circuitPoints } from './patchbay-circuit';

const spacing = 9;
const blockMargin = 6;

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

// Links from one output may share a trunk. Links from different outputs that would run on the
// same line get parallel tracks, in the order that crosses the fewest other links.
export function circuitTracks(links, boxes) {
    const routes = links.map(link => ({ id: link.id, net: `${link.source}\u0000${link.sourceHandle}`,
        points: circuitPoints(link, boxes)?.map(point => ({ ...point })) })).filter(route => route.points);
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
    return new Map(routes.map(route => [route.id, route.points]));
}
