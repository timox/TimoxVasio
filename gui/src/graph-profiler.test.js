import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import GraphProfiler from './GraphProfiler';
import { graphProfile, profilerLoad } from './graph-profiler';

const engine = { sampleRate: 48000, bufferFrames: 256 };
const bufferHealth = { state: 'healthy', sampleRate: 48000, bufferFrames: 256, windowDurationMs: 5000,
    callbackCount: 900, delayedStartCount: 1, processingOverrunCount: 2, blockPeriodNs: 5000000,
    worstProcessingNs: 1000000, worstMarginNs: 4000000, worstBlockFraction: 0.2 };
const activity = (frames, rate) => ({ available: true, stable: true, state: 'running', callbackCount: 10,
    successfulExchangeCount: 10, exchangedFrames: 2560, lastCallbackAgeMs: 1,
    requestedSampleRate: rate, requestedBufferFrames: frames });
const virtualDrivers = [{
    id: 'TimoxVasio', channelsPerDirection: 256, sampleRate: 48000, bufferFrames: 256,
    clients: [
        { pid: 10, processName: 'Light.exe', inputChannels: [], outputChannels: [1], processCpuPercent: 3.5,
            activity: activity(256, 48000) },
        { pid: 20, processName: 'Heavy.exe', inputChannels: [], outputChannels: [1], activity: activity(512, 44100) }
    ],
    inputEndpoints: [],
    outputEndpoints: [
        { id: 'out-light', name: 'Light Out 1', direction: 'output', channel: 1, driverId: 'TimoxVasio', processId: 10 },
        { id: 'out-heavy', name: 'Heavy Out 1', direction: 'output', channel: 1, driverId: 'TimoxVasio', processId: 20 }
    ]
}];
const duration = worstNs => ({ samples: 10, meanNs: worstNs / 2, worstNs });
const measurementWindow = { durationMs: 5000, physical: { clientRead: null, routing: null, outputCopy: null }, clients: [
    { processId: 10, driverId: 'TimoxVasio', hostCallback: duration(500000), ringWrite: null, ringWait: duration(250000), ringWaitDiscardedBlocks: 0 },
    { processId: 20, driverId: 'TimoxVasio', hostCallback: { ...duration(5500000), worstObservedBlockFraction: 1.1 },
        ringWrite: null, ringWait: duration(4000000), ringWaitDiscardedBlocks: 3 }
] };
const meters = { 'out-heavy': { underruns: 2, overruns: 1 } };

test('classifies load against the block budget', () => {
    expect(profilerLoad(null)).toBe('unknown');
    expect(profilerLoad(40)).toBe('ok');
    expect(profilerLoad(75)).toBe('high');
    expect(profilerLoad(100)).toBe('over');
});

test('builds a driver row and ranks followers by their share of the quantum', () => {
    const { driver, followers } = graphProfile({ engine, bufferHealth, virtualDrivers, measurementWindow, meters, clockLabel: 'SSL 12' });
    expect(driver).toMatchObject({ name: 'SSL 12', state: 'running', quantum: 256, rate: 48000,
        busyNs: 1000000, busyPercent: 20, errors: 3, load: 'ok' });
    expect(followers.map(row => row.name)).toEqual(['Heavy.exe', 'Light.exe']);
    const [heavy, light] = followers;
    expect(heavy).toMatchObject({ quantum: 512, rate: 44100, quantumMismatch: true, rateMismatch: true,
        waitPercent: 80, errors: 3, discarded: 3, load: 'over' });
    expect(heavy.busyPercent).toBeCloseTo(110);
    expect(light).toMatchObject({ quantumMismatch: false, rateMismatch: false, busyPercent: 10,
        waitPercent: 5, errors: null, discarded: 0, cpuPercent: 3.5, load: 'ok' });
});

test('ring wait never counts as load nor ranks a client first', () => {
    const window = { ...measurementWindow, clients: [
        { processId: 10, driverId: 'TimoxVasio', hostCallback: duration(500000), ringWrite: null, ringWait: duration(4900000), ringWaitDiscardedBlocks: 0 },
        { processId: 20, driverId: 'TimoxVasio', hostCallback: duration(2000000), ringWrite: null, ringWait: duration(100000), ringWaitDiscardedBlocks: 0 }
    ] };
    const { followers } = graphProfile({ engine, bufferHealth, virtualDrivers, measurementWindow: window });
    expect(followers.map(row => row.name)).toEqual(['Heavy.exe', 'Light.exe']);
    expect(followers[1]).toMatchObject({ waitPercent: 98, busyPercent: 10, load: 'ok' });
});

test('discarded measurements stay apart from cumulative transport losses', () => {
    const window = { ...measurementWindow, clients: [
        { processId: 10, driverId: 'TimoxVasio', hostCallback: duration(500000), ringWrite: null, ringWait: null, ringWaitDiscardedBlocks: 4 }] };
    const light = graphProfile({ engine, bufferHealth, virtualDrivers, measurementWindow: window, meters: {} })
        .followers.find(row => row.pid === 10);
    expect(light).toMatchObject({ errors: null, discarded: 4 });
    expect(graphProfile({ engine, bufferHealth, virtualDrivers, measurementWindow: null, meters })
        .followers.find(row => row.pid === 20)).toMatchObject({ errors: 3, discarded: null });
});

test('format of a client that has not created buffers is not a mismatch', () => {
    const drivers = [{ ...virtualDrivers[0], clients: [
        { pid: 30, processName: 'Enum.exe', inputChannels: [], outputChannels: [],
            activity: { ...activity(1024, 44100), state: 'initialized' } }] }];
    const [row] = graphProfile({ engine, bufferHealth, virtualDrivers: drivers }).followers;
    expect(row).toMatchObject({ quantum: null, rate: null, quantumMismatch: false, rateMismatch: false });
});

test('leaves timings empty when stage measurements are off', () => {
    const { followers } = graphProfile({ engine, bufferHealth: null, virtualDrivers, measurementWindow: null });
    expect(followers.every(row => row.busyPercent === null && row.waitPercent === null && row.load === 'unknown')).toBe(true);
});

test('renders the profiler table with mismatch warning', () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<GraphProfiler engine={engine} bufferHealth={bufferHealth} virtualDrivers={virtualDrivers}
        measurementWindow={measurementWindow} measurementsEnabled meters={meters} clockLabel="SSL 12" />));
    const table = host.querySelector('table[aria-label="Graph profiler"]');
    const rows = [...table.querySelectorAll('tr')];
    expect(rows).toHaveLength(4);
    expect(rows[1].textContent).toContain('Driver');
    expect(rows[2].textContent).toContain('Heavy.exe');
    expect(rows[2].textContent).toContain('over budget');
    expect(rows[2].textContent).toContain('512 (differs from graph)');
    expect(host.querySelector('[role="status"]').textContent).toMatch(/Heavy\.exe requests a buffer size or sample rate/);
    act(() => root.unmount());
    host.remove();
});
