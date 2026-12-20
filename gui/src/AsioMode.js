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
    return <section aria-label="Mode ASIO">
        <label>Mode ASIO demandé <select value={requested ? 'sync' : 'async'}
            disabled={busy || clients.length > 0}
            onChange={event => change(event.target.value === 'sync')}>
            <option value="async">Asynchrone</option>
            <option value="sync">Synchrone (expérimental)</option>
        </select></label>
        {clients.length > 0 && <>
            <p>{clients.map(c => {
                const active = c.activity?.syncTurns?.active;
                const mode = c.activity?.state !== 'running' || typeof active !== 'boolean'
                    ? 'mode indisponible' : active ? 'synchrone' : 'asynchrone';
                return c.processName + ' · ' + mode;
            }).join(' / ')}</p>
            <p className="hint">Pour changer de mode, ferme les applications ASIO.</p>
        </>}
        {error && <p role="alert">{error}</p>}
    </section>;
}
