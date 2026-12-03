export function clientCounterRates(history, driverId, { pid, processName }, counter) {
    const start = history.at(-1)?.time - 60_000;
    const points = [];
    let previous;
    let lastCount;

    for (const sample of history.slice(-120)) {
        const client = sample.clientCounters?.find(entry => entry.driverId === driverId &&
            entry.pid === pid && entry.processName === processName);
        const count = client?.[counter];
        const elapsed = sample.time - previous?.time;
        const valid = Number.isFinite(count);
        if (valid && elapsed >= 0 && elapsed < 1000 && count >= previous.count) continue;

        const value = valid && elapsed >= 1000 && elapsed <= 15000 && count >= previous.count
            ? (count - previous.count) * 1000 / elapsed : null;
        if (sample.time >= start) points.push({ time: sample.time, value,
            breakLine: valid && count < lastCount });
        previous = valid ? { time: sample.time, count } : undefined;
        if (valid) lastCount = count;
    }
    return points;
}
