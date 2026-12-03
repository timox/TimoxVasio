import { decodeMidiMonitorPacket, midiMonitorRows } from './midi-monitor-messages';

test('decodes the observed MIDI traffic and keeps channels one-based', () => {
    expect(decodeMidiMonitorPacket([0x209F007F])).toEqual({
        type: 'Note on', channel: 16, detail: 'Note 0 · Velocity 127',
    });
    expect(decodeMidiMonitorPacket([0x20903C00])).toEqual({
        type: 'Note off', channel: 1, detail: 'Note 60 · Velocity 0',
    });
    expect(decodeMidiMonitorPacket([0x20B40740])).toMatchObject({
        type: 'Control change', channel: 5, detail: 'Controller 7 · Value 64',
    });
    expect(decodeMidiMonitorPacket([0x10F80000])).toEqual({ type: 'Timing clock', detail: '' });
    expect(decodeMidiMonitorPacket([0x30160001, 0x02030405])).toEqual({
        type: 'System exclusive', detail: 'Start · 6 data bytes',
    });
});

test('grouping keeps distinct sequences and filters packets from before the monitor opened', () => {
    const packets = [100, 101, 102, 103, 104].map((sequence, index) => ({
        sequence, unixMs: 200 + index, words: [sequence === 103 ? 0x10F80000 : 0x209F007F],
    }));
    expect(midiMonitorRows(packets, 100, false).map(row => row.sequence)).toEqual([104, 103, 102, 101]);
    expect(midiMonitorRows(packets, 100, true).map(({ sequence, count, latest }) => [sequence, count, latest]))
        .toEqual([[104, 1, 204], [103, 1, 203], [101, 2, 202]]);
});
