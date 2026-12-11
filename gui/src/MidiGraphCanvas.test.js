import { synchronizedDomainNodes } from './MidiGraphCanvas';

test('domain encloses internal ports and clock while external nodes remain outside after dragging', () => {
    const nodes = [
        { id: 'midi-router', position: { x: 0, y: 0 } },
        { id: 'midi-alias:one', position: { x: 500, y: 300 } },
        { id: 'midi-engine-clock', position: { x: 900, y: -200 } },
        { id: 'midi-device:usb', position: { x: 600, y: 200 } },
        { id: 'midi-process:app', position: { x: 950, y: 200 } }
    ].map(node => ({ ...node, measured: { width: 320, height: 220 } }));
    for (const clockX of [900, -800]) {
        nodes[2].position.x = clockX;
        const rendered = synchronizedDomainNodes(nodes);
        const domain = rendered[0], device = rendered.find(node => node.id === 'midi-device:usb');
        for (const id of ['midi-alias:one', 'midi-engine-clock']) {
            const node = rendered.find(item => item.id === id);
            expect(node.position.x).toBeGreaterThanOrEqual(domain.position.x);
            expect(node.position.x + 320).toBeLessThan(domain.position.x + domain.style.width);
            expect(node.position.y).toBeGreaterThan(domain.position.y);
            expect(node.position.y + 220).toBeLessThan(domain.position.y + domain.style.height);
        }
        expect(device.position.x + 320).toBeLessThan(domain.position.x);
        const app = rendered.find(node => node.id === 'midi-process:app');
        expect(app.position.y >= device.position.y + 220 || app.position.x >= device.position.x + 320).toBe(true);
        const router = rendered.find(node => node.id === 'midi-router');
        expect(router.position.y).toBeLessThan(domain.position.y);
        expect(router.position.x).toBeGreaterThan(domain.position.x);
    }
    expect(nodes[3].position).toEqual({ x: 600, y: 200 });
});

test('assignment links terminate on nonconnectable boundary markers, not alias handles', () => {
    const nodes = [{ id: 'midi-router', position: { x: 0, y: 0 } },
        { id: 'midi-alias:keys', position: { x: 400, y: 100 } }];
    const edges = [{ id: 'assignment:keys:in', source: 'device', target: 'midi-alias:keys',
        data: { assignment: { aliasId: 'midi-alias:keys', side: 'in' } } }];
    const projected = synchronizedDomainNodes(nodes, edges);
    const gate = projected.find(node => node.id.startsWith('midi-boundary:'));
    expect(gate).toBeDefined();
    expect(gate.connectable).toBe(false);
    expect(gate.position.x + 5).toBe(projected[0].position.x);
});
