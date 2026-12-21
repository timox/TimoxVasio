import React, { useState } from 'react';
import './AsioMode.css';
import { engineClient } from './engine-client';

export default function AsioMode({ state, refreshState, onHelp }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const requested = state?.engine?.asioSyncRequested;
    if (typeof requested !== 'boolean') return null;
    const clients = (state.virtualDrivers || []).flatMap(driver => driver.clients || []);
    async function change(enabled) {
        if (busy || clients.length) return;
        setBusy(true);
        setError('');
        try {
            await engineClient.setAsioSync(enabled);
            await refreshState();
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    }
    return <details className="asio-advanced">
        <summary>Advanced</summary>
        <div className="asio-latency">
            <label><input type="checkbox" checked={requested} disabled={busy || clients.length > 0}
                aria-describedby="latency-advice" onChange={event => change(event.target.checked)} />
                Try lower latency (experimental)</label>
            <button type="button" className="workspace-help" aria-haspopup="dialog"
                onClick={() => onHelp('asio-latency')}>When should I use this?</button>
        </div>
        <p className="hint" id="latency-advice">{requested
            ? 'Only compatible routes can use lower latency. Turn this off if you hear crackles.'
            : 'Leave this off for mixing, effects and routing between applications.'}
            {clients.length > 0 && ' To change this setting, close the applications using TimoxVasio ASIO.'}</p>
        {error && <p role="alert">{error}</p>}
    </details>;
}
