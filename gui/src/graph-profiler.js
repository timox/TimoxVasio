// Graph profiler summary, modelled on PipeWire's pw-top / pw-profiler:
// one driver row (the clock that paces the graph) followed by one row per
// follower (each attached ASIO client), every timing expressed against the
// driver's quantum so that the busiest or mismatched client stands out.
import { belongsToApplication, blockPeriod, callbackBlockPercent, physicalBlockPercent } from './audio-capabilities';

export const PROFILER_WARNING_PERCENT = 75;
const NEGOTIATED_STATES = new Set(['buffers-ready', 'running', 'stopped']);

export const profilerLoad = percent => percent == null ? 'unknown' :
    percent >= 100 ? 'over' : percent >= PROFILER_WARNING_PERCENT ? 'high' : 'ok';

const percentOf = (ns, periodNs) => ns != null && periodNs ? ns * 100 / periodNs : null;

// Transport losses of one client: the counters are per transport, so each
// direction contributes the first endpoint that has a meter reading.
const transportErrors = (endpoints, meters) => {
    let seen = false;
    let total = 0;
    for (const direction of ['output', 'input']) {
        const meter = endpoints.filter(endpoint => endpoint.direction === direction)
            .map(endpoint => meters?.[endpoint.id]).find(Boolean);
        if (!meter) continue;
        seen = true;
        total += (meter.underruns || 0) + (meter.overruns || 0);
    }
    return seen ? total : null;
};

export function graphProfile({ engine, bufferHealth, virtualDrivers = [], measurementWindow = null,
    meters = {}, clockLabel = 'Graph clock' }) {
    const periodNs = blockPeriod(engine, bufferHealth);
    const quantum = bufferHealth?.bufferFrames ?? engine?.bufferFrames ?? null;
    const rate = bufferHealth?.sampleRate ?? engine?.sampleRate ?? null;
    const driverBusyPercent = physicalBlockPercent(bufferHealth);
    const driver = {
        id: 'driver',
        name: clockLabel,
        state: !bufferHealth ? 'idle' : bufferHealth.callbackCount > 0 ? 'running' : 'waiting',
        quantum,
        rate,
        periodNs,
        waitNs: null,
        busyNs: bufferHealth?.worstProcessingNs ?? null,
        waitPercent: null,
        busyPercent: driverBusyPercent,
        errors: bufferHealth ? bufferHealth.delayedStartCount + bufferHealth.processingOverrunCount : null,
        load: profilerLoad(driverBusyPercent)
    };

    const followers = virtualDrivers.flatMap(virtualDriver => (virtualDriver.clients || []).map(client => {
        const activity = client.activity?.available && client.activity.stable ? client.activity : null;
        const stages = measurementWindow?.clients.find(item =>
            item.processId === client.pid && item.driverId === virtualDriver.id) || null;
        const busyPercent = callbackBlockPercent(stages?.hostCallback, periodNs, true);
        const waitPercent = percentOf(stages?.ringWait?.worstNs, periodNs);
        // Before createBuffers the driver publishes its own defaults, not a request of the host.
        const negotiated = NEGOTIATED_STATES.has(activity?.state);
        const clientQuantum = negotiated ? activity.requestedBufferFrames ?? null : null;
        const clientRate = negotiated ? activity.requestedSampleRate ?? null : null;
        const owner = { processId: client.pid, driverId: virtualDriver.id, routingInstance: client.routingInstance };
        const endpoints = [...(virtualDriver.inputEndpoints || []), ...(virtualDriver.outputEndpoints || [])]
            .filter(endpoint => belongsToApplication(endpoint, client.processName, owner));
        const losses = transportErrors(endpoints, meters);
        return {
            id: `${virtualDriver.id}:${client.pid}:${client.routingInstance || ''}`,
            driverId: virtualDriver.id,
            pid: client.pid,
            name: client.processName,
            state: activity?.state || 'unknown',
            quantum: clientQuantum,
            rate: clientRate,
            quantumMismatch: clientQuantum != null && quantum != null && clientQuantum !== quantum,
            rateMismatch: clientRate != null && rate != null && clientRate !== rate,
            waitNs: stages?.ringWait?.worstNs ?? null,
            busyNs: stages?.hostCallback?.worstNs ?? null,
            waitPercent,
            busyPercent,
            // Cumulative transport losses; discarded counts rejected timing samples of the window only.
            errors: losses,
            discarded: stages ? stages.ringWaitDiscardedBlocks || 0 : null,
            cpuPercent: typeof client.processCpuPercent === 'number' ? client.processCpuPercent : null,
            // Ring wait reflects buffering and phase, not callback cost: load is the callback share only.
            load: profilerLoad(busyPercent)
        };
    }));

    // Busiest follower first, as a profiler would list the culprit on top.
    const rank = row => row.busyPercent ?? -1;
    followers.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name) || a.pid - b.pid);
    return { driver, followers };
}

export const formatProfilerNs = ns => ns == null ? '—' :
    ns < 1000000 ? `${(ns / 1000).toFixed(1)} µs` : `${(ns / 1000000).toFixed(2)} ms`;
export const formatProfilerPercent = percent => percent == null ? '—' : `${percent.toFixed(1)}%`;
