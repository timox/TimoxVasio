import React, { useState } from 'react';
import { engineClient } from './engine-client';

export default function AsioMode({ state, refreshState }) {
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
    return <details>
        <summary>Advanced ASIO settings{requested && ' · Low latency requested'}</summary>
        <p>Standard is recommended for everyday use. Low latency asks applications to return audio
            within the same buffer period. Heavy projects may crackle.</p>
        <label>Processing preference <select value={requested ? 'sync' : 'async'}
            disabled={busy || clients.length > 0}
            onChange={event => change(event.target.value === 'sync')}>
            <option value="async">Standard (recommended)</option>
            <option value="sync">Low latency (experimental)</option>
        </select></label>
        {clients.length > 0 && <>
            <p className="hint">Only close the ASIO applications below if you want to change this setting.</p>
            <strong>Current processing by application</strong>
            <ul>{clients.map((c, i) => {
                const active = c.activity?.syncTurns?.active;
                const mode = c.activity?.state !== 'running' || typeof active !== 'boolean'
                    ? 'Unavailable' : active ? 'Low latency' : 'Standard';
                return <li key={i}>{c.processName} · {mode}</li>;
            })}</ul>
        </>}
        {error && <p role="alert">{error}</p>}
    </details>;
}
