import { engineClient } from './engine-client';
import React, { useMemo, useState } from 'react';

export default function AudioRecordingPanel({ apiState, engine, onRefresh }) {
    const [leftEndpointId, setLeftEndpointId] = useState('');
    const [rightEndpointId, setRightEndpointId] = useState('');
    const [filePath, setFilePath] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const recording = apiState?.recording || { active: false };
    const endpoints = useMemo(() => {
        const physical = (apiState?.physicalDrivers || []).find(driver => driver.id === apiState?.engine?.physicalDriverId);
        const inventory = [
            ...(physical?.inputEndpoints || []), ...(physical?.outputEndpoints || []),
            ...(apiState?.virtualDrivers || []).flatMap(driver => [...driver.inputEndpoints, ...driver.outputEndpoints])
        ];
        const names = new Map(inventory.map(endpoint => [endpoint.id, endpoint.name]));
        if (apiState?.testSignal?.active) names.set(apiState.testSignal.sourceId, 'Test signal · 1 kHz / −30 dBFS');
        return [...new Set((apiState?.routes || []).flatMap(route => [route.sourceEndpointId, route.destinationEndpointId]))]
            .filter(Boolean).map(id => ({ id, name: names.get(id) || id }));
    }, [apiState]);

    const chooseFile = async () => {
        setError('');
        try {
            const selected = await engineClient.chooseRecordingPath();
            if (selected) setFilePath(selected);
        } catch (requestError) { setError(requestError.message || 'Unable to choose a WAV file path'); }
    };

    const runCommand = async command => {
        setBusy(true);
        setError('');
        try {
            const request = { id: `audio-recording-${Date.now()}`, command };
            if (command === 'audio.recording.start') request.payload = { leftEndpointId, rightEndpointId, filePath };
            await engineClient.executeCommand(request);
            await onRefresh();
        } catch (requestError) { setError(requestError.message || 'Recording command failed'); }
        finally { setBusy(false); }
    };

    return <section className="section" aria-labelledby="audio-recording-title">
        <h2 id="audio-recording-title">Record to WAV</h2>
        <p className="hint">Records two active routed endpoints as stereo, 32-bit float at the current engine sample rate. Existing files are never overwritten.</p>
        {recording.active ? <>
            <p role="status"><strong>Recording</strong> · L: {endpoints.find(item => item.id === recording.leftEndpointId)?.name || recording.leftEndpointId} · R: {endpoints.find(item => item.id === recording.rightEndpointId)?.name || recording.rightEndpointId}</p>
            <p className="hint">{recording.filePath} · {recording.sampleRate?.toLocaleString()} Hz · {recording.format || 'WAV stereo float32'}</p>
            {recording.overrunCount > 0 && <p role="alert">Audio blocks dropped: {recording.overrunCount}</p>}
            <button type="button" onClick={() => runCommand('audio.recording.stop')} disabled={busy}>{busy ? 'Stopping…' : 'Stop recording'}</button>
        </> : <>
            <div className="recording-controls">
                <label className="field">Left channel
                    <select value={leftEndpointId} onChange={event => setLeftEndpointId(event.target.value)} disabled={busy || engine?.state !== 'running'}>
                        <option value="">Select the left channel</option>
                        {endpoints.map(endpoint => <option key={endpoint.id} value={endpoint.id}>{endpoint.name}</option>)}
                    </select>
                </label>
                <label className="field">Right channel
                    <select value={rightEndpointId} onChange={event => setRightEndpointId(event.target.value)} disabled={busy || engine?.state !== 'running'}>
                        <option value="">Select the right channel</option>
                        {endpoints.map(endpoint => <option key={endpoint.id} value={endpoint.id} disabled={endpoint.id === leftEndpointId}>{endpoint.name}</option>)}
                    </select>
                </label>
                <div className="field"><span>WAV file</span>
                    <div className="recording-file-picker"><button type="button" onClick={chooseFile} disabled={busy}>Choose file…</button>
                        <span title={filePath}>{filePath || 'No file selected'}</span></div>
                </div>
            </div>
            <button type="button" onClick={() => runCommand('audio.recording.start')}
                disabled={busy || engine?.state !== 'running' || !leftEndpointId || !rightEndpointId || leftEndpointId === rightEndpointId || !filePath}>
                {busy ? 'Starting…' : 'Start recording'}
            </button>
        </>}
        {endpoints.length === 0 && !recording.active && <p className="hint">Create and apply a route first; only endpoints in active routes can be recorded.</p>}
        {error && <p role="alert" className="audio-recording-error">{error}</p>}
    </section>;
}
