import React, { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';

const help = '? · show state · show clients · show devices · show wasapi · show routes · show midi · show midi-routes · show midi-clock · show midi-config · diagnose · diagnose midi · clear';

export default function DiagnosticTerminal({ driverId, resetLabel, locked, restartLocked, manageEngine }) {
    const [lines, setLines] = useState([]);
    const [input, setInput] = useState('');
    const [exporting, setExporting] = useState(false);
    const [busy, setBusy] = useState('');
    const [confirm, setConfirm] = useState(false);
    const [tested, setTested] = useState(null);
    const log = useRef(null);
    const history = useRef([]);
    const position = useRef(0);
    const available = driverId && !driverId.startsWith('wasapi-');
    const write = (...entries) => setLines(old => [...old, ...entries].slice(-100));
    useEffect(() => { log.current.scrollTop = log.current.scrollHeight; }, [lines, busy]);

    const exportLogs = async () => {
        setExporting(true);
        try {
            const result = await engineClient.exportLogs();
            if (result) write({ text: `Exported ${result.count} log files · MIDI and WASAPI diagnostics · ${result.path}`, kind: 'success' });
        } catch (error) {
            write({ text: error.message, kind: 'error' });
        } finally { setExporting(false); }
    };

    const run = async (text, action) => {
        const command = text.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!command || busy) return;
        setConfirm(false);
        if (!action) {
            setInput('');
            history.current = [...history.current, command].slice(-30);
            position.current = history.current.length;
        }
        if (command === 'clear') { setLines([]); return; }
        write({ text: 'timox> ' + command, kind: 'command' });
        setBusy(command);
        try {
            if (action) {
                if (action === 'restart' ? restartLocked : locked) throw new Error('Audio controls are busy.');
                const failure = await manageEngine(action);
                if (failure) throw failure;
                write({ text: action === 'restart' ? 'Engine restarted.' : 'Saved audio configuration reopened.' });
                if (!available || tested !== driverId) return;
            } else if (command === '?' || command === 'help') {
                write({ text: help });
                return;
            } else if (/^show (state|clients|devices|wasapi|routes|midi|midi-routes|midi-clock|midi-config)$/.test(command)) {
                write({ text: await engineClient.diagnosticShow(command.slice(5)) });
                return;
            } else if (command === 'diagnose midi') {
                write({ text: await engineClient.diagnoseMidi() });
                return;
            } else if (command !== 'diagnose') {
                throw new Error('Unknown command. Type ? for help.');
            }
            if (!available) throw new Error('Select a physical driver in ASIO to run driver checks.');
            if (locked) throw new Error('Audio controls are busy.');
            const { steps } = await engineClient.diagnoseDriver(driverId);
            setTested(driverId);
            write(...steps.map(step => ({ text: (step.ok ? '✓ ' : '✗ ') + step.step + ' · ' + step.detail,
                kind: step.ok ? 'success' : 'error' })));
        } catch (error) {
            write({ text: (error.code ? error.code + ' · ' : '') + error.message, kind: 'error' });
        } finally { setBusy(''); }
    };

    return <div className="diagnostic-terminal">
        <div className="analysis-actions">
            {available && <button type="button" className="driver-diagnose" disabled={!!busy || locked}
                onClick={() => run('diagnose')}>Diagnose driver</button>}
            <button type="button" disabled={!!busy} onClick={() => run('show state')}>Show state</button>
            <button type="button" disabled={!!busy} onClick={() => run('show devices')}>Show devices</button>
            <button type="button" disabled={!!busy} onClick={() => run('show wasapi')}>Show WASAPI sessions</button>
            <button type="button" disabled={!!busy} onClick={() => run('show clients')}>Show clients</button>
            <button type="button" disabled={!!busy} onClick={() => run('show routes')}>Show routes</button>
            <button type="button" disabled={!!busy} onClick={() => run('show midi')}>Show MIDI</button>
            <button type="button" disabled={!!busy} onClick={() => run('diagnose midi')}>Diagnose MIDI</button>
            <button type="button" disabled={exporting} onClick={exportLogs}>
                {exporting ? 'Exporting logs…' : 'Export logs…'}</button>
            <button type="button" disabled={!!busy || !lines.length} onClick={() => run('clear')}>Clear</button>
        </div>
        <div className="diagnostic-screen">
            <div ref={log} role="log" tabIndex={0} aria-label="Diagnostic output">
                <div>{help}</div>
                {lines.map((line, i) => <div data-kind={line.kind} key={i}>{line.text}</div>)}
                {busy && <div role="status">Running {busy}…</div>}
            </div>
            <form onSubmit={event => { event.preventDefault(); run(input); }}>
                <label>timox&gt; <input aria-label="Diagnostic command" autoComplete="off" spellCheck={false}
                    value={input} readOnly={!!busy} onChange={event => setInput(event.target.value)}
                    onKeyDown={event => {
                        if (busy || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                        event.preventDefault();
                        position.current = Math.max(0, Math.min(history.current.length,
                            position.current + (event.key === 'ArrowUp' ? -1 : 1)));
                        setInput(history.current[position.current] || '');
                    }} /></label>
                <button type="submit" disabled={!!busy || !input.trim()}>Run</button>
            </form>
        </div>
        <div className="analysis-actions engine-reset-action">
            {resetLabel && <button type="button" className="engine-reset" disabled={!!busy || locked}
                onClick={() => run(resetLabel, 'reset')}>{resetLabel}</button>}
            <button type="button" disabled={!!busy || restartLocked} onClick={() => setConfirm(true)}>Restart engine</button>
        </div>
        {confirm ? <div role="group" aria-label="Confirm engine restart">
            <p>ASIO applications will lose audio until they reconnect. Recording will stop and may be truncated if the engine does not respond.</p>
            <div className="analysis-actions">
                <button type="button" onClick={() => setConfirm(false)}>Cancel</button>
                <button type="button" disabled={!!busy || restartLocked} onClick={() => run('restart engine', 'restart')}>Confirm restart</button>
            </div>
        </div> : resetLabel && <p className="hint">Reset briefly interrupts audio and reopens the saved configuration. Pending edits stay unapplied.</p>}
    </div>;
}
