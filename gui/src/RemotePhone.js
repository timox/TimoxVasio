import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { engineClient } from './engine-client';
import { navigation } from './navigation';
import { describeEndpoint, indexAudioEndpoints } from './audio-capabilities';
import { ENGINE_CLOCK_PORT, LINK_CLOCK_PORT } from './midi-model';

const strips = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Playback 1–2', 'Playback 3–4', 'Playback 5–6', 'Playback 7–8'];
const headphones = [['headphoneA', 'Headphones A', 1], ['headphoneB', 'Headphones B', 2]];
const decibels = value => value == null || value <= -85 ? 'Muted' : `${value} dB`;

// Reads once, then again when one of these events says the value changed.
function useLive(read, names, connected) {
    const [value, setValue] = useState(null);
    const [error, setError] = useState('');
    const latest = useRef(read);
    latest.current = read;
    const refresh = useCallback(() => latest.current().then(next => { setValue(next); setError(''); }, problem => setError(problem.message)), []);
    const wanted = names.join();
    useEffect(() => {
        if (!connected) return undefined;
        refresh();
        return engineClient.subscribeEvents(message => { if (wanted.split(',').includes(message.event)) refresh(); });
    }, [connected, refresh, wanted]);
    return { value, setValue, error, setError, refresh };
}

const range = (first, last) => first === last ? `${first}` : `${first}–${last}`;
// One line per stretch of neighbouring channels, as the graph draws one cable per stereo pair.
export function connectionLines(state) {
    const index = indexAudioEndpoints(state);
    const clients = (state?.virtualDrivers || []).flatMap(driver => driver.clients || []);
    const names = new Map((state?.physicalDrivers || []).flatMap(driver => ['input', 'output'].flatMap(direction =>
        (driver[`${direction}Endpoints`] || []).map(port => [port.id, { ...port, owner: `${driver.id}:${direction}` }]))));
    const end = id => {
        const port = describeEndpoint(id, index);
        const client = clients.find(item => item.pid === port.processId);
        return client ? { owner: client.processName, channel: port.channel, prefix: port.direction === 'input' ? 'In' : 'Out' }
            : { owner: names.get(id)?.owner || id, channel: names.get(id)?.channel ?? null, name: names.get(id)?.name || port.name || id };
    };
    const lines = [];
    for (const route of state?.configuredRoutes || state?.routes || []) {
        const source = end(route.sourceEndpointId), destination = end(route.destinationEndpointId);
        const last = lines[lines.length - 1];
        if (last && last.gainDb === route.gainDb && last.mute === route.mute && last.source.owner === source.owner && last.destination.owner === destination.owner &&
            source.channel && destination.channel && last.sourceEnd + 1 === source.channel && last.destinationEnd + 1 === destination.channel) {
            last.sourceEnd = source.channel; last.destinationEnd = destination.channel;
            last.sourceName = source.name; last.destinationName = destination.name;
        } else lines.push({ id: route.id, gainDb: route.gainDb, mute: route.mute, source, destination, sourceEnd: source.channel, destinationEnd: destination.channel,
            sourceName: source.name, destinationName: destination.name });
    }
    const text = (port, last, name) => port.name ? port.name === name ? name : `${port.name} – ${name}` : `${port.owner} ${port.prefix} ${range(port.channel, last)}`;
    return lines.map(line => ({ id: line.id, mute: line.mute, gainDb: line.gainDb, source: text(line.source, line.sourceEnd, line.sourceName), destination: text(line.destination, line.destinationEnd, line.destinationName) }));
}

const Row = ({ title, detail, children }) => <li><div><span>{title}</span>{detail && <small>{detail}</small>}</div>{children}</li>;
const Problem = ({ error }) => error ? <p className="error-panel" role="alert">{error}</p> : null;

