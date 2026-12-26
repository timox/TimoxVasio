import { circuitTracks, placeLabels } from './circuit-tracks';
import { emphasizeEdges } from './MidiGraphCanvas';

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

test('links of one port leave and arrive on separate lines', () => {
    const links = [link('b', 'x'), link('b', 'y'), link('b', 'z'), link('a', 'z')];
    const tracks = circuitTracks(links, boxes);
    const long = [...tracks].flatMap(([id, points]) => points.slice(1).map((point, i) => ({ id, a: points[i], b: point })))
        .filter(({ a, b }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 40);
    for (const one of long) for (const two of long) {
        if (one.id >= two.id) continue;
        for (const [at, along] of [['x', 'y'], ['y', 'x']]) {
            if (one.a[at] !== one.b[at] || two.a[at] !== two.b[at] || one.a[at] !== two.a[at]) continue;
            const range = ({ a, b }) => [Math.min(a[along], b[along]), Math.max(a[along], b[along])];
            expect(Math.min(range(one)[1], range(two)[1]) - Math.max(range(one)[0], range(two)[0])).toBeLessThanOrEqual(0);
        }
    }
    for (const item of links) expect(tracks.get(item.id)[0]).toEqual({ x: item.sourceX, y: item.sourceY });
});

test('from one port, the nearer link stays outside the farther one', () => {
    const near = { ...link('b', 'x'), id: 'near' }, far = { ...link('b', 'x'), id: 'far', targetX: 900, targetHandle: 'far', target: 'w' };
    const tracks = circuitTracks([far, near], [...boxes, box('w', 900, 0)]);
    const lane = id => tracks.get(id)[2].y;
    expect(lane('near')).toBeLessThan(lane('far'));
});

test('labels of parallel links do not cover each other', () => {
    const links = [link('b', 'x'), link('b', 'y'), link('b', 'z')];
    const labels = [...placeLabels(circuitTracks(links, boxes), new Map(links.map(item => [item.id, 'Notes']))).values()];
    expect(labels).toHaveLength(3);
    labels.forEach((a, i) => labels.slice(i + 1).forEach(b =>
        expect(Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= 22).toBe(true)));
});

test('pointing at a block or a cable fades the unrelated cables', () => {
    const edges = [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'c', target: 'd' }];
    const faded = pointed => emphasizeEdges(edges, pointed).filter(edge => edge.data?.subdued).map(edge => edge.id);
    expect(faded('node:a')).toEqual(['2']);
    expect(faded('edge:2')).toEqual(['1']);
    expect(faded('node:unlinked')).toEqual([]);
    expect(faded(null)).toEqual([]);
});

test('tracks are ordered so that two parallel links going down do not cross', () => {
    const tracks = circuitTracks([link('a', 'y'), link('b', 'z')], boxes);
    expect(trunk(tracks.get('a-y'))).toBeGreaterThan(trunk(tracks.get('b-z')));
});
