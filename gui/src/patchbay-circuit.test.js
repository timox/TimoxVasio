import { circuitPoints, getCircuitPath } from './patchbay-circuit';

const source = { id: 'source', x: 0, y: 30, width: 100, height: 100 };
const target = { id: 'target', x: 500, y: 30, width: 100, height: 100 };
const blocker = { id: 'between', x: 220, y: 40, width: 150, height: 100 };
const geometry = { source: source.id, target: target.id, sourceX: 100, sourceY: 80, targetX: 500, targetY: 80 };

test('circuit avoids intervening blocks and reserves different lanes', () => {
    const nodes = [source, target, blocker];
    const points = circuitPoints(geometry, nodes);
    const parallel = circuitPoints(geometry, nodes, 1);
    expect(points[0]).toEqual({ x: 100, y: 80 });
    expect(points[points.length - 1]).toEqual({ x: 500, y: 80 });
    for (const route of [points, parallel]) {
        for (let i = 1; i < route.length; i++) {
            const a = route[i - 1], b = route[i];
            expect(a.x === b.x || a.y === b.y).toBe(true);
            const crosses = a.y === b.y
                ? a.y > 40 && a.y < 140 && Math.min(a.x, b.x) < 370 && Math.max(a.x, b.x) > 220
                : a.x > 220 && a.x < 370 && Math.min(a.y, b.y) < 140 && Math.max(a.y, b.y) > 40;
            expect(crosses).toBe(false);
        }
    }
    expect(parallel).not.toEqual(points);
    const [path, labelX, labelY] = getCircuitPath(geometry, nodes);
    expect(path).toContain(' Q');
    expect(labelX).toBeGreaterThan(220);
    expect(labelY < 40 || labelY > 140).toBe(true);
});

test('circuit starts to the right and returns into the left of a looped block', () => {
    const loop = { ...geometry, target: source.id, targetX: 0 };
    const points = circuitPoints(loop, [source]);
    expect(points[1].x).toBeGreaterThan(100);
    expect(points[points.length - 2].x).toBeLessThan(0);
    expect(points.some(point => point.y < 30 || point.y > 130)).toBe(true);
});

test('circuit declines overlapping blocks when the handle is trapped', () => {
    const overlapping = { ...blocker, x: 95 };
    expect(circuitPoints(geometry, [source, target, overlapping])).toBeNull();
});