function Routing({ connected }) {
    const { value: state, error } = useLive(engineClient.getState, ['routes.changed', 'devices.changed', 'engine.status'], connected);
    const lines = useMemo(() => connectionLines(state), [state]);
    if (!state) return <Problem error={error} />;
    const driver = (state.physicalDrivers || []).find(item => item.id === state.engine?.physicalDriverId);
    return <><Problem error={error} />
        <h2>Audio</h2><ul><Row title={driver?.name || 'No sound card selected'} detail={state.engine?.sampleRate ? `${state.engine.sampleRate} Hz · ${state.engine.bufferFrames} frames` : undefined}>
            <b>{state.engine?.state}</b></Row></ul>
        <h2>Connections</h2><ul>{lines.map(line => <Row key={line.id} title={<>{line.source} <span aria-label="to">→</span> {line.destination}</>}><b>{line.mute ? 'Muted' : `${line.gainDb} dB`}</b></Row>)}
            {!lines.length && <Row title="No connection" />}</ul></>;
}

function Midi({ connected, canEdit }) {
    const { value: midi, setValue, error, setError } = useLive(engineClient.getMidi, [], connected);
    const [bpm, setBpm] = useState('');
    const [working, setWorking] = useState(false);
    useEffect(() => {
        const unsubscribe = engineClient.subscribeEvents(message => { if (message.event === 'midi.snapshot' && message.payload?.ports) setValue(message.payload); });
        window.vasio.setMidiStream({ map: true });
        return () => { unsubscribe(); window.vasio.setMidiStream({ map: false }); };
    }, [setValue]);
    if (!midi) return <Problem error={error} />;
    const name = id => id === ENGINE_CLOCK_PORT ? 'TimoxVasio clock' : id === LINK_CLOCK_PORT ? 'Link clock' : midi.ports.find(port => port.id === id)?.name || 'Missing port';
    // One change at a time: each one sends the whole configuration.
    const change = action => { setWorking(true); action.then(next => { if (next?.ports) setValue(next); setError(''); setBpm(''); }, problem => setError(problem.message)).finally(() => setWorking(false)); };
    const clock = midi.engineClock;
    const routes = midi.configuration?.routes || [];
    const manual = clock && (!clock.mode || clock.mode === 'manual');
    return <><Problem error={error || (!midi.available && (midi.error || 'MIDI is not available.'))} />
        <h2>MIDI clock</h2><ul><Row title="Tempo" detail={clock?.running ? 'Running' : 'Stopped'}><b>{clock?.bpm ? `${Math.round(clock.bpm * 10) / 10} BPM` : '—'}</b></Row>
            {canEdit && manual && <li><form onSubmit={event => { event.preventDefault(); change(engineClient.setMidiClock({ bpm: Number(bpm) })); }}>
                <label>New tempo<input type="number" min="20" max="300" step="0.1" inputMode="decimal" value={bpm} onChange={event => setBpm(event.target.value)} required /></label>
                <button type="submit" disabled={working}>Set</button></form></li>}</ul>
        <h2>Connections</h2><ul>{routes.map(route => <Row key={route.id} title={<>{name(route.source)} <span aria-label="to">→</span> {name(route.destination)}</>}
            detail={route.messages?.length ? `${route.action === 'deny' ? 'All except ' : ''}${route.messages.join(', ')}` : 'All messages'}>
            {canEdit ? <button type="button" disabled={working} aria-pressed={route.enabled !== false} onClick={() => change(engineClient.replaceMidiConfiguration({ ...midi.configuration,
                routes: routes.map(item => item.id === route.id ? { ...item, enabled: item.enabled === false } : item) }))}>{route.enabled === false ? 'Off' : 'On'}</button>
                : <b>{route.enabled === false ? 'Off' : 'On'}</b>}</Row>)}
            {!routes.length && <Row title="No connection" />}</ul>
        <h2>Devices</h2><ul>{midi.ports.map(port => <Row key={port.id} title={port.name} detail={[port.source && 'In', port.destination && 'Out'].filter(Boolean).join(' and ')}>
            <span className={`remote-state ${port.online === false ? 'read' : 'edit'}`}>{port.online === false ? 'Offline' : 'Online'}</span></Row>)}</ul></>;
}

function Fader({ label, value, disabled, onCommit }) {
    const [draft, setDraft] = useState(value);
    const known = draft ?? 0;
    const moving = useRef(false);
    useEffect(() => { if (!moving.current) setDraft(value); }, [value]);
    const commit = () => { if (moving.current) { moving.current = false; onCommit(draft); } };
    return <li className="remote-fader"><label><span>{label}</span><b>{draft == null ? 'Not set' : decibels(draft)}</b>
        <input type="range" min="-85" max="12" step="0.5" value={known} disabled={disabled} aria-valuetext={draft == null ? 'Not set' : decibels(draft)}
            onChange={event => { moving.current = true; setDraft(Number(event.target.value)); }} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></label></li>;
}

