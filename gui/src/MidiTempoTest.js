import React, { useEffect, useState } from 'react';
import { clockPaths, tempoResponseReader } from './clock-measurements';

const delay = value => value == null ? '—' : Math.round(value) + ' ms';

export default function MidiTempoTest({ api, paths }) {
    const [key, setKey] = useState(paths[0]?.key);
    const [audio, setAudio] = useState(true);
    const [running, setRunning] = useState(false);
    const [result, setResult] = useState({});
    const [error, setError] = useState('');
    const available = paths.some(path => path.key === key);
    useEffect(() => {
        if (!running) return;
        let cancelled = false, timer, read, cursor = 0;
        const start = Date.now();
        async function poll() {
            try {
                const midi = await api.clockTrace(cursor, audio);
                if (cancelled) return;
                const trace = midi.clockTrace;
                if (!trace || (audio && !trace.input1)) throw new Error('Update the MIDI module or disable audio measurement.');
                const path = clockPaths(midi).find(item => item.key === key);
                if (!path || !available) throw new Error('Clock route changed. Restart the test.');
                cursor = trace.cursor;
                if (!read) read = tempoResponseReader(path, trace);
                else {
                    const point = read(midi);
                    setResult(point);
                    if (point.midiMs != null && (!audio || point.audioMs != null)) return setRunning(false);
                }
                if (Date.now() - start > 30000) throw new Error('Incomplete test. Check F8 and regular, separated attacks. Missing delays are unavailable.');
                timer = setTimeout(poll, 200);
            } catch (failure) {
                if (!cancelled) { setRunning(false); setError(failure.message); }
            }
        }
        poll();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [api, running, key, audio, available]);

    const clear = () => { setResult({}); setError(''); };
    return <>
        <label className="field">Clock path
            <select disabled={running} value={key || ''} onChange={event => { clear(); setKey(event.target.value); }}>
                {paths.map(path => <option key={path.key} value={path.key}>{path.name}</option>)}
            </select>
        </label>
        <label className="checkbox"><input type="checkbox" checked={audio} disabled={running}
            onChange={event => { clear(); setAudio(event.target.checked); }} />Measure physical ASIO input 1</label>
        {audio && <p>Enable input 1 on the audio map. Play one short note per sixteenth, no slides. Leave at least 8 ms of quiet between attacks.</p>}
        <p>Keep a steady tempo for 3 seconds, then change it once by at least 5% (e.g. 120 to 128 BPM). Hold the new tempo.</p>
        <div role="status">
            <p>{result.bpm ? result.bpm.toFixed(1) + ' BPM' : running ? 'Waiting for steady F8…' : 'Ready'}
                {result.target && ' → ' + result.target.toFixed(1) + ' BPM'}</p>
            <p>MIDI output · {delay(result.midiMs)}</p>
            {audio && <p>Input 1 · {delay(result.audioMs)} · {result.active === false ? 'Input inactive' : (result.notes || 0) + ' attacks'}</p>}
        </div>
        <p className="hint">Estimates from the first changed F8 interval. MIDI output uses accepted send times, not device receipt.
            Audio includes note timing and capture. Irregular attacks can prevent a reading.</p>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
            <button type="button" disabled={!running && !available} onClick={() => {
                if (!running) clear();
                setRunning(!running);
            }}>{running ? 'Stop test' : 'Start test'}</button>
        </div>
    </>;
}
