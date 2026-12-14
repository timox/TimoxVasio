import React, { useEffect, useState } from 'react';
import ProfileDialogFrame from './ProfileDialogFrame';

// Diagnosis of the physical ASIO driver, step by step, with the two ways to restart it:
// reset the driver inside the engine, or restart the whole engine process.
export default function DriverDiagnosisDialog({ diagnose, resetDriver, restartEngine, onClose }) {
    const [steps, setSteps] = useState(null);
    const [busy, setBusy] = useState('diagnose');
    const [error, setError] = useState(null);
    const [status, setStatus] = useState('');
    const run = async (action, label, work) => {
        setBusy(action); setError(null); setStatus('');
        try {
            await work();
            if (label) setStatus(label);
            setSteps((await diagnose()).steps);
        } catch (failure) { setError(failure); }
        finally { setBusy(''); }
    };
    useEffect(() => { run('diagnose', '', async () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <ProfileDialogFrame title="Diagnose driver" onClose={onClose}>
        <p className="hint">Checks the configured physical ASIO driver without stopping audio when it is running.</p>
        {busy === 'diagnose' && !steps && <p role="status">Diagnosing…</p>}
        {steps && <ol className="driver-diagnosis" aria-label="Diagnosis steps">
            {steps.map(step => <li key={step.step} data-ok={step.ok}>
                <strong>{step.ok ? '✓' : '✗'} {step.step}</strong><span>{step.detail}</span>
            </li>)}
        </ol>}
        {error && <p role="alert">{error.code ? `${error.code}: ` : ''}{error.message}</p>}
        {status && <p role="status">{status}</p>}
        <div className="analysis-actions">
            <button type="button" disabled={!!busy} onClick={() => run('diagnose', '', async () => {})}>Diagnose again</button>
            <button type="button" disabled={!!busy} onClick={() => run('reset', 'Physical driver reset.', resetDriver)}>
                {busy === 'reset' ? 'Resetting…' : 'Reset physical driver'}</button>
            <button type="button" disabled={!!busy} onClick={() => run('restart', 'Engine restarted.', restartEngine)}>
                {busy === 'restart' ? 'Restarting engine…' : 'Restart engine'}</button>
        </div>
        <p className="hint">Restart engine stops and relaunches TimoxVirtualAsioEngine.exe: connected ASIO applications lose audio until they reconnect.
            An active recording is stopped first; if the engine does not answer within 3 seconds, it is ended anyway and the recording may be truncated.</p>
    </ProfileDialogFrame>;
}
