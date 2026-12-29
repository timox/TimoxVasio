import React from 'react';

export function processGroups(processes, names = []) {
    const byName = new Map();
    for (const process of processes) {
        const name = process.displayName || (process.imagePath || '').split(/[\\/]/).pop();
        const key = name.toLowerCase();
        if (!byName.has(key)) byName.set(key, { ...process, processName: name, instances: [], renderEndpoints: [] });
        const group = byName.get(key);
        group.instances.push(process);
        group.renderEndpoints = [...new Set([...group.renderEndpoints, ...process.renderEndpoints])];
    }
    for (const name of names) {
        const key = name.toLowerCase();
        if (!byName.has(key)) byName.set(key, { processName: name, instances: [], renderEndpoints: [] });
    }
    return [...byName.values()].sort((a, b) => a.processName.localeCompare(b.processName));
}

export function sessionLabel(group) {
    if (!group.instances.length) return 'Running · No audio session detected';
    const active = group.instances.some(item => item.active !== false);
    return (active ? 'Active' : 'Inactive') +
        (group.instances.some(item => item.sharedSession) ? ' · Shared session creator' : '');
}

export default function WasapiProcessList({ processes = [], bridges = [], busy = false, disabled = false, error = '', onRefresh, onAdd }) {
    const configured = new Set(bridges.filter(bridge => bridge.kind === 'processLoopback')
        .map(bridge => (bridge.processName || (bridge.processImagePath || '').split(/[\\/]/).pop()).toLowerCase()));
    const grouped = processGroups(processes);
    return <section className="wasapi-process-list" aria-labelledby="windows-apps-heading">
        <div className="section-heading"><div><h3 id="windows-apps-heading">Process copies</h3>
            <p className="setup-description">Choose an executable name to create one persistent graph source for all matching process instances. Timox copies their shared Windows audio and child processes; it does not copy microphone input they read. Original playback continues.</p>
            <div className="wasapi-process-explanation"><span><strong>Scope:</strong> matching process trees</span><span><strong>Detection:</strong> Windows shared playback</span><span><strong>Routing:</strong> one grouped source</span><span><strong>Limits:</strong> ASIO and WASAPI-exclusive output cannot be copied</span></div></div>
            <button type="button" disabled={busy || disabled} onClick={onRefresh}>{busy ? 'Scanning…' : 'Refresh audio sessions'}</button></div>
        {error ? <p role="alert">{error}</p> : !grouped.length ? <p>No sessions listed. Refresh audio sessions or use Create bridge → Process copy to see running applications.</p> :
            <ul>{grouped.map(process => {
                const added = configured.has(process.processName.toLowerCase());
                return <li key={process.processName.toLowerCase()}>
                    <div><strong>{process.processName}</strong><span>{process.instances.length} live instance{process.instances.length === 1 ? '' : 's'} · {sessionLabel(process)} · {process.renderEndpoints.join(', ')}</span>
                        <details><summary>Process identity</summary><code>{process.instances.map(item => `${item.processId} · ${item.imagePath}`).join(' | ')}</code></details></div>
                    <button type="button" disabled={disabled || added} onClick={() => onAdd(process)}>{added ? 'Process group configured' : 'Create process group'}</button>
                </li>;
            })}</ul>}
    </section>;
}
