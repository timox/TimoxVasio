import React, { useMemo, useState } from 'react';
import { blockPeriod, callbackBlockPercent, describeEndpoint, physicalBlockPercent } from './audio-capabilities';

const timeLabel = time => new Date(time).toLocaleTimeString();

export function LineChart({ points, title, color = 'var(--chart-physical)', unit = '%', limit = 100, emptyMessage, gapColor, duration, ceiling = 0, precision = 1 }) {
    const values = points.filter(point => Number.isFinite(point.value));
    const maximum = Math.max(ceiling, limit ?? 1, ...values.map(point => point.value));
    const first = duration == null ? points[0]?.time : 0;
    const last = duration ?? points.at(-1)?.time;
    const x = time => 42 + (time - first) * 534 / Math.max(1, last - first);
    const y = value => 126 - Math.min(maximum, Math.max(0, value)) * 104 / maximum;
    const runs = [];
    const gaps = [];
    let run = [];
    let gapStart;
    points.forEach(point => {
        if (point.breakLine && run.length) {
            runs.push(run);
            run = [];
            gapStart = undefined;
        }
        if (Number.isFinite(point.value)) {
            const position = `${x(point.time)},${y(point.value)}`;
            if (gapStart) gaps.push(`${gapStart} ${position}`);
            gapStart = undefined;
            run.push(position);
        } else {
            if (run.length) {
                if (gapColor) gapStart = run.at(-1);
                runs.push(run);
                run = [];
            }
            if (point.breakLine) gapStart = undefined;
        }
    });
    if (run.length) runs.push(run);
    const latest = values.at(-1);
    return <div className="analysis-chart">
        <div className="analysis-chart-heading"><h3>{title}</h3><strong>{latest ? `${latest.value.toFixed(precision)}${unit}` : 'No sample yet'}</strong></div>
        {!values.length ? <p className="hint">{emptyMessage || 'Run audio and wait for a complete measurement window.'}</p> : <svg viewBox="0 0 600 160" role="img" aria-label={`${title} over time`}>
            <line x1="42" x2="576" y1="126" y2="126" className="analysis-grid" />
            {limit !== null && <line x1="42" x2="576" y1={y(limit)} y2={y(limit)} className="analysis-limit" />}
            <text x="2" y="27">{maximum.toFixed(0)}{limit === null ? '' : unit}</text><text x="8" y="130">0</text>
            {gaps.map((line, index) => <polyline key={index} points={line} fill="none" stroke={gapColor} strokeWidth="var(--chart-gap-width)" />)}
            {runs.map((line, index) => {
                if (line.length === 1) {
                    const [cx, cy] = line[0].split(',');
                    return <circle key={index} cx={cx} cy={cy} r="4" fill={color} />;
                }
                return <polyline key={index} points={line.join(' ')} fill="none" stroke={color} strokeWidth="var(--chart-series-width)" strokeLinejoin="round" />;
            })}
            <text x="42" y="152">{duration == null ? timeLabel(first) : '0 s'}</text>
            <text x="576" y="152" textAnchor="end">{duration != null ? `${(duration / 1000).toFixed(1)} s` : last > first ? timeLabel(last) : ''}</text>
        </svg>}
    </div>;
}

function transportDeltas(history, key) {
    let previous;
    return history.filter(item => item.key === key).map(item => {
        const result = { ...item,
            underrunsDelta: previous ? Math.max(0, item.underruns - previous.underruns) : 0,
            overrunsDelta: previous ? Math.max(0, item.overruns - previous.overruns) : 0 };
        previous = item;
        return result;
    });
}

