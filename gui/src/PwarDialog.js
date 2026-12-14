import { engineClient } from './engine-client';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const defaults = { localAddress: '0.0.0.0', localPort: 8321, peerAddress: '', peerPort: 8321, maxQueueMs: 100, protocol: 'pwar' };
const audio = 'audio.format = "S24BE" audio.rate = 48000 audio.channels = 2 audio.position = [ FL FR ]';
// PipeWire side of the RTP link: receive what Windows sends, send back to the Windows listen port.
export const pipewireRtpConfig = (windowsIp, form) => `context.modules = [
  { name = libpipewire-module-rtp-source
    args = { source.ip = "0.0.0.0" source.port = ${form.peerPort} sess.ignore-ssrc = true
             ${audio}
             stream.props = { node.name = "timoxvasio-rtp-in" node.description = "TimoxVasio (RTP)" } } }
  { name = libpipewire-module-rtp-sink
    args = { destination.ip = "${windowsIp}" destination.port = ${form.localPort} rtp.framecount = 48 sess.min-ptime = 1
             ${audio}
             stream.props = { node.name = "timoxvasio-rtp-out" node.description = "TimoxVasio (RTP)" } } }
]`;
const fields = Object.keys(defaults);
// Windows address on the same /24 as the Linux peer; a VPN or virtual adapter elsewhere is never guessed.
export const windowsAddressFor = (peerAddress, addresses) => {
    const prefix = peerAddress.trim().split('.').slice(0, 3).join('.') + '.';
    return addresses.find(({ address }) => address?.startsWith(prefix))?.address;
};
const validPort = value => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 65535;

