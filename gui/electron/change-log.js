const fs = require('node:fs/promises');
const path = require('node:path');

const largest = 1024 * 1024;

// Names in the log are the ones the graph shows. Endpoint ids stay readable when a port is gone.
function endpointNames(state) {
    const physical = new Map();
    for (const driver of state?.physicalDrivers || [])
        for (const port of [...(driver.inputEndpoints || []), ...(driver.outputEndpoints || [])]) physical.set(port.id, port.name);
    const processes = new Map((state?.virtualDrivers || []).flatMap(driver => driver.clients || [])
        .map(client => [String(client.pid), client.processName]));
    return id => {
        const virtual = /^virtual:[^:]+:(\d+)(?:@\d+)?:(input|output):(\d+)$/.exec(id);
        if (virtual) return { owner: `${processes.get(virtual[1]) || `PID ${virtual[1]}`} ${virtual[2] === 'input' ? 'In' : 'Out'}`, channel: Number(virtual[3]) };
        return { owner: physical.get(id) || state?.routeEndpoints?.[id]?.name || id, channel: null };
    };
}

const channels = (first, last) => first === null ? '' : first === last ? ` ${first}` : ` ${first}–${last}`;
const gain = route => route.mute ? 'muted' : `${route.gainDb > 0 ? '+' : ''}${route.gainDb} dB`;

// "Connected Renoise.exe Out 1–2 → scsynth.exe In 1–2 (0 dB)": neighbouring channels share one text.
function describeRouting(state, next) {
    const name = endpointNames(state);
    const before = new Map((state?.configuredRoutes || state?.routes || []).map(route => [route.id, route]));
    const after = new Map((next.routes || []).map(route => [route.id, route]));
    const changes = [];
    const add = (verb, route, detail) => {
        const source = name(route.sourceEndpointId), destination = name(route.destinationEndpointId);
        const last = changes[changes.length - 1];
        if (last && last.verb === verb && last.detail === detail && last.source.owner === source.owner &&
            last.destination.owner === destination.owner && source.channel !== null && destination.channel !== null &&
            last.sourceEnd + 1 === source.channel && last.destinationEnd + 1 === destination.channel) {
            last.sourceEnd = source.channel;
            last.destinationEnd = destination.channel;
        } else changes.push({ verb, detail, source, destination, sourceEnd: source.channel, destinationEnd: destination.channel });
    };
    for (const route of after.values()) {
        const old = before.get(route.id);
        if (!old) add('Connected', route, gain(route));
        else if (old.sourceEndpointId !== route.sourceEndpointId || old.destinationEndpointId !== route.destinationEndpointId) {
            add('Disconnected', old, '');
            add('Connected', route, gain(route));
        } else if (old.gainDb !== route.gainDb || old.mute !== route.mute) add('Changed', route, `${gain(old)} to ${gain(route)}`);
    }
    for (const route of before.values()) if (!after.has(route.id)) add('Disconnected', route, '');
    const lines = changes.map(({ verb, detail, source, destination, sourceEnd, destinationEnd }) =>
        `${verb} ${source.owner}${channels(source.channel, sourceEnd)} → ${destination.owner}${channels(destination.channel, destinationEnd)}${detail ? ` (${detail})` : ''}`);
    const engine = state?.engine || {};
    if ('physicalDriverId' in next && (next.physicalDriverId ?? null) !== (engine.physicalDriverId ?? null)) {
        const driver = (state?.physicalDrivers || []).find(item => item.id === next.physicalDriverId);
        lines.push(`Audio device: ${driver?.name || next.physicalDriverId || 'none'}`);
    }
    if (next.clockSource?.kind && next.clockSource.kind !== engine.clockSource?.kind) lines.push(`Clock source: ${next.clockSource.kind}`);
    if (next.sampleRate && next.sampleRate !== engine.sampleRate) lines.push(`Sample rate: ${next.sampleRate} Hz`);
    if (next.bufferFrames && next.bufferFrames !== engine.bufferFrames) lines.push(`Buffer: ${next.bufferFrames} frames`);
    if (next.wasapiBridges && JSON.stringify(next.wasapiBridges) !== JSON.stringify(state?.configuredWasapiBridges || [])) lines.push('Windows audio bridges changed');
    if (next.defaultClientChannels && JSON.stringify(next.defaultClientChannels) !== JSON.stringify(state?.defaultClientChannels)) lines.push('Default application channels changed');
    return lines;
}

function describeMidi(before, next) {
    const port = id => before?.ports?.find(item => item.id === id)?.name || id;
    const old = new Map((before?.configuration?.routes || []).map(route => [route.id, route]));
    const now = new Map((next.routes || []).map(route => [route.id, route]));
    const lines = [];
    const link = route => `${port(route.source)} → ${port(route.destination)}`;
    for (const route of now.values()) {
        if (!old.has(route.id)) lines.push(`MIDI connected ${link(route)}`);
        else if (JSON.stringify(old.get(route.id)) !== JSON.stringify(route)) lines.push(`MIDI changed ${link(route)}`);
    }
    for (const route of old.values()) if (!now.has(route.id)) lines.push(`MIDI disconnected ${link(route)}`);
    return lines;
}

const settings = value => Object.entries(value || {}).filter(([, item]) => typeof item !== 'object' || item === null)
    .map(([key, item]) => `${key} ${item}`).join(', ');

// Every change made from this interface or a remote device, with its author. One JSON object per line.
function createChangeLog({ file, onEntry = () => {}, onError = () => {} }) {
    let writing = Promise.resolve();
    const write = (level, message, component = 'changes') => {
        const entry = { timestamp: new Date().toISOString(), level, component, message };
        onEntry(entry);
        writing = writing.then(async () => {
            await fs.mkdir(path.dirname(file), { recursive: true });
            const size = await fs.stat(file).then(info => info.size, () => 0);
            if (size > largest) await fs.rename(file, `${file}.1`);
            await fs.appendFile(file, JSON.stringify(entry) + '\n');
        }).catch(onError);
        return writing;
    };
    const writeAll = (author, lines, most = 8) => {
        for (const line of lines.slice(0, most)) write('info', `${author}: ${line}`);
        if (lines.length > most) write('info', `${author}: ${lines.length - most} more changes in the same operation`);
    };
    return { write, writeAll, settled: () => writing };
}

module.exports = { createChangeLog, describeRouting, describeMidi, settings };
