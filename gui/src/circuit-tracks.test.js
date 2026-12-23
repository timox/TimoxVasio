import { circuitTracks } from './circuit-tracks';

const box = (id, x, y) => ({ id, x, y, width: 100, height: 100 });
const boxes = [box('a', 0, 0), box('b', 0, 200), box('c', 0, 400), box('x', 500, 0), box('y', 500, 200), box('z', 500, 400)];
const link = (source, target, sourceHandle = 'out') => {
    const from = boxes.find(item => item.id === source), to = boxes.find(item => item.id === target);
    return { id: `${source}-${target}`, source, target, sourceHandle, sourceX: from.x + 100, sourceY: from.y + 50, targetX: to.x, targetY: to.y + 50 };
};
const trunk = points => points.slice(1).map((point, i) => [points[i], point]).find(([a, b]) => a.x === b.x)[0].x;

test('links from different outputs get their own track and keep their ports', () => {
    const links = [link('a', 'z'), link('b', 'x'), link('c', 'y')];
    const tracks = circuitTracks(links, boxes);
    expect(new Set([...tracks.values()].map(trunk)).size).toBe(3);
    for (const item of links) {
        const points = tracks.get(item.id);
        expect(points[0]).toEqual({ x: item.sourceX, y: item.sourceY });
        expect(points[points.length - 1]).toEqual({ x: item.targetX, y: item.targetY });
        points.slice(1).forEach((point, i) => expect(point.x === points[i].x || point.y === points[i].y).toBe(true));
    }
});

test('links from the same output share their trunk', () => {
    const tracks = circuitTracks([link('b', 'x'), link('b', 'z')], boxes);
    expect(trunk(tracks.get('b-x'))).toBe(trunk(tracks.get('b-z')));
});

test('tracks are ordered so that two parallel links going down do not cross', () => {
    const tracks = circuitTracks([link('a', 'y'), link('b', 'z')], boxes);
    expect(trunk(tracks.get('a-y'))).toBeGreaterThan(trunk(tracks.get('b-z')));
});