export default function AnalysisTimeline({ performanceHistory, transportHistory, virtualClients, routes, configuredRoutes, engine, endpointIndex, onClear, view = 'all', onHelp }) {
    const [selectedPid, setSelectedPid] = useState('');
    const [selectedTransport, setSelectedTransport] = useState('');
    const [span, setSpan] = useState(600000);
    const now = Math.max(Date.now(), performanceHistory.at(-1)?.time || 0, transportHistory.at(-1)?.time || 0);
    const performance = performanceHistory.filter(item => span === 0 || item.time >= now - span);
    const pids = [...new Map(performanceHistory.flatMap(item => item.clients.map(client =>
        [client.pid, client.processName]))).entries()];
    const pid = pids.some(item => String(item[0]) === selectedPid) ? Number(selectedPid) : pids[0]?.[0];
    const transportKeys = [...new Set(transportHistory.map(item => item.key))];
    const key = transportKeys.includes(selectedTransport) ? selectedTransport : transportKeys[0];
    const deltas = useMemo(() => transportDeltas(transportHistory, key), [transportHistory, key]);
    const visibleDeltas = deltas.filter(item => span === 0 || item.time >= now - span);
    const physicalPoints = performance.map(item => ({ time: item.time, value: item.bufferHealth?.callbackCount === 0 ? null : physicalBlockPercent(item.bufferHealth) }));
    const cpuPoints = performance.map(item => ({ time: item.time,
        value: item.clients.find(client => client.pid === pid)?.cpuPercent ?? null }));
    const callbackFor = client => client?.hostCallback ?? { worstNs: client?.callbackWorstNs };
    const callbackPoints = performance.map(item => ({ time: item.time,
        value: callbackBlockPercent(callbackFor(item.clients.find(client => client.pid === pid)), blockPeriod(item)) }));
    const downloadCsv = () => {
        const rows = ['time,type,pid,direction,sample_rate,buffer_frames,physical_callback_percent,delayed_starts,processing_overruns,process_cpu_percent,host_callback_percent,transport_underruns,transport_overruns'];
        performanceHistory.forEach(item => {
            const blockNs = blockPeriod(item);
            const physical = item.bufferHealth;
            const clients = item.clients.length ? item.clients : [{ pid: '', cpuPercent: null, callbackWorstNs: null }];
            clients.forEach(client => rows.push([
                new Date(item.time).toISOString(), 'performance', client.pid, '', item.sampleRate || '', item.bufferFrames || '',
                physicalBlockPercent(physical)?.toFixed(2) ?? '',
                physical?.delayedStartCount ?? '', physical?.processingOverrunCount ?? '', client.cpuPercent ?? '',
                callbackBlockPercent(callbackFor(client), blockNs)?.toFixed(2) ?? '', '', ''
            ].join(',')));
        });
        transportHistory.forEach(item => rows.push([
            new Date(item.time).toISOString(), 'transport', item.pid, item.direction, '', '', '', '', '', '', '',
            item.underruns, item.overruns
        ].join(',')));
        const url = URL.createObjectURL(new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `timoxvasio-analysis-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const portsFor = values => [...new Set(values.flatMap(route => [route.sourceEndpointId, route.destinationEndpointId]))]
        .map(id => describeEndpoint(id, endpointIndex));
    const routed = portsFor(routes);
    const configured = portsFor(configuredRoutes);
    return <>
        <section className="section analysis-dashboard" hidden={!['all', 'timeline'].includes(view)}
            id={view !== 'all' ? 'analysis-panel-timeline' : undefined} role={view !== 'all' ? 'tabpanel' : undefined}
            aria-labelledby={view !== 'all' ? 'analysis-tab-timeline' : undefined}>
            <div className="section-subject-heading"><h2>Performance history</h2>
                {onHelp && <button type="button" onClick={() => onHelp('analysis-timeline')}>Reading the timeline</button>}</div>
            <p className="hint">Five-second observations · Current Control session</p>
            <div className="analysis-toolbar">
                <label>Period <select value={span} onChange={event => setSpan(Number(event.target.value))}>
                    <option value={600000}>Last 10 minutes</option><option value={1800000}>Last 30 minutes</option>
                    <option value={0}>Whole session</option></select></label>
                <button type="button" onClick={downloadCsv} disabled={!performanceHistory.length && !transportHistory.length}>Export CSV</button>
                <button type="button" onClick={onClear} disabled={!performanceHistory.length && !transportHistory.length}>Clear session</button>
            </div>
            <div className="analysis-chart-grid">
                <LineChart points={physicalPoints} title={engine?.clockSource?.kind === 'software' ? 'Software callback / block' : 'Physical callback / block'} />
                <div className="analysis-chart-stack">
                    <label>Routed application <select value={pid || ''} onChange={event => setSelectedPid(event.target.value)}>
                        {pids.map(([clientPid, name]) => <option key={clientPid} value={clientPid}>{name} · PID {clientPid}</option>)}
                    </select></label>
                    <LineChart points={cpuPoints} title="Application CPU (all logical processors)" emptyMessage="Route an application and wait for its CPU measurement." color="var(--chart-cpu)" />
                    <LineChart points={callbackPoints} title="Slowest host callback / block" emptyMessage="Route an application and enable Measure stages in Performance." color="var(--chart-callback)" />
                </div>
            </div>
        </section>
        <section className="section analysis-transport" hidden={!['all', 'transport'].includes(view)}
            id={view !== 'all' ? 'analysis-panel-transport' : undefined} role={view !== 'all' ? 'tabpanel' : undefined}
            aria-labelledby={view !== 'all' ? 'analysis-tab-transport' : undefined}>
            <div className="section-subject-heading"><h2>Transport incidents over time</h2>
                {onHelp && <button type="button" onClick={() => onHelp('analysis-transport')}>Understanding incidents</button>}</div>
            <p className="hint">Per application and direction · First sample is the baseline</p>
            <label>Transport <select value={key || ''} onChange={event => setSelectedTransport(event.target.value)}>
                {transportKeys.map(item => { const [transportPid, direction] = item.split(':');
                    const name = virtualClients.find(client => client.pid === Number(transportPid))?.processName || `PID ${transportPid}`;
                    return <option key={item} value={item}>{name} · {direction} · PID {transportPid}</option>;
                })}</select></label>
            {!key ? <p className="hint">Waiting for routed application transport samples.</p> : <div className="incident-timeline" role="img" aria-label="Underruns and overruns by five-second interval">
                {visibleDeltas.slice(-120).map((item, index) => <div key={`${item.time}-${index}`} className="incident-bin"
                    title={`${timeLabel(item.time)} · ${item.underrunsDelta} underruns · ${item.overrunsDelta} overruns`}>
                    <span className="incident-underrun" style={{ height: `${Math.min(100, item.underrunsDelta * 20)}%` }} />
                    <span className="incident-overrun" style={{ height: `${Math.min(100, item.overrunsDelta * 20)}%` }} />
                </div>)}
            </div>}
            <div className="incident-legend"><span>■ Underruns</span><span>■ Overruns</span>
                <strong>{visibleDeltas.reduce((sum, item) => sum + item.underrunsDelta, 0)} / {visibleDeltas.reduce((sum, item) => sum + item.overrunsDelta, 0)} incidents in period</strong></div>
        </section>
        <section className="section analysis-channels" hidden={!['all', 'channels'].includes(view)}
            id={view !== 'all' ? 'analysis-panel-channels' : undefined} role={view !== 'all' ? 'tabpanel' : undefined}
            aria-labelledby={view !== 'all' ? 'analysis-tab-channels' : undefined}>
            <div className="section-subject-heading"><h2>Channels: configured and in use</h2>
                {onHelp && <button type="button" onClick={() => onHelp('analysis-channels')}>Understanding channel states</button>}</div>
            {!virtualClients.length ? <p className="hint">No ASIO application connected.</p> : virtualClients.map(client => {
                const belongs = direction => port =>
                    port.driverId === 'TimoxVasio' && port.processId === client.pid && port.direction === direction;
                const directions = [
                    { name: 'Inputs', type: 'input', channels: client.inputChannels || [] },
                    { name: 'Outputs', type: 'output', channels: client.outputChannels || [] }
                ];
                return <div className="analysis-channel-card" key={client.pid}><h3>{client.processName} · PID {client.pid}</h3>
                    {directions.map(direction => {
                        const activeChannels = new Set(routed.filter(belongs(direction.type)).map(port => port.channel));
                        const active = direction.channels.filter(channel => activeChannels.has(channel));
                        return <p key={direction.type}><strong>{direction.name}</strong> · {configured.filter(belongs(direction.type)).length} configured · {direction.channels.length} open · {active.length} routed now
                            <small>Channels: {active.length ? active.join(', ') : 'none'}</small></p>;
                    })}</div>;
            })}
            <p className="hint">Engine: {engine?.state || 'unknown'} · Channel activity does not measure signal level.</p>
        </section>
    </>;
}
