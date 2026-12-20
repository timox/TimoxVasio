import { traceText } from './MidiTraceTools';
import { midiMonitorRows } from './midi-monitor-messages';

test('CSV preserves each packet, exact nanoseconds, raw UMP, direction and spreadsheet-safe port names', () => {
    const packets = [0x10FA0000, 0x10F80000, 0x10F80000].map((word, i) => ({
        sequence: i + 1, words: [word], unixMs: 1700000000000, eventNs: '9007199254740993',
        timestampSource: 'service', frame: 0, generation: 5
    }));
    const rows = midiMonitorRows(packets, 0, false).reverse();
    const csv = traceText({ id: 'midi:1', name: '=USB,"A"', sent: false }, rows, true);
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toContain('"Incoming","\'=USB,""A""","midi:1","1"');
    expect(csv).toContain('"10FA0000","9007199254740993","service","0","5"');
    expect(csv.match(/Timing clock/g)).toHaveLength(2);
});
