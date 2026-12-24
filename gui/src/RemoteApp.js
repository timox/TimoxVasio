import React, { useEffect, useState, useSyncExternalStore } from 'react';
import App from './App';
import RemotePhone from './RemotePhone';
import { createRemoteBridge } from './remote-bridge';
import './RemoteAccess.css';

const bridge = createRemoteBridge();
const nameKey = 'timoxvasio.remote-name';
const savedName = () => { try { return window.localStorage.getItem(nameKey) || ''; } catch { return ''; } };
const narrow = window.matchMedia('(max-width: 800px)');
const useNarrow = () => useSyncExternalStore(listener => {
    narrow.addEventListener('change', listener);
    return () => narrow.removeEventListener('change', listener);
}, () => narrow.matches);

function Join({ state }) {
    const [name, setName] = useState(savedName);
    const [code, setCode] = useState(() => window.location.hash.replace(/\D/g, '').slice(0, 6));
    const join = event => {
        event.preventDefault();
        try { window.localStorage.setItem(nameKey, name.trim()); } catch { /* A private window forgets it. */ }
        window.history.replaceState(null, '', window.location.pathname);
        bridge.join(name.trim(), code);
    };
    return <main className="remote-join"><form onSubmit={join}>
        <div><h1>Join TimoxVasio</h1><p>See the audio and MIDI configuration live from this device.</p></div>
        <label>Your name<input value={name} onChange={event => setName(event.target.value)} autoComplete="nickname" maxLength={30} required /></label>
        <label>Connection code<input value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" autoComplete="off" required /></label>
        <button type="submit" className="primary" disabled={state.phase === 'connecting' || !name.trim() || code.replace(/\D/g, '').length !== 6}>
            {state.phase === 'connecting' ? 'Connecting…' : 'Connect'}</button>
        {state.message && <p role="alert">{state.message}</p>}
        <p className="hint">Your name appears in the device list on the TimoxVasio PC. The QR code fills in the code for you.</p>
    </form></main>;
}

function AccessBar({ state }) {
    if (state.phase !== 'connected') return <div className="remote-bar" role="status">
        <p><strong>Disconnected</strong><span>{state.message}</span></p>
        <button type="button" disabled={state.phase === 'connecting'} onClick={bridge.resume}>{state.phase === 'connecting' ? 'Connecting…' : 'Reconnect'}</button></div>;
    const holder = state.holderName || 'The TimoxVasio PC';
    return <div className={`remote-bar ${state.access}`} role="status">
        {state.access === 'edit' ? <><p><strong>You can edit</strong><span>The TimoxVasio PC can take control back at any time.</span></p>
            <button type="button" onClick={bridge.release}>Give back</button></>
            : state.access === 'asking' ? <><p><strong>Waiting for approval</strong><span>Someone at the TimoxVasio PC must allow it.</span></p>
                <button type="button" onClick={bridge.cancel}>Cancel</button></>
                : <><p><strong>Read only</strong><span>{state.message || `${holder} is editing.`}</span></p>
                    <button type="button" onClick={bridge.ask}>Ask to edit</button></>}
    </div>;
}

export default function RemoteApp() {
    const state = useSyncExternalStore(bridge.subscribe, bridge.getState);
    const phone = useNarrow();
    const joined = state.phase !== 'idle' && !!state.name;
    useEffect(() => {
        // A phone drops the connection when its screen locks: come back when it is looked at again.
        const back = () => { if (document.visibilityState === 'visible') bridge.resume(); };
        back();
        document.addEventListener('visibilitychange', back);
        window.addEventListener('online', back);
        return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); };
    }, []);
    if (!joined) return <Join state={state} />;
    const bar = <AccessBar state={state} />;
    return phone ? <RemotePhone bar={bar} bridge={bridge} connected={state.phase === 'connected'} canEdit={state.phase === 'connected' && state.access === 'edit'} />
        : <div className="remote-desktop">{bar}<App /></div>;
}
