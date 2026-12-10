import React from 'react';
import { formatProfilerNs, formatProfilerPercent, graphProfile } from './graph-profiler';

const loadLabel = { over: 'over budget', high: 'near budget', ok: '', unknown: '' };

function ProfilerRow({ row, driver }) {
    const quantumTitle = row.quantumMismatch ? `Requests ${row.quantum} frames; the graph runs at ${driver.quantum}` : undefined;
    const rateTitle = row.rateMismatch ? `Requests ${row.rate} Hz; the graph runs at ${driver.rate} Hz` : undefined;
    return <tr className={`graph-profiler-row ${row === driver ? 'driver' : 'follower'} load-${row.load}`}>
        <th scope="row">
            <span className="graph-profiler-role">{row === driver ? 'Driver' : 'Follower'}</span>
            <span className="graph-profiler-name">{row.name}</span>
            {row.pid != null && <small>PID {row.pid}</small>}
        </th>
        <td>{row.state}</td>
        <td className={row.quantumMismatch ? 'graph-profiler-mismatch' : undefined} title={quantumTitle}>
            {row.quantum ?? '—'}{row.quantumMismatch && <span className="sr-only"> (differs from graph)</span>}</td>
        <td className={row.rateMismatch ? 'graph-profiler-mismatch' : undefined} title={rateTitle}>
            {row.rate ?? '—'}{row.rateMismatch && <span className="sr-only"> (differs from graph)</span>}</td>
        <td>{formatProfilerNs(row.waitNs)}</td>
        <td>{formatProfilerNs(row.busyNs)}</td>
        <td>{formatProfilerPercent(row.waitPercent)}</td>
        <td className="graph-profiler-load">{formatProfilerPercent(row.busyPercent)}
            {loadLabel[row.load] && <small>{loadLabel[row.load]}</small>}</td>
        <td>{row.errors ?? '—'}</td>
        <td>{row === driver ? '' : row.discarded ?? '—'}</td>
        <td>{row.cpuPercent != null ? formatProfilerPercent(row.cpuPercent) : row === driver ? '' : '—'}</td>
    </tr>;
}

export default function GraphProfiler(props) {
    const { driver, followers } = graphProfile(props);
    const measuring = !!props.measurementsEnabled;
    const mismatches = followers.filter(row => row.quantumMismatch || row.rateMismatch);
    return <div className="graph-profiler">
        <div className="transport-table-wrap">
            <table className="transport-table graph-profiler-table" aria-label="Graph profiler">
                <thead><tr>
                    <th scope="col">Node</th><th scope="col">State</th>
                    <th scope="col" title="Buffer size in frames">Quantum</th>
                    <th scope="col" title="Sample rate in Hz">Rate</th>
                    <th scope="col" title="Worst time a client block waited before the engine read it">Wait</th>
                    <th scope="col" title="Worst time spent in the callback">Busy</th>
                    <th scope="col" title="Wait relative to one block">W/Q</th>
                    <th scope="col" title="Busy relative to one block">B/Q</th>
                    <th scope="col" title="Timing incidents of the window for the driver; cumulative transport underruns and overruns for followers">Err</th>
                    <th scope="col" title="Timing samples rejected in the last measurement window (not audio losses)">Disc</th>
                    <th scope="col">CPU</th>
                </tr></thead>
                <tbody>
                    <ProfilerRow row={driver} driver={driver} />
                    {followers.map(row => <ProfilerRow key={row.id} row={row} driver={driver} />)}
                </tbody>
            </table>
        </div>
        {followers.length === 0 && <p>No ASIO application is attached to TimoxVasio.</p>}
        {mismatches.length > 0 && <p className="graph-profiler-warning" role="status">
            {mismatches.map(row => row.name).join(', ')} {mismatches.length === 1 ? 'requests' : 'request'} a buffer size or sample rate
            different from the graph. Align {mismatches.length === 1 ? 'it' : 'them'} to avoid resampling or rejected buffers.</p>}
        <p className="hint">{measuring
            ? 'Worst values of the last complete 5 s window. Load is B/Q: above 75% leaves little headroom, 100% misses the deadline. W/Q is buffering, not load.'
            : 'Wait and Busy need Measure stages, in the Stage measurements tab.'}</p>
    </div>;
}
