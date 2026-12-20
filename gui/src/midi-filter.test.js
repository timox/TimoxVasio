import { filterMidi } from './midi-filter';
import { midiMonitorRows } from './midi-monitor-messages';

const rows = midiMonitorRows([0x20b04a60, 0x20904a60, 0x10f80000, 0x20c00300].map((word, i) =>
    ({ sequence: i + 1, words: [word] })), 0, false).map(row => ({ ...row, port: { sent: row.sequence === 1 } }));
test.each([
    ['all', 4], ['MESSAGE=cc data=74 valeur=96 canal=1', 1], ['data=0x4a', 2],
    ['message!=clock', 3], ['message=note', 1], ['sens=send', 1], ['code=0xF8', 1],
    ['data=0', 0], ['valeur=0', 0], ['message=pc', 1]
])('display predicate %s respects real MIDI message lengths', (query, count) => {
    expect(filterMidi(rows, query)).toEqual({ rows: expect.any(Array) });
    expect(filterMidi(rows, query).rows).toHaveLength(count);
});
test.each(['message=foo', 'canal=17', 'data=128', 'junk', 'data=1=2'])('invalid term %s is visible', term => {
    expect(filterMidi(rows, term).error).toContain(term);
});