function Ssl12({ connected, canEdit }) {
    const [snapshot, setSnapshot] = useState(null);
    const [error, setError] = useState('');
    const [bus, setBus] = useState('headphoneA');
    const generation = useRef(0);
    useEffect(() => {
        if (!connected) return undefined;
        const read = () => {
            const current = generation.current;
            engineClient.getSsl12State().then(({ status, body }) => {
                if (current !== generation.current) return;
                if (status === 200) { setSnapshot(body); setError(body.error || ''); } else setError(body?.message || `HTTP ${status}`);
            }, problem => setError(problem.message));
        };
        read();
        // The SSL 12 module announces nothing: a knob turned on the unit only shows by reading it. Only while this view is open.
        const timer = window.setInterval(read, 1000);
        return () => window.clearInterval(timer);
    }, [connected]);
    const change = value => {
        ++generation.current;
        engineClient.updateSsl12Controls(value).then(({ status, body }) => {
            ++generation.current;
            if (status === 202) { setSnapshot(body); setError(''); } else setError(body?.message || `HTTP ${status}`);
        }, problem => { ++generation.current; setError(problem.message); });
    };
    if (!snapshot) return <Problem error={error} />;
    if (!snapshot.enabled || !snapshot.available) return <><Problem error={error} /><p className="hint">SSL 12 Direct Control is off on the TimoxVasio PC.</p></>;
    // The unit takes one change at a time and shows the one under way.
    const editable = canEdit && !Object.entries(snapshot).some(([key, value]) => key.startsWith('pending') && value != null);
    const [, , column] = headphones.find(([id]) => id === bus);
    return <><Problem error={error} />
        <div className="remote-choice" role="group" aria-label="Headphone output">{headphones.map(([id, label]) =>
            <button type="button" key={id} aria-pressed={bus === id} onClick={() => setBus(id)}>{label}</button>)}</div>
        <h2>Mix</h2><ul>{strips.map((label, index) => <Fader key={bus + label} label={label} value={snapshot.mixerStripSends?.[index]?.[column] ?? -85} disabled={!editable}
            onCommit={valueDb => change({ strip: index + 1, bus, valueDb })} />)}</ul>
        <h2>Volume</h2><ul><Fader key={bus} label={headphones.find(([id]) => id === bus)[1]} value={snapshot.busMasterLevels?.find(level => level.bus === bus)?.lastSentDb ?? null} disabled={!editable}
            onCommit={valueDb => change({ bus, valueDb })} /></ul>
        <h2>Monitors</h2><ul>{[['dim', 'Dim', 'Lowers the monitors'], ['cut', 'Cut', 'Silences the monitors']].map(([control, label, detail]) =>
            <Row key={control} title={label} detail={detail}><button type="button" aria-pressed={snapshot.monitoring?.[control] === true} disabled={!editable}
                onClick={() => change({ control, value: !snapshot.monitoring?.[control] })}>{snapshot.monitoring?.[control] ? 'On' : 'Off'}</button></Row>)}</ul></>;
}

const watched = { channels: ['routes.changed', 'devices.changed', 'engine.status'], midi: ['midi.snapshot'], ssl12: [] };

export default function RemotePhone({ bar, bridge, connected, canEdit }) {
    const [view, setView] = useState('midi');
    useEffect(() => { bridge.watch(watched[view]); return () => bridge.watch(null); }, [bridge, view]);
    const views = navigation.filter(({ id }) => id === 'channels' || id === 'midi' || (id === 'ssl12' && engineClient.ssl12ModuleInstalled));
    const View = { channels: Routing, midi: Midi, ssl12: Ssl12 }[view];
    return <div className="remote-phone">
        <header><h1>TimoxVasio</h1></header>{bar}
        <main><View connected={connected} canEdit={canEdit} /></main>
        <nav aria-label="Sections">{views.map(({ id, label, icon }) => <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>{label}</button>)}</nav>
    </div>;
}
