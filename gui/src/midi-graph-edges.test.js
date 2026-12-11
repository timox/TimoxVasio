import { makeMidiGraphEdges } from './midi-graph-edges';

const edgesFor = (internal, active) => {
    const source = { id: 'source', label: 'Keyboard', kind: internal ? 'bridge' : 'device', ports: [] };
    const target = { id: 'target', label: 'Synth', kind: internal ? 'bridge' : 'device', ports: [] };
    return makeMidiGraphEdges({ routes: [{ id: 'notes', source: 'in', destination: 'out' }], widgets: [],
        portOwner: new Map([['in', source], ['out', target]]), portById: new Map(), portLabel: id => id,
        statusById: { notes: { active } }, observations: {}, now: 0, blocks: {}, cables: {} })[0];
};

test('ordinary and synchronized connections use distinct semantic tokens', () => {
    expect(edgesFor(false, true).style.stroke).toBe('var(--cable-midi)');
    expect(edgesFor(true, true).style.stroke).toBe('var(--cable-midi-timed)');
    expect(edgesFor(true, true).data.ignoreObstacles).toContain('midi-synchronized-domain');
});

test('an inactive synchronized connection is visibly cut', () => {
    expect(edgesFor(true, false).style).toMatchObject({ stroke: 'var(--cable-muted)', strokeDasharray: 'var(--cable-dash-muted)' });
});
