const systemNames = {
    0xF1: 'MTC quarter frame', 0xF2: 'Song position', 0xF3: 'Song select', 0xF6: 'Tune request',
    0xF8: 'Timing clock', 0xFA: 'Start', 0xFB: 'Continue', 0xFC: 'Stop',
    0xFE: 'Active sensing', 0xFF: 'System reset',
};

export function decodeMidiMonitorPacket(words) {
    const word = words?.[0] >>> 0;
    const type = word >>> 28;
    const status = (word >>> 16) & 0xFF;
    const first = (word >>> 8) & 0x7F;
    const second = word & 0x7F;
    const value14 = first | (second << 7);
    if (type === 1) {
        const detail = status === 0xF1 ? `Type ${first >> 4} · Value ${first & 0x0F}`
            : status === 0xF2 ? `Position ${value14} MIDI beats` : status === 0xF3 ? `Song ${first}` : '';
        return { type: systemNames[status] || 'System message', detail };
    }
    if (type === 3) {
        const packet = ['Complete', 'Start', 'Continue', 'End'][(status >> 4) & 0x0F];
        const bytes = status & 0x0F;
        return { type: 'System exclusive', detail: packet ? `${packet} · ${bytes} data bytes` : '' };
    }
    if (type !== 2) return { type: 'Unknown MIDI packet', detail: '' };
    const channel = (status & 0x0F) + 1;
    switch (status >> 4) {
    case 0x8: return { type: 'Note off', channel, detail: `Note ${first} · Velocity ${second}` };
    case 0x9: return { type: second ? 'Note on' : 'Note off', channel, detail: `Note ${first} · Velocity ${second}` };
    case 0xA: return { type: 'Polyphonic pressure', channel, detail: `Note ${first} · Pressure ${second}` };
    case 0xB: return { type: 'Control change', channel, detail: `Controller ${first} · Value ${second}` };
    case 0xC: return { type: 'Program change', channel, detail: `Program ${first}` };
    case 0xD: return { type: 'Channel pressure', channel, detail: `Pressure ${first}` };
    case 0xE: return { type: 'Pitch bend', channel, detail: `Value ${value14 - 8192}` };
    default: return { type: 'Channel message', channel, detail: '' };
    }
}

// Only count gaps between polls. Eviction from the display history is normal.
export function captureMidi(previous, packets) {
    if (!packets?.length) return previous;
    const restarted = packets.at(-1).sequence < previous.cursor;
    const cursor = restarted ? 0 : previous.cursor;
    const fresh = packets.filter(packet => packet.sequence > cursor);
    if (!fresh.length) return previous;
    const last = fresh.at(-1).sequence;
    return {
        cursor: last,
        missed: (restarted ? 0 : previous.missed) + last - cursor - fresh.length,
        received: (restarted ? 0 : previous.received) + fresh.length,
        packets: (restarted ? [] : previous.packets).concat(fresh).slice(-1024),
        restarted: restarted || previous.restarted
    };
}

export function midiMonitorRows(messages, baselineSequence, groupRepeats) {
    const rows = [];
    for (const packet of messages) {
        if (packet.sequence <= baselineSequence) continue;
        const previous = rows[rows.length - 1];
        const identical = groupRepeats && previous && previous.sequence + previous.count === packet.sequence &&
            previous.generation === packet.generation && previous.timestampSource === packet.timestampSource &&
            previous.words?.length === packet.words?.length &&
            previous?.words?.every((word, index) => word === packet.words[index]);
        if (identical) {
            previous.count++;
            previous.latest = packet.unixMs;
            previous.eventNs = packet.eventNs;
            previous.frame = packet.frame;
        } else {
            rows.push({ ...packet, latest: packet.unixMs, count: 1, ...decodeMidiMonitorPacket(packet.words) });
        }
    }
    return rows.reverse();
}
