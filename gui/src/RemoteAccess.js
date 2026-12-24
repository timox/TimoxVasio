import React, { useEffect, useMemo, useState } from 'react';
import { engineClient } from './engine-client';
import { editAccess } from './edit-access';
import { qrCode } from './qr-code';
import './RemoteAccess.css';

// Remote devices seen from this PC. The application announces each change: nothing is read again on a timer.
export function useRemoteAccess() {
    const supported = engineClient.supports('getRemoteAccess');
    const [remote, setRemote] = useState(null);
    const [failure, setFailure] = useState('');
    useEffect(() => {
        if (!supported) return undefined;
        let live = true;
        const receive = state => {
            if (!live || !state) return;
            setRemote(state);
            editAccess.set(state);
        };
        const unsubscribe = engineClient.subscribeEvents(message => { if (message.event === 'remote.access') receive(message.payload); });
        engineClient.getRemoteAccess().then(receive, error => { if (live) setFailure(error.message); });
        return () => { live = false; unsubscribe(); editAccess.set({ canEdit: true }); };
    }, [supported]);
    const run = action => async (...args) => {
        setFailure('');
        try { await action(...args); } catch (error) { setFailure(error.message); }
    };
    return { supported, remote, failure,
        enable: run(engineClient.setRemoteAccess), renewCode: run(engineClient.renewRemoteCode), grant: run(engineClient.grantRemoteEdit),
        refuse: run(engineClient.refuseRemoteEdit), takeBack: run(engineClient.takeRemoteEditBack), disconnect: run(engineClient.disconnectRemote) };
}

// Shown on every view: a request or a borrowed permission must not wait for someone to open Setup.
export function RemoteBanner({ access }) {
    const { remote, grant, refuse, takeBack } = access;
    if (!remote?.enabled) return null;
    const asking = remote.clients.filter(client => client.access === 'asking');
    if (remote.canEdit && !asking.length) return null;
    return <div className="edit-banner" role="status" aria-label="Remote editing">
        {!remote.canEdit && <p><strong>{remote.holderName} is editing.</strong> This PC is read-only.
            <button type="button" className="primary" onClick={() => takeBack()}>Take back control</button></p>}
        {asking.map(({ id, name }) => <p key={id}><strong>{name} asks to edit.</strong> {remote.canEdit ? 'This PC becomes read-only until you take control back.' : `${remote.holderName} would become read-only.`}
            <button type="button" onClick={() => refuse(id)}>Refuse</button>
            <button type="button" className="primary" onClick={() => grant(id)}>Allow {name}</button></p>)}
    </div>;
}

function QrCode({ text }) {
    const cells = useMemo(() => qrCode(text), [text]);
    const size = cells.length + 8;
    const path = cells.flatMap((row, y) => row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('');
    return <svg className="remote-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code that opens the remote access page" shapeRendering="crispEdges"><path d={path} /></svg>;
}

const accessLabels = { edit: 'Can edit', asking: 'Asking to edit', read: 'Read only' };

export default function RemoteAccessPanel({ access, active }) {
    const { remote, failure, enable, renewCode, grant, takeBack, disconnect } = access;
    const [addresses, setAddresses] = useState([]);
    const [chosen, setChosen] = useState('');
    const [copied, setCopied] = useState('');
    useEffect(() => {
        if (!active) return;
        Promise.resolve(engineClient.getNetworkAddresses()).then(list => setAddresses(list || []), () => setAddresses([]));
    }, [active]);
    if (!remote) return failure ? <p className="error-panel" role="alert">{failure}</p> : null;
    const address = addresses.some(item => item.address === chosen) ? chosen : addresses[0]?.address;
    const url = address && `http://${address}:${remote.port}`;
    const copy = () => navigator.clipboard.writeText(url).then(() => setCopied(url), error => setCopied(`Copy failed: ${error.message}`));
    const here = { id: 'host', name: 'This PC', device: 'TimoxVasio', since: null, access: remote.canEdit ? 'edit' : 'read' };
    return <div className="remote-access">
        <div className="remote-connect">
            <h3>Connect a device</h3>
            <label className="remote-switch"><input type="checkbox" checked={remote.enabled} onChange={event => enable(event.target.checked)} /> Remote access</label>
            {remote.error && <p className="error-panel" role="alert">{remote.error}</p>}
            {failure && <p className="error-panel" role="alert">{failure}</p>}
            {!remote.enabled && <p className="hint">Phones, tablets and computers on your network can then see this configuration in a web page. Nothing to install.</p>}
            {remote.enabled && !url && <p className="hint">No network connection found on this PC.</p>}
            {remote.enabled && url && <>
                <QrCode text={`${url}/#${remote.code}`} />
                <p className="hint">Scan with a phone or tablet on the same network, or open this address:</p>
                {addresses.length > 1 && <label className="field">Network<select value={address} onChange={event => setChosen(event.target.value)}>
                    {addresses.map(item => <option key={item.name + item.address} value={item.address}>{item.name} · {item.address}</option>)}</select></label>}
                <p className="remote-url">{url}</p>
                <button type="button" onClick={copy}>{copied === url ? 'Address copied' : 'Copy address'}</button>
                {copied && copied !== url && <p role="status">{copied}</p>}
                <div className="remote-code-row"><p><span className="hint">Connection code</span><strong className="remote-code">{remote.code.slice(0, 3)} {remote.code.slice(3)}</strong></p>
                    <button type="button" onClick={() => renewCode()}>New code</button></div>
                <p className="hint">If the page does not open, allow TimoxVasio on private networks in Windows Firewall.</p>
            </>}
        </div>
        <div className="remote-devices">
            <div className="setup-heading"><h3>Connected devices</h3><span className="hint">Only one device can edit at a time.</span></div>
            <table className="log-table"><thead><tr><th>Name</th><th>Device</th><th>Connected</th><th>Access</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{[here, ...remote.clients].map(client => <tr key={client.id}>
                    <th scope="row">{client.name}</th><td>{client.device}</td>
                    <td>{client.since ? new Date(client.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                    <td><span className={`remote-state ${client.access}`}>{accessLabels[client.access]}</span></td>
                    <td className="remote-actions">{client.id === 'host'
                        ? !remote.canEdit && <button type="button" className="primary" onClick={() => takeBack()}>Take back control</button>
                        : <>{client.access !== 'edit' && <button type="button" onClick={() => grant(client.id)}>Give control</button>}
                            <button type="button" onClick={() => disconnect(client.id)}>Disconnect</button></>}</td>
                </tr>)}</tbody></table>
            <p className="hint">Everyone else sees the configuration live, without changing it. If the editing device disconnects, control returns to this PC. Connections and changes are recorded in Logs.</p>
        </div>
    </div>;
}
