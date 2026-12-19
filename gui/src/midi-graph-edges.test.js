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
    expect(edgesFor(true, true).data.ignoreObstacles).toEqual([]);
});

test('an inactive synchronized connection is visibly cut', () => {
    expect(edgesFor(true, false).style).toMatchObject({ stroke: 'var(--cable-muted)', strokeDasharray: 'var(--cable-dash-muted)' });
});

test('cables identify filtered messages and avoid inventing clock correction for generated ticks', () => {
    const source = { id: 'midi-router', kind: 'router' };
    const target = { id: 'synth', kind: 'device', ports: [] };
    const edges = makeMidiGraphEdges({ routes: [
        { id: 'one', source: 'midi:clock:engine', destination: 'out', messages: ['clock'], reclock: true },
        { id: 'sync', source: 'keys', destination: 'out', messages: ['clock', 'start', 'continue', 'stop', 'songPosition'] },
        { id: 'two', source: 'keys', destination: 'out', action: 'deny', messages: ['clock'] }
    ], portOwner: new Map([['midi:clock:engine', source], ['keys', source], ['out', target]]),
    portById: new Map(), portLabel: id => id, statusById: { sync: { active: true }, one: { active: true }, two: { active: true } },
    observations: {}, now: 0, blocks: {}, cables: { two: { label: 'Synth' } } });
    expect(edges.map(edge => edge.data.label)).toEqual(['F8 only', 'F8 + transport + position · Correction off', 'Synth · Block Clock']);
});
