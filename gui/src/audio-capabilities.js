// Compatibility defaults for engines predating routing capabilities and ports
// created locally in a draft before they appear in the engine inventory.
const legacyClock = {
    sampleRate: { minimum: 8000, maximum: 384000 },
    bufferFrames: { minimum: 16, maximum: 8192 }
};
const legacyMeter = { presenceDbfs: -90, floorDbfs: -90, ceilingDbfs: 0, floorLufs: -60, ceilingLufs: 0 };
const legacyRoutes = {
    'physical-input': ['virtual-input', 'physical-output', 'wasapi-render', 'native-destination'],
    'virtual-output': ['virtual-input', 'physical-output', 'wasapi-render', 'native-destination'],
    'wasapi-capture': ['virtual-input', 'physical-output', 'wasapi-render', 'native-destination'],
    'native-source': ['virtual-input', 'physical-output', 'wasapi-render', 'native-destination']
};

export const softwareClockLimits = capabilities => capabilities?.softwareClock ?? legacyClock;
export const routeAllowed = (source, destination, capabilities) =>
    (capabilities?.routeCompatibility ?? legacyRoutes)[source]?.includes(destination) ?? false;
export const signalPresent = (value, capabilities) => value > (capabilities?.meter ?? legacyMeter).presenceDbfs;
export const meterFraction = (value, scale, capabilities) => {
    const meter = capabilities?.meter ?? legacyMeter;
    const floor = meter[`floor${scale}`], ceiling = meter[`ceiling${scale}`];
    return Math.max(0, Math.min(1, ((value ?? floor) - floor) / (ceiling - floor)));
};
export const suggestedBufferSizes = limits => {
    if (!limits) return [];
    if (limits.suggestedFrames) return limits.suggestedFrames;
    if (limits.granularity === -1) return [64, 128, 256, 512, 1024, 2048, 4096, 8192]
        .filter(size => size >= limits.minimumFrames && size <= limits.maximumFrames);
    if (limits.granularity > 0) {
        const sizes = [];
        for (let size = limits.minimumFrames; size <= limits.maximumFrames && sizes.length < 256; size += limits.granularity)
            sizes.push(size);
        return sizes;
    }
    return limits.preferredFrames > 0 ? [limits.preferredFrames] : [];
};

export function legacyEndpoint(id) {
    const match = /^(physical|virtual|wasapi|native):(.+):(input|output):(\d+)$/i.exec(id);
    if (!match) return { id };
    const [, family, owner, rawDirection, number] = match;
    const direction = rawDirection.toLowerCase(), channel = Number(number);
    const base = { id, direction, channel };
    switch (family.toLowerCase()) {
    case 'physical': return { ...base, kind: `physical-${direction}`, driverId: owner };
    case 'wasapi': return { ...base, bridgeId: owner, kind: direction === 'input' ? 'wasapi-capture' : 'wasapi-render' };
    case 'native': return { ...base, kind: direction === 'input' ? 'native-source' : 'native-destination' };
    default: {
        // A process port: <pid> live, or <pid>@<processStart> as saved by the engine.
        const client = /^([^:]+):(\d+)(?:@(\d+))?$/.exec(owner);
        return { ...base, kind: `virtual-${direction}`, driverId: client?.[1],
            processId: client ? Number(client[2]) : undefined, processStart: client?.[3] };
    }
    }
}

export const describeEndpoint = (value, index) => {
    const port = typeof value === 'string' ? { id: value } : value;
    return port.kind ? port : { ...(index?.get(port.id) ?? legacyEndpoint(port.id)), ...port };
};

// ASIO capacity is defined before createBuffers; opened channels only describe host usage.
export const clientChannelEndpoints = (driver, client, direction) => {
    if (Array.isArray(client[`${direction}Ports`])) return client[`${direction}Ports`];
    const existing = (driver[`${direction}Endpoints`] || []).filter(port =>
        describeEndpoint(port).processId === client.pid);
    const count = client[direction === 'input' ? 'announcedInputChannels' : 'announcedOutputChannels'];
    if (!Number.isInteger(count) || count < 0 || count > 256) return existing;
    return Array.from({ length: count }, (_, index) => {
        const channel = index + 1;
        return existing.find(port => port.channel === channel) || {
            id: `virtual:${driver.id}:${client.pid}:${direction}:${channel}`,
            name: `${driver.id} ${client.processName} ${direction === 'input' ? 'In' : 'Out'} ${channel}`,
            direction, channel, kind: `virtual-${direction}`, driverId: driver.id,
            processId: client.pid, processStart: client.processStart
        };
    });
};
export const indexAudioEndpoints = state => new Map([
    ...Object.entries(state?.routeEndpoints || {}),
    ...[...(state?.physicalDrivers || []), ...(state?.virtualDrivers || []), ...(state?.wasapiBridges || [])]
        .flatMap(owner => [...(owner.inputEndpoints || []), ...(owner.outputEndpoints || [])]
            .filter(port => port.kind).map(port => [port.id, port]))
]);

export const isPhysicalEndpoint = port => port.kind === 'physical-input' || port.kind === 'physical-output';
export const isWasapiEndpoint = port => port.kind === 'wasapi-capture' || port.kind === 'wasapi-render';
export const stereoPair = port => port.stereoPairId ?? Math.floor((port.channel - 1) / 2);

export const blockPeriod = (engine, health) => health?.blockPeriodNs ||
    (engine?.sampleRate && engine?.bufferFrames ? engine.bufferFrames * 1e9 / engine.sampleRate : null);
export const physicalBlockPercent = health => health?.worstBlockFraction != null ? health.worstBlockFraction * 100 :
    health?.blockPeriodNs ? health.worstProcessingNs * 100 / health.blockPeriodNs : null;
export const callbackBlockPercent = (callback, period, observed = false) => {
    const fraction = observed ? callback?.worstObservedBlockFraction : callback?.worstBlockFraction;
    return fraction != null ? fraction * 100 :
        callback?.worstNs != null && period ? callback.worstNs * 100 / period : null;
};

// Physical ASIO capacity may be larger than the current SCMixer patchbay.
export function publishedPorts(driver, client, direction, routes) {
    const ports = clientChannelEndpoints(driver, client, direction);
    if (direction !== 'input' || !Array.isArray(client.publishedInputs)) return ports;
    const visible = new Set(client.publishedInputs);
    // Keep an existing cable accessible for removal, even after its source strip disappears.
    const wired = new Set((routes || []).map(route => route.destinationEndpointId));
    return ports.filter(port => visible.has(port.channel) || wired.has(port.id) ||
        wired.has(`virtual:${driver.id}:${client.pid}@${client.processStart}:input:${port.channel}`));
}

export function portWarning(client) {
    const ranges = numbers => {
        const parts = [];
        for (const n of numbers || []) {
            const last = parts[parts.length - 1];
            if (last && last[1] + 1 === n) last[1] = n;
            else parts.push([n, n]);
        }
        return parts.map(([a, b]) => a === b ? a : a + '–' + b).join(', ');
    };
    return [client.missingInputs?.length && 'In ' + ranges(client.missingInputs),
        client.missingOutputs?.length && 'Out ' + ranges(client.missingOutputs)].filter(Boolean).join(' · ');
}

export const routesForOtherDrivers = (routes, driverId, endpoints) => routes.filter(route =>
    [route.sourceEndpointId, route.destinationEndpointId].some(endpointId => {
        const port = describeEndpoint(endpointId, endpoints);
        return isPhysicalEndpoint(port) && port.driverId !== driverId;
    }));