export default function PwarDialog({ connected = true, locked, onClose }) {
    const dialog = useRef(null);
    const close = useRef(onClose); close.current = onClose;
    const edited = useRef(false);
    const [windowsAddresses, setWindowsAddresses] = useState([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [form, setForm] = useState(defaults);
    const [clientStatus, setClientStatus] = useState(null);
    const [log, setLog] = useState([]);

    const showStatus = client => {
        setClientStatus(client);
        if (!client || edited.current) return;
        setForm(current => Object.fromEntries(fields.map(field => [field, client[field] || current[field]])));
    };
    const refreshLog = async () => {
        try {
            const result = await engineClient.getDiagnostics(300);
            setLog((result?.entries || []).filter(entry => entry.component === 'pwar-client').slice(-40));
        } catch { /* The log stays as last read; status and errors are shown separately. */ }
    };
    const refreshClient = async () => {
        try {
            const response = await engineClient.getPwarClient();
            if (response.status < 200 || response.status >= 300)
                throw new Error(response.body?.message || `PWAR client unavailable (HTTP ${response.status})`);
            showStatus(response.body.client || response.body);
        } catch (reason) { setClientStatus(null); setError(reason.message); }
        refreshLog();
    };
    useEffect(() => {
        let disposed = false;
        setClientStatus(null);
        if (connected) refreshClient();
        // The engine pushes pwar.client.status with the supervisor snapshot on each client change.
        const unsubscribe = engineClient.supports('subscribeEvents')
            ? engineClient.subscribeEvents(event => {
                if (disposed || event.event !== 'pwar.client.status') return;
                showStatus(event.payload); refreshLog();
            }) : () => {};
        engineClient.getNetworkAddresses()?.then(value => {
            if (!disposed) setWindowsAddresses(Array.isArray(value) ? value : []);
        }).catch(() => {});
        const previous = document.activeElement;
        dialog.current.querySelector('button').focus();
        const keydown = event => {
            if (event.key === 'Escape') { event.preventDefault(); close.current(); }
            if (event.key === 'Tab') {
                const controls = [...dialog.current.querySelectorAll(
                    'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'
                )].filter(control => control.getClientRects().length > 0);
                const index = controls.indexOf(document.activeElement);
                event.preventDefault();
                const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0) :
                    (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
                controls[next]?.focus();
            }
        };
        document.addEventListener('keydown', keydown);
        return () => { disposed = true; unsubscribe(); document.removeEventListener('keydown', keydown);
            if (previous?.isConnected) previous.focus(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connected]);

    const perform = async action => {
        setBusy(true); setError(''); setMessage('');
        try { await action(); } catch (reason) { setError(reason.message); }
        finally { setBusy(false); refreshLog(); }
    };
    const disabled = busy || locked || !connected;
    const clientState = !connected ? 'Connection lost' : clientStatus?.state || 'Status unavailable';
    const clientRunning = connected && clientStatus?.available === true && ['starting', 'running', 'waiting_clock', 'stopping'].includes(clientState);
    const counters = connected && clientStatus?.status;
    const formValid = form.localAddress.trim() && form.peerAddress.trim() && validPort(form.localPort) && validPort(form.peerPort) &&
        Number.isInteger(Number(form.maxQueueMs)) && Number(form.maxQueueMs) >= 1 && Number(form.maxQueueMs) <= 2000;
    const edit = field => event => { edited.current = true; setForm(current => ({ ...current, [field]: event.target.value })); };
    const start = () => perform(async () => {
        const result = await engineClient.startPwarClient({
            localAddress: form.localAddress.trim(), localPort: Number(form.localPort),
            peerAddress: form.peerAddress.trim(), peerPort: Number(form.peerPort), maxQueueMs: Number(form.maxQueueMs),
            // PWAR requests keep the original five fields, so an older engine still accepts them.
            ...(form.protocol === 'rtp' ? { protocol: 'rtp' } : {}) });
        edited.current = false;
        if (result?.client) showStatus(result.client);
        setMessage('PWAR client started.');
    });
    const stop = () => perform(async () => {
        const result = await engineClient.stopPwarClient();
        if (result?.client) showStatus(result.client);
        setMessage('PWAR client stopped.');
    });
    const field = (label, name, props = {}) => <label className="field">{label}<input autoComplete="off" value={form[name]}
        disabled={disabled || clientRunning} onChange={edit(name)} {...props} /></label>;

    const windowsIp = form.localAddress.trim() && form.localAddress.trim() !== '0.0.0.0' ? form.localAddress.trim()
        : windowsAddressFor(form.peerAddress, windowsAddresses) || '<WINDOWS_IP>';
    const rtpConfig = form.protocol === 'rtp' && validPort(form.localPort) && validPort(form.peerPort)
        ? pipewireRtpConfig(windowsIp, form) : '';
    const copyConfig = () => navigator.clipboard.writeText(rtpConfig)
        .then(() => { setError(''); setMessage('PipeWire configuration copied.'); })
        .catch(reason => { setMessage(''); setError(`Copy failed: ${reason.message}`); });

    return createPortal(<div className="routing-dialog-backdrop"><div ref={dialog}
        className="routing-dialog" role="dialog" aria-modal="true" aria-label="PWAR network audio">
        <div className="routing-dialog-heading"><h2>PWAR network audio</h2><button onClick={onClose}>Close</button></div>
        <div className="pwar-client-state" role="status"><span className={`pwar-state-dot ${clientState === 'running' && clientRunning ? 'running' : clientState === 'error' ? 'error' : ''}`} />
            <strong>{clientState}</strong>{connected && clientStatus?.pid && <span>PID {clientStatus.pid}</span>}
            {clientStatus?.error && <span role="alert">{clientStatus.error}</span>}
        </div>
        <section className="pwar-direction" aria-label="UDP network">
            <h3>UDP network</h3>
            <label className="field">Protocol<select value={form.protocol} disabled={disabled || clientRunning} onChange={edit('protocol')}>
                <option value="pwar">PWAR</option><option value="rtp">RTP (PipeWire)</option></select></label>
            <div className="pwar-network-grid">
                {field('Local IPv4 address', 'localAddress', { inputMode: 'decimal', list: 'pwar-local-addresses' })}
                {field('Local UDP port (listen)', 'localPort', { type: 'number', min: 1, max: 65535 })}
                {field('Remote IPv4 address', 'peerAddress', { inputMode: 'decimal' })}
                {field('Remote UDP port (send)', 'peerPort', { type: 'number', min: 1, max: 65535 })}
            </div>
            <datalist id="pwar-local-addresses"><option value="0.0.0.0">All interfaces</option>
                {windowsAddresses.map(({ name, address }) => <option key={`${name}-${address}`} value={address}>{name}</option>)}</datalist>
            {field('Maximum queued audio age (ms)', 'maxQueueMs', { type: 'number', min: 1, max: 2000 })}
            <p className="hint">{form.protocol === 'pwar'
                ? 'Each PWAR module sends and receives audio. On two Windows PCs, enter the other PC’s IPv4 address on each.'
                : 'Send to this PC’s local port and listen on the remote port.'} The ASIO stream must run at 48 kHz in float32.</p>
            {rtpConfig && <div className="pwar-pipewire-config"><h3>PipeWire configuration (Linux)</h3><pre>{rtpConfig}</pre>
                {windowsIp === '<WINDOWS_IP>' && <p role="alert">Replace &lt;WINDOWS_IP&gt; with this PC's address on the Linux network, or enter it as the local address.</p>}
                <button disabled={!navigator.clipboard} onClick={copyConfig}>Copy</button>
                <p className="hint">Save as ~/.config/pipewire/pipewire.conf.d/timoxvasio-rtp.conf, then restart PipeWire.</p></div>}
        </section>
        <div className="pwar-client-actions">
            <button disabled={disabled || clientRunning || !formValid} onClick={start}>Start client</button>
            <button disabled={disabled || !clientRunning} onClick={stop}>Stop client</button>
            <button disabled={busy || !connected} onClick={refreshClient}>Refresh status</button>
        </div>
        {counters && <dl className="pwar-client-metrics">
            <div><dt>ASIO callbacks</dt><dd>{counters.callbacks ?? '—'}</dd></div>
            <div><dt>UDP packets</dt><dd>{`${counters.tx_packets ?? '—'} sent · ${counters.rx_blocks ?? '—'} received`}</dd></div>
            <div><dt>Send failures</dt><dd>{counters.tx_send_failures ?? '—'}{counters.last_send_error ? ` (WSA ${counters.last_send_error})` : ''}</dd></div>
            <div><dt>Invalid packets</dt><dd>{counters.invalid_packets ?? '—'}</dd></div>
        </dl>}
        {clientState === 'running' && clientRunning && counters?.tx_packets > 0 && counters.rx_blocks === 0 &&
            <p role="status">Packets are sent but none are received. Check that the other device sends to {form.localAddress === '0.0.0.0' ? 'this PC' : form.localAddress}:{form.localPort} and that the firewall allows UDP traffic.</p>}
        <section className="pwar-log" aria-label="PWAR client log">
            <h3>Log</h3>
            {log.length ? <ol>{log.map((entry, index) => <li key={`${entry.timestamp}-${index}`} className={`log-level-${entry.level}`}>
                <time>{entry.timestamp}</time> {entry.message}</li>)}</ol> : <p className="hint">No PWAR client log entries yet.</p>}
        </section>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
    </div></div>, document.body);
}
