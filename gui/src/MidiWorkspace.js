import { engineClient, getMidiClient } from './engine-client';
import { readThemeNumber } from './theme/read-theme-token';
import { useEditAccess } from './edit-access';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { clockPaths } from './clock-measurements';
import MidiTempoTest from './MidiTempoTest';
import { PatternNode, MidiEndpointNode, MidiClockNode, MidiLinkNode, LINK_INPUT, LINK_NODE, externalClockStatus, CLOCK_NODE, CLOCK_INPUT } from './MidiGraphNodes';
import MidiGraphCanvas, { midiFitOptions } from './MidiGraphCanvas';
import { useCableLabelLayout } from './patchbay-label-layout';
import { arrangePatchbayNodes } from './patchbay-layout';
import { MidiGraphProfiles, MidiGraphToolbar } from './MidiGraphToolbar';
import { readMidiGraphPreferences, saveMidiGraphPreferences } from './midi-graph-preferences';
import { midiPalette } from './midi-graph-appearance';
import LinkSession, { useLinkSession } from './LinkSession';
import MidiOverview, { nativeKey, readDirectLink, readExpectations } from './MidiOverview';
import { hardware, needs } from './midi-overview';
import MidiSignalPaths from './MidiSignalPaths';
import MidiAppearanceForm from './MidiAppearanceForm';
import { makeMidiGraphEdges } from './midi-graph-edges';
import { clockViewPort, makeMidiClockView, TraktorClockHelp } from './MidiClockView';
import { captureMidi, midiMonitorRows } from './midi-monitor-messages';
import { MonitorDivider, TraceActions } from './MidiTraceTools';
import { Conversation, addTraceBlock, TraceFilter, useConversation, TRACE_NODE } from './MidiConversation';
import { filterMidi } from './midi-filter';
import './MidiWorkspace.css';
import {
    ACTIVITY_WINDOW_MS, BRIDGE_PREFIX, isTimoxPort, isMixxxClock, validMidiRoute, ENGINE_CLOCK_PORT, isGeneratedClock, LINK_CLOCK_PORT, LINK_MIXXX_PORT, TIMOX_PORT, MESSAGE_CATEGORIES, MIDI_CHANNELS,
    referenceClockLabel, midiClockApps, midiPortUsageTags, midiEndpointBadge, emptyConfiguration, actualPort, connectEndpoints, liveMidiPort, midiMap,
    isClockRoute, NOT_CLOCK_MESSAGES, passesPerformance, formatBpm, formatMidiWords, formatRouteStatus, loadLayout, observationsByPort, portObservation, routeStatusById,
    saveLayout, selectedMidiMessages, passesClock, passesTransport, ruleSummary, clockTreatment, withRoute, withUpdatedRoute, withoutRoute
} from './midi-model';

export function MidiRestart({ api = getMidiClient() }) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const run = async action => {
        setBusy(action);
        setMessage('');
        try {
            if (action === 'stop') {
                if (await api.stopMidiModule()) setMessage('MIDI stopped. Use Restart MIDI module to resume.');
                return;
            }
            if (action === 'service') return await api.restartMidiService();
            await api.restartMidiModule();
            setMessage('Restart requested. Check MIDI status.');
        } catch (e) {
            setMessage(e.message.replace(/^Error invoking remote method 'midi:(stop-module|restart-module|restart-service)': (Error: )?/, ''));
        }
        finally { setBusy(false); }
    };
    return api?.restartMidiModule && <div className="midi-module-actions">
        {api.stopMidiModule && <button type="button" disabled={!!busy} onClick={() => run('stop')}>
            {busy === 'stop' ? 'Stopping MIDI module…' : 'Stop MIDI module…'}
        </button>}
        <button type="button" disabled={!!busy} onClick={() => run('module')}>
        {busy === 'module' ? 'Restarting MIDI module…' : 'Restart MIDI module'}</button>
        {api.restartMidiService && <button type="button" disabled={!!busy} onClick={() => run('service')}>
            {busy === 'service' ? 'Restarting Windows MIDI Services…' : 'Restart Windows MIDI Services…'}
        </button>}
        {message && <p role="alert">{message}</p>}
    </div>;
}

export function MidiGroupsDialog({ api, midi, onClose }) {
    const [names, setNames] = useState(null);
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [enabled, setEnabled] = useState(null);
    const supported = midi?.supportsMidiGroups;
    const toggle = async value => {
        setBusy(true);
        setError('');
        try {
            await api.enableMidiVirtual(value);
            setEnabled(value);
            setChanged(true);
        } catch (e) { setError(e.message); }
        finally { setBusy(false); }
    };
    useEffect(() => {
        if (supported && api.midiVirtualEnabled) api.midiVirtualEnabled().then(setEnabled, e => setError(e.message));
        if (supported) api.getMidiGroups().then(setNames, e => setError(e.message));
    }, [api, supported]);
    const [changed, setChanged] = useState(false);
    const [remove, setRemove] = useState(null);
    const vacant = names?.indexOf(null);
    const slot = vacant >= 0 ? vacant : names?.length;
    const save = async (index, value) => {
        const next = [...names];
        next[index] = value;
        while (next.length && next[next.length - 1] === null) next.pop();
        setBusy(true);
        setError('');
        try {
            await api.saveMidiGroups(next);
            setNames(next);
            setChanged(true);
            setRemove(null);
            setName('');
        } catch (e) { setError(e.message); }
        finally { setBusy(false); }
    };
    return <Modal label="MIDI ports and groups" onClose={onClose}>
        {enabled !== null && <>
            <p>Close MIDI apps before restarting. If the module does not exit within 3 seconds, TimoxVasio will force it to close.</p>
            <label><input type="checkbox" checked={enabled} disabled={busy}
                onChange={event => toggle(event.target.checked)} /> Enable the TimoxVasio virtual device on each MIDI module startup</label>
            <p>Turning this off removes the device at the next module startup and keeps your group names.</p>
        </>}
        {!supported ? <p>Update the MIDI module to create ports.</p> : names && <>
                <p>Each group provides a MIDI input and output. Choose its output in one app only to isolate its traffic.</p>
                <ul><li>TimoxVasio · Group 1</li>
                    {names.map((label, index) => label && <li key={index}>
                        TimoxVasio {label} · Group {index + 2}{' '}
                        {remove === index ? <>
                            <span>Remove this port? Saved routes still refer to group {index + 2}.</span>
                            <button disabled={busy} onClick={() => save(index, null)}>Confirm removal</button>
                            <button disabled={busy} onClick={() => setRemove(null)}>Cancel</button>
                        </> : <button disabled={busy} onClick={() => setRemove(index)}>Remove {label}</button>}
                    </li>)}
                </ul>
                {slot < 15 && <>
                    <label>New port name · Group {slot + 2}
                        <input value={name} disabled={busy} placeholder="Mixxx" onChange={e => setName(e.target.value)} />
                    </label>
                    {JSON.stringify(midi.configuration || {}).includes('"midi:port:' + (slot + 2) + ':timox-bridge"') &&
                        <p role="alert">This group is referenced by your MIDI configuration. Reusing it reconnects those assignments.</p>}
                    <button type="button" disabled={busy || !name.trim()} onClick={() => save(slot, name.trim())}>Add port</button>
                </>}

            </>}
        {changed && <p role="status">Saved. Close MIDI apps, restart the MIDI module, then reopen the apps.</p>}
        {!busy && <MidiRestart api={api} />}
        {error && <p role="alert">{error}</p>}
    </Modal>;
}

export function Modal({ label, onClose, children }) {
    const panel = useRef(null);
    useEffect(() => {
        const dialog = panel.current;
        if (!dialog.contains(document.activeElement)) dialog.focus();
    }, []);
    const handleKey = event => {
        if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
        if (event.key !== 'Tab') return;
        const controls = panel.current.querySelectorAll('button:enabled, input:enabled:not([type=hidden]), select:enabled, textarea:enabled, a[href], [tabindex="0"]');
        const first = controls[0], last = controls[controls.length - 1];
        if (event.target === panel.current || event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
        }
    };
    return createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
    }} onKeyDown={handleKey}>
        <div className="routing-dialog midi-dialog" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={panel}>
            <div className="routing-dialog-heading"><h2>{label}</h2>
                <button type="button" onClick={onClose}>Close</button></div>
            {children}
        </div>
    </div>, document.body);
}

function RouteDialog({ configuration, portLabel, busy, error, addRestart, supportsRouteActions, route, title, status, onSave, onDelete, onClose }) {
    const [enabled, setEnabled] = useState(route.enabled !== false);
    const [deny, setDeny] = useState(route.action === 'deny');
    const [mixxxPeer, setMixxxPeer] = useState(!!route.mixxxPeer);
    const [reclock, setReclock] = useState(route.reclock === true);
    const fromEngineClock = isGeneratedClock(route.source);
    const [channels, setChannels] = useState(() => new Set(route.channels || MIDI_CHANNELS));
    const [messages, setMessages] = useState(() => selectedMidiMessages(route.messages));
    const [restart, setRestart] = useState(!!route.restartTicks || !!addRestart);
    const [ticks, setTicks] = useState(route.restartTicks || 96);
    const [first, setFirst] = useState(!!route.startOnFirstTick);
    const [startOnly, setStartOnly] = useState(!!route.startOnly);
    const transportAllowed = mixxxMessages.every(type => messages.has(type) !== deny);
    const validInterval = Number.isInteger(Number(ticks)) && ticks >= 1 && ticks <= 65535;
    const allowTick = messages.has('clock') !== deny;
    const [outputChannel, setOutputChannel] = useState(route.outputChannel ?? '');
    const [transpose, setTranspose] = useState(route.transpose ?? 0);
    const toggle = (setter, value) => setter(current => {
        const next = new Set(current);
        if (next.has(value)) next.delete(value); else next.add(value);
        return next;
    });
    const transposeValid = Number.isInteger(Number(transpose)) && Math.abs(Number(transpose)) <= 127;
    const group = actualPort(configuration.bridge, route.destination);
    const conflicts = mixxxPeer && enabled ? configuration.routes.filter(other =>
        other.enabled !== false && other.id !== route.id && (other.source === LINK_MIXXX_PORT ||
            actualPort(configuration.bridge, other.source) === group || actualPort(configuration.bridge, other.destination) === group)) : [];
    const valid = mixxxPeer || (channels.size > 0 && messages.size > 0 && transposeValid && (!restart || (validInterval && transportAllowed)));
    const save = () => {
        if (mixxxPeer) return onSave({ ...route, enabled, mixxxPeer });
        const next = { id: route.id, source: route.source, destination: route.destination, enabled };
        if (channels.size < MIDI_CHANNELS.length) next.channels = MIDI_CHANNELS.filter(channel => channels.has(channel));
        if (messages.size < MESSAGE_CATEGORIES.length) next.messages = MESSAGE_CATEGORIES.map(([id]) => id).filter(id => messages.has(id));
        if (outputChannel !== '') next.outputChannel = Number(outputChannel);
        if (Number(transpose) !== 0) next.transpose = Number(transpose);
        if (restart) {
            next.restartTicks = Number(ticks);
            if (first) next.startOnFirstTick = true;
            if (startOnly) next.startOnly = true;
        }
        if (deny) next.action = 'deny';
        if (allowTick && reclock && !fromEngineClock) next.reclock = true;
        onSave(next);
    };
    return <Modal label="MIDI connection properties" onClose={onClose}>
        <p className="hint">{title}</p>
        {status && <p className="hint">{formatRouteStatus(route, status)}</p>}
        {route.source === LINK_MIXXX_PORT && <label className="checkbox">
            <input type="checkbox" checked={mixxxPeer} onChange={event => setMixxxPeer(event.target.checked)} />
            Mixxx Link Peer
        </label>}
        <label className="checkbox"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
            Connection enabled</label>
        {mixxxPeer ? <>
            <p>Direct connection to {portLabel(group)}.
                TimoxVasio sends tempo and phase on channel 16. Mixxx replies on channel 15.</p>
            {conflicts.length > 0 && <div role="alert">
                Mixxx needs this group exclusively. Disconnect the following routes first.
                <ul>{conflicts.map(item => <li key={item.id}>{portLabel(item.source)} → {portLabel(item.destination)}</li>)}</ul>
            </div>}
        </> : <>
        {supportsRouteActions ? <label className="field">Filter action
            <select value={deny ? 'deny' : 'allow'} onChange={event => setDeny(event.target.value === 'deny')}>
                <option value="allow">Allow only selected messages</option>
                <option value="deny">Deny selected messages</option>
            </select>
        </label> : <p className="hint">Update the MIDI module to use deny filters.</p>}
        <p className="hint">{deny ? 'Matches are dropped. Other messages pass through.' :
            'Only matches pass through. Other messages are dropped.'} This rule applies to this connection only.</p>
        {!fromEngineClock && <label className="checkbox"><input type="checkbox" checked={allowTick && reclock} disabled={!allowTick}
            onChange={event => setReclock(event.target.checked)} />
            Reclock MIDI ticks on this cable when audio is running</label>}
        <label className="checkbox"><input type="checkbox" checked={restart}
            onChange={event => setRestart(event.target.checked)} />Pattern restart on this cable</label>
        {restart && <fieldset><legend>Pattern restart</legend>
            <label className="field">Every N ticks<input type="number" min="1" max="65535" step="1" value={ticks}
                onChange={event => setTicks(event.target.value)} /></label>
            <label className="field">Count from<select value={first ? 'first' : 'start'} onChange={e => setFirst(e.target.value === 'first')}>
                <option value="start">Received Start (FA)</option><option value="first">First tick (F8) · generate Start</option>
            </select></label>
            <label className="field">Send at each boundary<select value={startOnly ? 'start' : 'both'} onChange={e => setStartOnly(e.target.value === 'start')}>
                <option value="both">Stop → Start</option><option value="start">Start only</option>
            </select></label>
            <p className="hint">24 ticks per quarter note. 96 ticks = 4 beats. Stop disarms until Start.
                {first && ' A continuous clock starts playback even when the source is paused.'}
                {startOnly && ' A running device may ignore Start.'}</p>
            {!validInterval && <p role="alert">Enter a whole number from 1 to 65535.</p>}
            {!transportAllowed && <p role="alert">Allow Clock, Start and Stop in the message filter below.</p>}
        </fieldset>}
        <fieldset className="midi-channel-grid"><legend>Source channels</legend>
            <div className="midi-filter-controls">
                <button type="button" onClick={() => setChannels(new Set(MIDI_CHANNELS))}>Select all channels</button>
                <button type="button" onClick={() => setChannels(new Set())}>Clear channel selection</button>
            </div>
            {MIDI_CHANNELS.map(channel =>
                <label key={channel}><input type="checkbox" checked={channels.has(channel)}
                    onChange={() => toggle(setChannels, channel)} />{channel}</label>)}
            <p className="hint midi-filter-hint">Channel selection applies to channel messages. System messages have no channel.</p>
        </fieldset>
        <fieldset className="midi-message-grid"><legend>Messages</legend>
            <div className="midi-filter-controls">
                <button type="button" onClick={() => setMessages(selectedMidiMessages())}>Select all messages</button>
                <button type="button" onClick={() => setMessages(new Set())}>Clear message selection</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(['notes']))}>Notes only</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(['controlChange']))}>CC + RPN + NRPN</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(['clock']))}>Clock only</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(mixxxMessages))}>Clock + Start + Stop</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(syncMessages))}>Clock + transport + position</button>
                <button type="button" onClick={() => setMessages(selectedMidiMessages(['start', 'continue', 'stop']))}>Transport only</button>
            </div>
            {MESSAGE_CATEGORIES.map(([id, label]) =>
                <label key={id}><input type="checkbox" checked={messages.has(id)}
                    onChange={() => toggle(setMessages, id)} />{label}</label>)}
        </fieldset>
        <details open={route.outputChannel != null || !!route.transpose}>
            <summary>Output channel and transposition</summary>
            <label className="field">Send on channel
                <select value={outputChannel} onChange={event => setOutputChannel(event.target.value)}>
                    <option value="">Unchanged</option>
                    {MIDI_CHANNELS.map(channel => <option key={channel} value={channel}>{channel}</option>)}
                </select></label>
            <label className="field">Transpose (semitones)
                <input type="number" min="-127" max="127" value={transpose} onChange={event => setTranspose(event.target.value)} /></label>
        </details>
        </>}
        {error && <p role="alert" className="midi-dialog-error">{error}</p>}
        {!valid && <p className="midi-dialog-error">Select at least one channel and one message type. Transpose must be between −127 and 127 semitones.</p>}
        <div className="dialog-actions">
            {onDelete && <button type="button" className="danger" onClick={onDelete}>Delete connection</button>}
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid || busy || conflicts.length > 0} onClick={save}>Save</button>
        </div>
    </Modal>;
}

function TempoDialog({ bpm, onSave, onClose }) {
    const [value, setValue] = useState(String(bpm ?? 120));
    const number = Number(value);
    const valid = Number.isFinite(number) && number >= 20 && number <= 300;
    return <Modal label="Engine clock tempo" onClose={onClose}>
        <p className="hint">Ticks are counted in sound card samples, so this clock never drifts from the audio.</p>
        <label className="field">Tempo (BPM)
            <input type="number" min="20" max="300" step="0.1" value={value} onChange={event => setValue(event.target.value)} autoFocus /></label>
        {!valid && <p className="midi-dialog-error">Use a tempo between 20 and 300 BPM.</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid} onClick={() => onSave(number)}>Save</button>
        </div>
    </Modal>;
}

function IncomingClocks({ shared, inputs, observations, stale, paths }) {
    if (!inputs.length) return null;
    return <section className={paths ? undefined : 'midi-incoming'} aria-label="Incoming MIDI Clock">
        <strong>{stale ? 'Last known MIDI Clock (F8)' : 'Incoming MIDI Clock (F8)'}</strong>
        {inputs.map(port => {
            const clock = portObservation(port, observations).clock;
            const { names, candidate } = midiClockApps(port, clock, shared);
            const label = [...new Set([port.endpointName, port.name].filter(Boolean))].join(' · ');
            return <div key={port.id}>
                {candidate && !stale && <strong title={names}>Likely source: {candidate} →</strong>}
                <strong>{label} · {formatBpm(clock)} BPM</strong>{clock.echoSuspected && ' · Possible echo'}
                {paths && <span>→ {paths.get(port.id)?.join(', ') || 'No direct destinations'}</span>}
                {(!candidate || stale) && <span>Connected apps: {names}</span>}
            </div>;
        })}
        <small>Windows lists connected apps. The sender of each tick is unknown.</small>
    </section>;
}

function NewRoute({ ports, configuration, portLabel, onOptions, busy }) {
    const [source, setSource] = useState('');
    const [destination, setDestination] = useState('');
    const online = [...ports.values()].filter(liveMidiPort);
    const sources = online.filter(port => port.source);
    for (const id of [ENGINE_CLOCK_PORT, LINK_CLOCK_PORT]) if (ports.get(id)?.source) sources.push(ports.get(id));
    const destinations = online.filter(port => port.destination && port.id !== source);
    const valid = sources.some(port => port.id === source) && destinations.some(port => port.id === destination);
    const duplicate = valid && configuration.routes.some(route => actualPort(configuration.bridge, route.source) === source &&
        actualPort(configuration.bridge, route.destination) === destination);
    const options = (items, side) => items.map(port => <option key={port.id} value={port.id}>
        {port.id === ENGINE_CLOCK_PORT ? 'TimoxVasio · Clock out'
            : port.id === LINK_CLOCK_PORT ? 'Ableton Link · Link clock'
            : port.id === TIMOX_PORT ? `TimoxVasio · ${side}` : portLabel(port.id)}
    </option>);
    return <fieldset className="midi-new-route">
        <legend>New route</legend>
        <label className="field">Source
            <select value={source} onChange={event => { setSource(event.target.value); setDestination(''); }}>
                <option value="">Choose a source</option>{options(sources, 'From apps')}
            </select>
        </label>
        <label className="field">Destination
            <select value={destination} onChange={event => setDestination(event.target.value)}>
                <option value="">Choose a destination</option>{options(destinations, 'To apps')}
            </select>
        </label>
        <button type="button" disabled={busy || !valid || duplicate}
            aria-haspopup="menu" onClick={() => onOptions(source, destination)}>Route options…</button>
        {duplicate && <p role="status">This route already exists. Select it below to edit its filter.</p>}
    </fieldset>;
}

const mixxxMessages = ['clock', 'start', 'stop'];
const syncMessages = ['clock', 'start', 'continue', 'stop', 'songPosition'];

function ClockOutputs({ initialSource, initialDestination, midi, configuration, reference, engineClock, clockName, busy, error, stale, onSave, onClose }) {
    const [correct, setCorrect] = useState(false);
    const [mixxxTransport, setMixxxTransport] = useState(true);
    const [transport, setTransport] = useState(initialSource === ENGINE_CLOCK_PORT && engineClock?.mode === 'midi-clock');
    const [source, setSource] = useState(initialSource || '');
    const [outputs, setOutputs] = useState(initialDestination ? [initialDestination] : []);
    const ordinary = midi.ports.filter(liveMidiPort);
    const inputs = ordinary.filter(port => port.source && port.open && port.clock?.running);
    const detected = inputs.find(port => port.id === source);
    const linked = source === LINK_CLOCK_PORT;
    const generated = isGeneratedClock(source);
    const external = generated ? !linked && engineClock?.mode === 'midi-clock' : !!detected;
    const manual = !linked && engineClock && (!engineClock.mode || engineClock.mode === 'manual');
    const link = linked || engineClock?.mode === 'link';
    const generator = !!engineClock && engineClock.mode !== 'mixxx-link';
    const mixxx = !linked && isMixxxClock(engineClock?.mode);
    // An engine without startPending sends ticks only in Link mode.
    const autoTransport = generated && (mixxx || linked || (link && engineClock.startPending !== undefined));
    const ready = linked ? !!midi.linkClock : generated ? generator && (mixxx ? reference?.source === 'asio' : link || (reference?.source && reference.source !== 'none'))
        : detected?.clock.bpm > 0;
    const label = port => [...new Set([port.endpointName, port.name].filter(Boolean))].join(' · ');
    const binding = id => configuration.bridge?.ports?.find(item => BRIDGE_PREFIX + item.id === id)?.portId || id;
    const destinations = ordinary.filter(port => port.destination && port.id !== source && !(generated && !linked && port.id === engineClock?.source));
    const conflict = id => configuration.routes.some(route => binding(route.destination) === id &&
        (binding(route.source) === source || (route.enabled !== false && passesClock(route))));
    const selected = destinations.filter(port => outputs.includes(port.id) && !conflict(port.id));
    const save = () => {
        let next = configuration;
        const messages = autoTransport && mixxxTransport ? mixxxMessages :
            external && transport ? syncMessages : ['clock'];
        for (const port of selected) {
            next = withRoute(next, source, port.id);
            const route = next.routes.at(-1);
            next = withUpdatedRoute(next, { ...route, messages, reclock: !generated && correct });
        }
        onSave(next);
    };
    return <Modal label="Detect MIDI clocks" onClose={onClose}>
        <p className="hint">Listening for F8 ticks on shared and already open inputs. Close to end the scan.</p>
        <IncomingClocks shared={midi.ports.filter(isTimoxPort).length > 1} inputs={inputs} stale={stale} />
        <p>{referenceClockLabel(reference)}</p>
        <label className="field">Route ticks from
            <select value={source} onChange={event => { setSource(event.target.value); setOutputs([]); }}>
                <option value="">{inputs.length ? 'Choose a clock' : 'Choose Clock out or wait for ticks…'}</option>
                {inputs.map(port => <option key={port.id} value={port.id}>{label(port)} · {formatBpm(port.clock)} BPM{port.clock.echoSuspected ? ' · Possible echo' : ''}</option>)}
                {source && !generated && !detected && <option value={source} disabled>No recent F8</option>}
                {generator && <option value={ENGINE_CLOCK_PORT}>Clock out · {clockName}</option>}
                {midi.linkClock && <option value={LINK_CLOCK_PORT}>Link clock · independent of Clock out</option>}
            </select>
        </label>
        {generated ? <p className="hint">{manual ? 'Right-click Internal clock to set the tempo and start it.'
            : mixxx ? 'Start ASIO and enable Beat in Mixxx MIDI for light. Clock out starts after two beats.'
            : linked ? 'Link clock follows the Link session whatever Clock out does. It sends 24 ticks per beat while standalone Link is enabled or a peer is connected.'
            : link ? 'Clock out sends 24 ticks per beat while another Link participant is connected.'
            : 'Clock out follows the selected external source while audio is running.'}</p>
            : <p className="hint">Correction smooths F8 timing on the same cable. The source sets the tempo.</p>}
        {detected?.clock.echoSuspected && <p role="alert">Possible clock echo. Check the return path before routing.</p>}
        {(!generated && (!reference?.source || reference.source === 'none')) && <p role="status">Ticks pass through directly until the audio clock starts.</p>}
        <fieldset className="midi-clock-outputs"><legend>Clock destinations</legend>
            {destinations.map(port => <label key={port.id} className="checkbox">
                <input type="checkbox" disabled={!source || conflict(port.id) || busy}
                    checked={selected.includes(port)} onChange={event => setOutputs(event.target.checked ?
                        [...outputs, port.id] : outputs.filter(id => id !== port.id))} />
                {label(port)}{conflict(port.id) && ' · Check existing connection'}
            </label>)}
            {!destinations.length && <p>No MIDI output available.</p>}
        </fieldset>
        {selected.some(isTimoxPort) && <TraktorClockHelp />}
        {!generated && detected && <label className="checkbox"><input type="checkbox" checked={correct}
            onChange={event => setCorrect(event.target.checked)} />Clock correction</label>}
        {autoTransport ? <label className="checkbox"><input type="checkbox" checked={mixxxTransport}
            onChange={event => setMixxxTransport(event.target.checked)} />
            {link ? 'Send Start on the bar and Stop with the Link session (no notes)'
                : 'Send Start on beat lock and Stop when beats or ASIO disappear'}</label>
            : external ? <label className="checkbox"><input type="checkbox" checked={transport} onChange={event => setTransport(event.target.checked)} />
            Include Start, Continue, Stop and Song Position with F8 (no notes)</label>
            : <p className="hint">Adds clock-only routes without changing the engine source. Notes and transport stay on their current routes. Check that no other application sends clock to these outputs.</p>}
        {!generated && <p className="hint">Correction follows the active audio reference. If audio stops, direct connections pass the original ticks through.</p>}
        {error && <p role="alert" className="midi-dialog-error">{error}</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!ready || busy || !selected.length || selected.length !== outputs.length}
                onClick={save}>{linked ? 'Route Link clock' : generated ? 'Route engine clock' : correct ? 'Route corrected clock' : 'Route clock'}</button>
        </div>
    </Modal>;
}

// Same commands for the generator in Link mode and for the independent Link clock.
function LinkTransportItems({ clock, busy, onTransport }) {
    const started = clock.transport === 'start';
    return <>
        <button type="button" role="menuitem" disabled={busy || !clock.running}
            title="Sends Start on the first beat of the next four-beat bar to outputs that allow transport. Other Link apps are not started."
            onClick={() => onTransport('start')}>{started ? 'Restart devices on the next bar' : 'Start devices on the next bar'}</button>
        <button type="button" role="menuitem" disabled={busy || !clock.running || (!started && !clock.startPending)}
            title="Sends Stop to outputs that allow transport. Other Link apps keep playing."
            onClick={() => onTransport('stop')}>Stop devices</button>
    </>;
}

function ClockSourceDialog({ ports, engineClock, current, observations, onSave, onClose }) {
    const [mode, setMode] = useState(isMixxxClock(engineClock?.mode) ? 'mixxx' : engineClock?.mode || 'manual');
    const [publish, setPublish] = useState(engineClock?.mode === 'mixxx-sync');
    const [portId, setPortId] = useState(engineClock?.source || '');
    const [ratio, setRatio] = useState(engineClock?.ratio ?? 1);
    const choices = ports.filter(port => liveMidiPort(port) && port.source);
    const mixxx = mode === 'mixxx-link' || mode === 'mixxx';
    const needsPort = mode === 'midi-clock' || mode === 'link-lead' || mixxx;
    const valid = mode !== 'midi-learn' && (!needsPort || choices.some(port => port.id === portId));
    const mixxxMode = mode === 'mixxx' && publish ? 'mixxx-sync' : mode;
    const source = mixxx || mode === 'link-lead' ? mixxxMode + ':' + portId : needsPort ? portId : mode === 'link' ? 'link' : '';
    const save = () => {
        const scaled = mode === 'midi-clock' ? ratio : 1;
        // Changing only the tempo ratio must not interrupt a running clock.
        if (mode === 'midi-clock' && current?.mode === mode && current.source === portId &&
            current.ratio !== undefined && scaled !== current.ratio)
            return onSave({ ratio: scaled });
        onSave({ source, ...(scaled !== 1 ? { ratio: scaled } : {}) });
    };
    return <Modal label="MIDI clock source" onClose={onClose}>
        <label className="field">Clock source
            <select value={mode} onChange={event => setMode(event.target.value)} autoFocus>
                <option value="link">Ableton Link</option>
                {ports.some(p => p.id === LINK_MIXXX_PORT) && <option value="link-lead">Link Lead · MIDI Clock → Link</option>}
                <option value="midi-clock">External MIDI Clock (F8)</option>
                <option value="mixxx">Mixxx · MIDI for light</option>
                <option value="manual">Internal · manual BPM</option>
                <optgroup label="Compatibility">
                    <option value="mixxx-link">Mixxx MIDI for light → Ableton Link</option>
                    {mode === 'midi-learn' && <option value="midi-learn" disabled>MIDI Learn</option>}
                </optgroup>
            </select>
        </label>
        {needsPort && <label className="field">MIDI input
            <select value={portId} onChange={event => setPortId(event.target.value)}>
                <option value="">Choose an input</option>
                {portId && !valid && <option disabled value={portId}>Input disconnected</option>}
                {choices.map(port => {
                    const clock = portObservation(port, observations).clock;
                    const label = [...new Set([port.endpointName, port.name].filter(Boolean))].join(' · ');
                    return <option key={port.id} value={port.id}>{label}{!mixxx && clock?.running && ' · ' + formatBpm(clock) + ' BPM'}</option>;
                })}
            </select>
        </label>}
        {mode === 'midi-clock' && engineClock?.ratio !== undefined && <><label className="field">Generated tempo
            <select value={ratio} onChange={event => setRatio(Number(event.target.value))}>
                <option value={0.5}>Half · 174 → 87 BPM</option>
                <option value={1}>Same as the source</option>
                <option value={2}>Double · 87 → 174 BPM</option>
            </select></label>
            <p className="hint">F8 always means 1/24 of a quarter note. If the source or the device counts eighth notes or half notes, correct it here. Ticks alone cannot reveal it.</p></>}
        {mode === 'midi-clock' && isTimoxPort({ id: portId, endpointId: portId.split(':').slice(3).join(':') }) && <TraktorClockHelp sending />}
        {mode === 'link-lead' && <p className="hint">Start the source and send 24 F8 ticks per beat. Shares tempo, phase and transport with Link. Use Link clock for hardware outputs. Keep the return path separate.</p>}
        {mode === 'link' && <p className="hint">Link peers share tempo and beat phase over the local network. Enable Link in another app to generate 24 MIDI ticks per beat.
            {engineClock?.startPending !== undefined && ' Devices start on the next bar when an app that shares Start/Stop plays. In Ableton Live, turn on Start Stop Sync in the Link preferences. For other apps, right-click MIDI clock to start devices on the bar.'}</p>}
        {mode === 'manual' && <p className="hint">Start audio, then use Set tempo and Start clock on the Internal clock block.</p>}
        {mode === 'midi-clock' && <p className="hint">The generator stays on the source ticks after Start or Continue. Avoid a second direct F8 route.</p>}
        {mode === 'mixxx' && <>
            <p className="hint">Enable Beat in Mixxx MIDI for light and start ASIO. Note 50 at velocity 100 indicates a beat, without identifying the sender. Two beats set the tempo. Clock out sends 24 F8 ticks per beat. Start follows the second beat. Stop follows 1.5 beats of silence. Beat does not identify a bar or song position.</p>
            <label className="checkbox"><input type="checkbox" checked={publish} onChange={event => setPublish(event.target.checked)} />
                Also share tempo and beat phase with Ableton Link</label>
        </>}
        {mode === 'mixxx-link' && <p className="hint">Enable Beat and BPM in Mixxx MIDI for light. Notes 50 and 52 set the Link beat and tempo. Clock out is off. For F8 ticks choose External MIDI Clock.</p>}
        {needsPort && !choices.length && <p className="hint">No MIDI input available.</p>}
        <p className="hint">Changing the source keeps existing routes. Use Detect MIDI clocks to choose destinations. Avoid sending two clocks to one output.</p>
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid} onClick={save}>Save</button>
        </div>
    </Modal>;
}

function MidiLearnDialog({ api, engineClock, ports, onChanged, onClose }) {
    const [slot, setSlot] = useState('beat');
    const sourcePorts = ports.filter(port => liveMidiPort(port) && port.source);
    const [port, setPort] = useState(sourcePorts[0]?.id || '');
    const [state, setState] = useState(engineClock || {});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const signal = state.learnedSignals?.[slot];
    useEffect(() => { setState(engineClock || {}); }, [engineClock]);
    const request = async action => {
        setBusy(true);
        setError('');
        try {
            const next = await api.learnMidiClock({ slot, action, ...(action === 'begin' ? { port } : {}) });
            setState(next.engineClock || {});
            onChanged(next);
        } catch (requestError) {
            setError(requestError?.message || 'MIDI Learn could not open this port.');
        } finally { setBusy(false); }
    };
    return <Modal label="MIDI Learn clock" onClose={onClose}>
        <p className="hint">Learn one signal at a time. Beat, Start and Stop are required; Continue is optional.</p>
        <label className="field">Signal to learn
            <select value={slot} onChange={event => setSlot(event.target.value)} disabled={busy || !!state.learningSlot}>
                <option value="beat">Beat</option><option value="start">Start</option>
                <option value="stop">Stop</option><option value="continue">Continue (optional)</option>
            </select>
        </label>
        <label className="field">Source port
            <select value={port} onChange={event => setPort(event.target.value)} disabled={busy || !!state.learningSlot}>
                <option value="">Select a MIDI source</option>
                {sourcePorts.map(item => <option key={item.id} value={item.id}>{item.name} · {item.endpointName || item.endpointId}</option>)}
            </select>
        </label>
        <p className="midi-learn-state">{state.learningSlot ? `Waiting for ${state.learningSlot}…`
            : signal ? `Captured on ${signal.port} · status 0x${Number(signal.status).toString(16).toUpperCase()}`
                : 'No signal learned yet.'}</p>
        {error && <p className="midi-dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
            <button type="button" onClick={() => request('cancel')} disabled={busy || !state.learningSlot}>Cancel learn</button>
            <button type="button" onClick={() => request('begin')} disabled={busy || !!state.learningSlot || !port}>Learn signal</button>
            <button type="button" className="primary" onClick={() => request('commit')} disabled={busy || !signal || !state.learningSlot}>Keep signal</button>
        </div>
    </Modal>;
}

const monitorPackets = (port, sent) => sent ? port?.recentSentMessages : port?.recentMessages;

function MidiMonitor({ current, capture, port, visible }) {
    const { sent } = port;
    const [timing, setTiming] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [showRaw, setShowRaw] = useState(false);
    const [groupRepeats, setGroupRepeats] = useState(false);
    const [query, change] = useState('all');
    const allRows = useMemo(() => visible ? midiMonitorRows(capture?.packets || [], 0, groupRepeats) : [], [capture, groupRepeats, visible]);
    if (!visible) return null;
    const { rows, error } = filterMidi(allRows.map(row => ({ ...row, port })), query);
    const displayed = expanded ? rows : rows.slice(0, 64);
    return <>
        <TraceFilter label={(sent ? 'SEND ' : 'IN ') + port.name} query={query} change={change}
            count={rows.length} total={allRows.length} error={error} />
        <TraceActions port={port} rows={displayed} capture={capture} />
        <details><summary>Display &amp; statistics</summary>
        {sent && <p className="hint">{current.sent || 0} accepted · {current.refused || 0} refused since startup.
            Windows accepts sends without confirming device reception.</p>}
        <p className="hint">{capture?.received || 0} packets captured · {capture?.packets.length || 0} retained · newest first</p>
        {capture?.restarted && <p className="hint">Port sequence restarted. Showing the new capture.</p>}
        {capture?.missed > 0 && <p className="midi-dialog-error" role="status">{capture.missed} packets missed between reads by the monitor. Routing loss unknown.</p>}
        {timing && sent && <p className="hint">Host time in ns at submission or requested scheduled time.</p>}
        {timing && !sent && <p className="hint">Event time in ns from Windows MIDI Services or local arrival. Audio frames share a timeline within one clock generation. Groups show the latest time.</p>}
        <div className="patchbay-toolbar-actions" role="group" aria-label="MIDI monitor display">
            <label className="checkbox"><input type="checkbox" checked={groupRepeats}
                onChange={event => setGroupRepeats(event.target.checked)} />Group repeated messages</label>
            <label className="checkbox"><input type="checkbox" checked={timing}
                onChange={event => setTiming(event.target.checked)} />Show timing</label>
            {rows.length > 64 && <button type="button" onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Show latest 64 rows' : 'Show all retained rows'}</button>}
            <label className="checkbox"><input type="checkbox" checked={showRaw}
                onChange={event => setShowRaw(event.target.checked)} />Show raw UMP</label>
        </div>
        </details>
        {current.error && <p className="midi-dialog-error" role="alert">{current.error}</p>}
        {!rows.length ? <p className="hint" role="status">{allRows.length ? 'No matching messages.' : current.open === false
            ? 'The engine has not opened this MIDI port.' : sent ? 'No sends accepted for this destination yet.' : 'No MIDI messages received by this monitor yet.'}</p> :
            <div className="midi-monitor">
                <table className="midi-monitor-table" aria-label={sent ? 'Sent MIDI messages' : 'Received MIDI messages'}>
                    <thead><tr><th scope="col">Time</th><th scope="col">Message</th><th scope="col">Channel</th>
                        <th scope="col">Data</th>{showRaw && <th scope="col">Raw UMP</th>}</tr></thead>
                    <tbody>{displayed.map(row => <React.Fragment key={row.sequence}><tr>
                        <td><time>{new Date(row.latest).toLocaleTimeString(undefined, {
                            hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3
                        })}</time></td>
                        <th scope="row">{row.type}{row.count > 1 && ` ×${row.count}`}</th>
                        <td>{row.channel ?? '—'}</td>
                        <td>{row.detail || '—'}</td>
                        {showRaw && <td><code>{formatMidiWords(row.words)}</code></td>}
                    </tr>
                    {timing && <tr><td className="midi-packet-timing" colSpan={showRaw ? 5 : 4}>
                        {row.eventNs == null ? 'Timestamp unavailable' : `${row.eventNs} ns · ${row.timestampSource}`}
                        {!sent && (row.frame == null ? ' · No audio reference' : ` · Frame ${row.frame} · Generation ${row.generation}`)}
                    </td></tr>}
                    </React.Fragment>)}</tbody>
                </table>
            </div>}
    </>;
}

export default function MidiWorkspace({ active = true, embedded, ...props }) {
    const [monitoring, setMonitoring] = useState(false);
    if (!active && !monitoring) return null;
    const graph = <ReactFlowProvider><MidiGraph {...props} active={active} onMonitoring={setMonitoring} /></ReactFlowProvider>;
    return embedded ? <main className="main-content" hidden={!active}>{graph}</main> : graph;
}

function MidiGraph({ traktorClients, active, onSession, onMonitoring, api = getMidiClient(), onDiagnostics,
    storage = typeof window !== 'undefined' ? window.localStorage : undefined, now: fixedNow }) {
    const [midi, setMidi] = useState(null);
    const [error, setError] = useState('');
    const { canEdit } = useEditAccess();
    const [working, setBusy] = useState(false);
    const busy = working || !canEdit;
    const [observations, setObservations] = useState({});
    const [live, setLive] = useState({});  // engineClock and referenceClock from supervision events
    const [preferences, setPreferences] = useState(() => {
        const saved = readMidiGraphPreferences(storage);
        return { ...saved, placed: saved.placed || [] };
    });
    const [layout, setLayout] = useState(() => readMidiGraphPreferences(storage).placed ? loadLayout(storage) : {});
    const [layoutRevision, setLayoutRevision] = useState(0);
    const [tick, setTick] = useState(() => Date.now());
    const [menu, setMenu] = useState(null);
    const [view, setView] = useState('overview');
    const [directLink, setDirectLink] = useState(() => readDirectLink(storage));
    const [expected, setExpected] = useState(() => readExpectations(storage));
    const sessionView = view === 'session';
    const overview = view === 'overview';
    const showPaths = view === 'paths';
    const clockView = view === 'clock';
    const [dialog, setDialog] = useState(null);
    const [monitorPorts, setMonitorPorts] = useState([]);
    const trace = useConversation(api, monitorPorts);
    const feed = trace.feed;
    const [conversation, setConversation] = useState(false);
    const [folded, setFolded] = useState([]);
    const graphRef = useRef(null);
    const openTrace = () => {
        setMonitorOpen(true);
        setConversation(true);
        graphRef.current?.querySelector('aside')?.scrollTo?.(0, 0);
    };
    const groups = new Map();
    for (const port of monitorPorts) {
        if (!groups.has(port.device)) groups.set(port.device, []);
        groups.get(port.device).push(port);
    }
    const history = useRef(new Map());
    const [captures, setCaptures] = useState(history.current);
    const [monitorOpen, setMonitorOpen] = useState(false);
    const [selected, setSelected] = useState(null);
    const [width, setWidth] = useState(() => {
        try {
            const saved = Number(storage?.getItem('midi.monitor.percent'));
            return saved >= 20 && saved <= 85 ? saved : null;
        } catch { return null; }
    });
    useEffect(() => {
        try { storage?.setItem('midi.monitor.percent', String(width ?? '')); } catch { /* optional preference */ }
    }, [width, storage]);
    useEffect(() => { onMonitoring(monitorPorts.length > 0); }, [monitorPorts.length, onMonitoring]);
    useEffect(() => {
        if (!active) { setMenu(null); setDialog(null); }
    }, [active]);
    const reveal = (key, device) => {
        setConversation(false);
        const group = device || monitorPorts.find(port => port.key === key)?.device;
        setFolded(list => list.filter(id => id !== group));
        setMonitorOpen(true);
        setSelected({ key });
    };
    useEffect(() => {
        if (!active || !monitorOpen || conversation || !selected) return;
        const trace = graphRef.current?.querySelector('[data-selected-monitor]');
        trace?.focus({ preventScroll: true });
        const panel = trace?.closest('aside');
        if (panel) panel.scrollTop += trace.getBoundingClientRect().top - panel.getBoundingClientRect().top
            - panel.querySelector('.trace-tabs').offsetHeight;
    }, [active, selected, monitorOpen, conversation]);
    const menuRef = useRef(null);
    const menuTrigger = useRef(null);
    const scanning = dialog?.kind === 'clock-outputs';
    const scanKey = scanning ? JSON.stringify((midi?.ports || []).filter(port => port.source &&
        liveMidiPort(port) && (port.supportsMultiClient || port.open)).map(port => port.id).sort()) : '';
    const [instance, setInstance] = useState('');
    const revision = useRef(0);
    const dialogOpen = !!dialog;
    useEffect(() => {
        if (!dialogOpen) return;
        const trigger = menuTrigger.current, graph = graphRef.current;
        return () => (trigger?.isConnected ? trigger : graph)?.focus();
    }, [dialogOpen]);
    const { fitView, zoomIn, zoomOut, getNodes } = useReactFlow();
    useCableLabelLayout(graphRef, getNodes);
    const now = fixedNow ?? Date.now();

    const [readError, setReadError] = useState('');
    const refresh = React.useCallback(async () => {
        if (!api?.getMidi) { setError('Launch the application to reach the MIDI patchbay.'); return; }
        const before = revision.current;
        try {
            const next = await api.getMidi();
            if (before === revision.current) { setMidi(next); setReadError(''); }
        }
        catch (failure) { if (before === revision.current) setReadError(failure.message || 'The MIDI patchbay is unavailable'); }
    }, [api]);

    useEffect(() => { refresh(); }, [refresh]);
    // Keep collecting in other views without redrawing the graph on every MIDI batch.
    const foreground = useRef(active);
    const backgroundSnapshot = useRef(null);
    React.useLayoutEffect(() => {
        foreground.current = active;
        if (active && backgroundSnapshot.current) {
            setMidi(backgroundSnapshot.current);
            setLive({});
            setCaptures(history.current);
            backgroundSnapshot.current = null;
        }
    }, [active]);
    const receive = React.useCallback(next => {
        if (monitorPorts.length) {
            const updated = new Map();
            for (const port of monitorPorts) {
                const previous = history.current.get(port) || { cursor: port.baseline,
                    received: 0, missed: 0, packets: [] };
                const source = next.ports?.find(item => item.id === port.id);
                updated.set(port, captureMidi(previous, monitorPackets(source, port.sent)));
            }
            feed(history.current, updated);
            history.current = updated;
            if (foreground.current) setCaptures(updated);
        }
        if (foreground.current) {
            setMidi(next);
            // A new complete snapshot supersedes older supervision samples.
            if (next.engineClock || next.linkClock) setLive({});
        }
        else backgroundSnapshot.current = next;
        setReadError('');
    }, [monitorPorts, feed]);
    const receiver = useRef(receive);
    useEffect(() => { receiver.current = receive; }, [receive]);
    useEffect(() => api?.watchMidi?.('map', false, next => {
        ++revision.current;
        if (next.streamInstance) setInstance(next.streamInstance);
        receiver.current(next);
    },
        failure => setReadError(failure.message)), [api]);

    // Opening or closing a monitor changes which endpoints the backend needs.
    // Only a new module instance or a changed set of eligible inputs needs a resubscription.
    const monitored = useRef(false);
    useEffect(() => {
        if (!api?.observeMidi) return undefined;
        const after = Object.fromEntries(monitorPorts.map(port => [port.key,
            history.current.get(port)?.cursor ?? port.baseline]));
        const scanIds = scanKey ? JSON.parse(scanKey) : [];
        const ids = [...new Set([...Object.keys(after), ...scanIds])];
        if (!ids.length && !monitored.current) return undefined;
        monitored.current = !!ids.length;
        let cancelled = false;
        const before = revision.current;
        const request = monitorPorts.length ? api.observeMidi(ids, after) : api.observeMidi(ids);
        request.then(next => { if (!cancelled && before === revision.current) receive(next); },
            e => { if (!cancelled) setReadError(e.message); });
        return () => { cancelled = true; };
    }, [api, monitorPorts, scanKey, instance, receive]);
    useEffect(() => () => {
        if (monitored.current) api?.observeMidi?.([]).catch(() => {});
    }, [api]);
    useEffect(() => {
        if (!active || !api?.subscribeEvents) return undefined;
        return api.subscribeEvents(message => {
            if (message.event === 'supervision.observations' && message.payload?.midi) {
                setObservations(observationsByPort(message.payload.midi));
                setLive({ engineClock: message.payload.midi.engineClock, linkClock: message.payload.midi.linkClock, referenceClock: message.payload.midi.referenceClock });
            }
        });
    }, [api, active]);
    useEffect(() => {
        if (fixedNow != null) return undefined;
        let deadline = Infinity;
        for (const port of midi?.ports || []) {
            const last = portObservation(port, observations).activity?.lastUnixMs;
            const beat = port.clock?.lastLightBeatUnixMs;
            if (last > 0 && last <= now && now <= last + ACTIVITY_WINDOW_MS)
                deadline = Math.min(deadline, last + ACTIVITY_WINDOW_MS + 1);
            if (beat > 0 && beat <= now && now <= beat + 3500)
                deadline = Math.min(deadline, beat + 3501);
        }
        if (!Number.isFinite(deadline)) return undefined;
        const timer = window.setTimeout(() => setTick(Date.now()), Math.max(1, deadline - Date.now()));
        return () => window.clearTimeout(timer);
    }, [fixedNow, midi, observations, now, tick]);
    useEffect(() => saveLayout(storage, layout), [storage, layout]);
    useEffect(() => saveMidiGraphPreferences(storage, preferences), [storage, preferences]);
    useEffect(() => {
        if (!menu) return undefined;
        menuRef.current?.querySelector('button:not(:disabled)')?.focus();
        const dismiss = event => {
            if (event.type === 'pointerdown' && menuRef.current?.contains(event.target)) return;
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            setMenu(null);
            if (event.type === 'keydown') menuTrigger.current?.focus();
        };
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('keydown', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('keydown', dismiss);
        };
    }, [menu]);

    const configuration = useMemo(() => midi?.configuration || emptyConfiguration(), [midi?.configuration]);
    const supportsRouteActions = midi?.supportsRouteActions === true;
    const apply = async next => {
        if (!supportsRouteActions && next.routes?.some(route => route.action)) {
            setError('Update the MIDI module to use route actions.');
            return false;
        }
        if (!api?.replaceMidiConfiguration) return false;
        // A new F8 sender must not silently double a clock already wired to this port.
        const existing = new Set(configuration.routes.filter(r => r.enabled !== false && passesClock(r)).map(r => r.id));
        const owners = new Map();
        for (const route of next.routes) {
            if (route.source === LINK_MIXXX_PORT || route.enabled === false || !passesClock(route)) continue;
            const destination = actualPort(next.bridge, route.destination);
            const other = owners.get(destination);
            if (other && (!existing.has(other.id) || !existing.has(route.id))) {
                setError(portLabel(destination) + ' already has a clock. Right-click its cable to change correction.');
                return false;
            }
            owners.set(destination, route);
        }
        setBusy(true);
        try {
            setMidi(await api.replaceMidiConfiguration(next));
            setLive({});
            setError('');
            return true;
        }
        catch (failure) { setError(failure.message || 'The MIDI configuration was not applied'); }
        finally { setBusy(false); }
        return false;
    };

    const engineClock = useMemo(() => live.engineClock ? { ...midi?.engineClock, ...live.engineClock } : midi?.engineClock, [live.engineClock, midi]);
    // The independent Link clock. Absent in engines without it.
    const linkOut = live.linkClock || midi?.linkClock;
    const session = useLinkSession(engineClock, linkOut, !!readError || !midi?.available, active && !!midi, fixedNow);
    const learnedClock = engineClock?.mode === 'midi-learn';
    const linkClock = engineClock?.mode === 'link' || engineClock?.mode === 'mixxx-link';
    const mixxxClock = isMixxxClock(engineClock?.mode);
    const lead = engineClock?.mode === 'link-lead';
    const externalTransport = lead || mixxxClock || engineClock?.mode === 'midi-clock' || learnedClock || linkClock;
    const referenceClock = live.referenceClock || midi?.referenceClock;
    const setClock = async settings => {
        if (!api?.setMidiClock) return;
        setBusy(true);
        try {
            setMidi(await api.setMidiClock(settings));
            setLive({});
            setError('');
        }
        catch (failure) { setError(failure.message || 'The engine clock was not changed'); }
        finally { setBusy(false); }
    };

    const bridge = configuration.bridge || { enabled: false, ports: [] };
    const separateClock = !!engineClock;
    const graphNodes = useMemo(() => midiMap(midi?.ports || []).map(node =>
        separateClock && node.kind === 'router' ? { ...node, ports: node.ports.filter(port => port.id !== ENGINE_CLOCK_PORT) } : node
    ), [midi, separateClock]);
    const clockNode = { id: CLOCK_NODE, kind: 'engineClock', label: externalTransport ? 'MIDI clock' : 'Internal clock', ports: [] };
    const multiGroup = new Set(graphNodes.filter(node =>
        node.shared || new Set(node.ports.map(port => port.portRef.group).filter(Boolean)).size > 1).flatMap(node => node.ports.map(port => port.id)));
    const visibleNodes = useMemo(() => graphNodes.filter(node =>
        node.kind === 'router' || preferences.placed.includes(node.id)), [graphNodes, preferences.placed]);
    const portOwner = new Map(visibleNodes.flatMap(node => node.ports.map(port => [port.id, node])));
    const linkNode = { id: LINK_NODE, kind: 'linkClock', label: 'Link clock', ports: [] };
    if (linkOut) portOwner.set(LINK_CLOCK_PORT, linkNode);
    if (linkOut) portOwner.set(LINK_MIXXX_PORT, linkNode);
    const showClock = !!engineClock;
    if (showClock) portOwner.set(ENGINE_CLOCK_PORT, clockNode);
    const portById = new Map((midi?.ports || []).map(port => [port.id, port]));
    const portLabel = id => {
        if (id === LINK_CLOCK_PORT) return 'Link clock';
        if (id === LINK_MIXXX_PORT) return 'Link to Mixxx';
        const port = portById.get(actualPort(bridge, id));
        return [...new Set([port?.endpointName, multiGroup.has(port?.id) && port.group && `Group ${port.group}`, port?.name].filter(Boolean))].join(' · ') || 'Disconnected device';
    };
    const statusById = routeStatusById(midi);
    const routes = configuration.routes.map(route => ({ ...route, source: actualPort(bridge, route.source),
        destination: actualPort(bridge, route.destination), synchronized: route.destination.startsWith(BRIDGE_PREFIX) }));
    const masterPortId = learnedClock ? configuration.engineClock?.learn?.beat?.port ?? engineClock.learnedSignals?.beat?.port
        : engineClock?.source;
    const clockInputs = (midi?.ports || []).filter(port => port.source && liveMidiPort(port) &&
        portObservation(port, observations).clock?.running);
    const clockName = lead ? 'Link Lead · ' + portLabel(masterPortId) : mixxxClock ? 'Mixxx · ' + portLabel(masterPortId)
        : engineClock?.mode === 'link' ? 'Ableton Link' : engineClock?.mode === 'mixxx-link' ? 'Mixxx → Link'
        : learnedClock ? 'MIDI Learn · ' + portLabel(masterPortId)
        : externalTransport ? 'MIDI · ' + portLabel(masterPortId) : 'Internal';
    const paths = new Map();
    const clockOutputs = new Set();
    const conflicts = new Set();
    for (const route of routes) {
        if (route.source === LINK_MIXXX_PORT || route.enabled === false || !passesClock(route)) continue;
        if (!paths.has(route.source)) paths.set(route.source, []);
        const active = statusById[route.id]?.active;
        const output = route.destination === TIMOX_PORT ? 'TimoxVasio · To apps' : portLabel(route.destination);
        if (clockOutputs.has(route.destination)) conflicts.add(output);
        clockOutputs.add(route.destination);
        const incomplete = route.restartTicks || route.source === LINK_CLOCK_PORT || (route.source === ENGINE_CLOCK_PORT &&
            (mixxxClock || (engineClock?.mode === 'link' && engineClock.startPending !== undefined)))
            ? ['start', 'stop'].some(id => selectedMidiMessages(route.messages).has(id) === (route.action === 'deny'))
            : (route.source !== ENGINE_CLOCK_PORT || engineClock?.mode === 'midi-clock') && !passesTransport(route);
        paths.get(route.source).push(output + (incomplete ? ' · transport filtered' : '') + (active === false ? ' (inactive)' : active ? '' : ' (configured)'));
    }
    // Describe the routed input separately from the independent generator.
    const livePaths = routes.flatMap(route => {
        if (route.source === LINK_MIXXX_PORT || !passesClock(route) || route.enabled === false || statusById[route.id]?.active === false) return [];
        const generated = route.source === ENGINE_CLOCK_PORT;
        const port = portById.get(route.source);
        const clock = route.source === LINK_CLOCK_PORT ? linkOut : generated ? engineClock : port && portObservation(port, observations).clock;
        if (!clock?.running || clock.waitingForReferenceClock || (generated && engineClock.mode === 'mixxx-link')) return [];
        const source = generated ? clockName : route.source === TIMOX_PORT ? 'From apps' : portLabel(route.source);
        const bpm = generated && engineClock.mode === 'midi-clock' && !engineClock.locked ? 'Measuring tempo' : formatBpm(clock) + ' BPM';
        const destination = route.destination === TIMOX_PORT ? 'To apps' : portLabel(route.destination);
        return [source + ' · ' + bpm + ' → ' + destination];
    });
    const clockSummary = readError ? 'Status unavailable'
        : lead ? portLabel(masterPortId) + ' → Link · ' + (engineClock.locked ? formatBpm(linkOut) + ' BPM' : 'Waiting for Start and F8')
        : livePaths.length === 1 ? livePaths[0]
        : livePaths.length ? livePaths.length + ' clock paths with signal'
        : clockInputs.length ? clockInputs.length + ' incoming · no active clock path' : 'No active clock path';
    const usageByPort = new Map((midi?.ports || []).filter(liveMidiPort).map(port => [port.id,
        midiPortUsageTags(port, { ...midi, configuration: { ...configuration, routes }, engineClock }, monitorPorts.map(item => item.key))]));
    const occupied = visibleNodes.map(node => layout[node.id]).filter(Boolean);
    const positionFor = (node, index) => {
        if (layout[node.id]) return layout[node.id];
        const destination = routes.some(route => portOwner.get(route.destination) === node);
        const source = routes.some(route => portOwner.get(route.source) === node);
        const right = (destination && !source) || (!source && index > 0 && node.kind === 'device');
        const position = { x: right ? 780 : index === 0 && !engineClock && !source && !destination ? 400 : 20, y: 20 };
        while (occupied.some(point => Math.abs(point.x - position.x) < 340 && Math.abs(point.y - position.y) < 270))
            position.y += 280;
        occupied.push(position);
        return position;
    };
    let flowNodes = clockView ? [] : visibleNodes.map((node, index) => ({
        id: node.id, type: 'midi', ariaLabel: `MIDI device ${node.label}`,
        position: positionFor(node, index),
        data: { model: node, render: () => <MidiEndpointNode node={node} engineClock={engineClock} clockName={clockName}
            observations={observations} stale={!!readError} now={now} usageByPort={usageByPort} onReveal={reveal} selectedMonitor={monitorOpen && !conversation && selected?.key} roleOverride={preferences.blocks[node.id]?.role}
            tint={midiPalette(node.kind, preferences.blocks[node.id]?.palette).cable} /> }
    }));
    const reference = engineClock?.mode === 'midi-clock' ? portById.get(masterPortId) : null;
    const input = reference && portObservation(reference, observations).clock;
    const candidate = reference && !readError && midiClockApps(reference, input, multiGroup.has(reference.id)).candidate;
    const name = reference?.id === TIMOX_PORT ? (candidate ? 'Likely ' + candidate + ' · ' : '') + 'From apps' : clockName;
    const measurePaths = midi ? clockPaths({ ...midi, engineClock: engineClock || {}, configuration }).filter(path =>
        path.source !== LINK_CLOCK_PORT && (!path.generated || reference) && statusById[path.id]?.active !== false) : [];
    const generatedPaths = measurePaths.filter(path => path.generated);
    const measuredRoute = dialog?.routeId ? measurePaths.filter(path => path.id === dialog.routeId) : generatedPaths;
    const feedback = reference && routes.some(out => out.enabled !== false && out.source === ENGINE_CLOCK_PORT &&
        passesClock(out) && (out.destination === masterPortId || routes.some(back => back.enabled !== false &&
            back.source === out.destination && back.destination === masterPortId && passesClock(back))));
    const generator = showClock && (!lead || routes.some(r => r.source === ENGINE_CLOCK_PORT)) && { id: CLOCK_NODE, type: 'midi', ariaLabel: clockNode.label,
        data: { model: clockNode, render: () => <MidiClockNode clock={engineClock} input={input} name={name}
            stale={!!readError} destinations={paths.get(ENGINE_CLOCK_PORT) || []} /> } };
    const linkBlock = linkOut && { id: LINK_NODE, type: 'midi', ariaLabel: 'Link clock',
        data: { model: linkNode, render: () => <MidiLinkNode clock={linkOut} enhanced={portById.has(LINK_MIXXX_PORT)} lead={lead && portLabel(masterPortId)} stale={!!readError} destinations={paths.get(LINK_CLOCK_PORT) || []} /> } };
    const clockGraph = clockView && makeMidiClockView({ linkClock: linkOut, linkBlock, routes, portById, portLabel, statusById, observations, engineClock,
        reference: ['midi-clock', 'link-lead', 'midi-learn'].includes(engineClock?.mode) || mixxxClock || engineClock?.mode === 'mixxx-link'
            ? portById.get(masterPortId) : null,
        clockTargets: visibleNodes.flatMap(node => node.ports).filter(port => port.side === 'destination' && liveMidiPort(port.portRef)).map(port => port.id),
        clockInputs, generator, shared: (midi?.ports || []).filter(isTimoxPort).length > 1, stale: !!readError,
        cables: preferences.cables, layout });
    if (clockGraph) flowNodes = clockGraph.nodes;
    // The map shows notes, controllers and other messages. Synchronization has its own view.
    const mapRoutes = routes.filter(route => !isGeneratedClock(route.source) && (passesPerformance(route) ||
        !isClockRoute(route, portById.has(route.source) ? portObservation(portById.get(route.source), observations).clock : null)));
    const cables = clockGraph ? clockGraph.edges : makeMidiGraphEdges({ routes: mapRoutes, portOwner, portById, portLabel, statusById,
        observations, now, blocks: preferences.blocks, cables: preferences.cables });
    const transforms = new Map(routes.filter(route => clockView && route.restartTicks).map(route => ['route:' + route.id, route]));
    const flowEdges = cables.flatMap(edge => {
        const route = transforms.get(edge.id);
        if (!route) return [edge];
        const from = flowNodes.find(node => node.id === edge.source);
        const to = flowNodes.find(node => node.id === edge.target);
        if (!from || !to) return [edge];
        const id = 'restart:' + route.id;
        const slot = { x: (from.position.x + to.position.x) / 2, y: (from.position.y + to.position.y) / 2 };
        while (flowNodes.some(({ position }) => Math.abs(position.x - slot.x) < 340 && Math.abs(position.y - slot.y) < 220))
            slot.y += 230;
        flowNodes.push({ id, type: 'midi', ariaLabel: 'Pattern restart every ' + route.restartTicks + ' ticks',
            position: layout[id] || slot, data: { render: () => <PatternNode route={route} /> } });
        return [{ ...edge, target: id, targetHandle: 'restart-in' },
            { ...edge, id, source: id, sourceHandle: 'restart-out', ariaLabel: 'Pattern restart · ' + edge.ariaLabel,
                data: { ...edge.data, label: '' } }];
    });
    if (monitorPorts.length && !clockView) addTraceBlock(flowNodes, flowEdges, portOwner, layout, trace, openTrace);
    const endpoints = graphNodes.filter(node => node.kind === 'device').map(node => ({ id: node.id, label: node.label,
        visible: preferences.placed.includes(node.id) }));
    const toggleEndpoint = (id, checked) => {
        setPreferences(current => ({ ...current,
            placed: checked ? [...new Set([...current.placed, id])] : current.placed.filter(value => value !== id) }));
        if (checked && !layout[id]) {
            const occupied = flowNodes.map(node => node.position);
            const taken = pos => occupied.some(point => Math.abs(point.x - pos.x) < 340 && Math.abs(point.y - pos.y) < 270);
            const ids = new Set(graphNodes.find(node => node.id === id)?.ports.map(port => port.id));
            const preferRight = routes.filter(route => ids.has(route.destination)).length >
                routes.filter(route => ids.has(route.source)).length;
            let slot = 0, position;
            do {
                position = { x: (slot % 2 === 0) === preferRight ? 780 : 20, y: 20 + Math.floor(slot / 2) * 280 };
                slot++;
            } while (taken(position));
            setLayout(current => ({ ...current, [id]: position }));
        }
    };
    const layoutKey = id => clockView && id === CLOCK_NODE ? 'clock:' + id : id;
    const autoArrange = () => {
        const measured = new Map(getNodes().map(node => [node.id, node.measured]));
        const arranged = arrangePatchbayNodes(flowNodes.map(node => ({
            ...node, measured: measured.get(node.id) || { width: readThemeNumber('--length-320') },
        })), flowEdges, { followSignal: true });
        setLayout(current => ({ ...current, ...Object.fromEntries(arranged.map(node => [layoutKey(node.id), node.position])) }));
        setLayoutRevision(current => current + 1);
    };
    const saveProfile = name => {
        const positions = Object.fromEntries(getNodes().map(({ id, position }) => [layoutKey(id), position]));
        setPreferences(current => ({ ...current, profiles: [
            ...current.profiles.filter(profile => profile.name.toLowerCase() !== name.toLowerCase()),
            { name, placed: current.placed, layout: { ...layout, ...positions },
                blocks: current.blocks, cables: current.cables },
        ] }));
    };
    const loadProfile = name => {
        const profile = preferences.profiles.find(item => item.name === name);
        if (!profile) return;
        setPreferences(current => ({ ...current, placed: profile.placed,
            blocks: profile.blocks || {}, cables: profile.cables || {} }));
        setLayout(profile.layout);
        setLayoutRevision(current => current + 1);
        setDialog(null);
    };

    const isValidConnection = connection => {
        if (!connection.sourceHandle?.startsWith('out:')) return false;
        const source = connection.sourceHandle.slice(4);
        if (connection.targetHandle === CLOCK_INPUT || connection.targetHandle === LINK_INPUT) {
            const port = portById.get(source);
            return !!engineClock && !!port?.source && liveMidiPort(port);
        }
        return connection.targetHandle?.startsWith('in:') && validMidiRoute(source, connection.targetHandle.slice(3));
    };
    const openConnectionMenu = options => {
        setDialog(null);
        const bounds = graphRef.current.getBoundingClientRect();
        menuTrigger.current = graphRef.current;
        setMenu({ ...options, x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
    };
    const openRouteMenu = (source, destination) => {
        if (busy) return;
        const next = connectEndpoints(configuration, source, destination, portById);
        if (next === configuration) {
            const existing = routes.find(route => route.source === source && route.destination === destination);
            if (existing) openConnectionMenu({ kind: 'edge', id: 'route:' + existing.id });
            return;
        }
        openConnectionMenu({ kind: 'new-route', route: next.routes.at(-1), next });
    };

    const onConnect = connection => {
        if (busy || !isValidConnection(connection)) return;
        const source = connection.sourceHandle.slice(4);
        if (connection.targetHandle === LINK_INPUT) return openConnectionMenu({
            kind: 'clock-route', label: portLabel(source) + ' → Link',
            action: 'Use as Link Lead…', dialog: { kind: 'clock-source', portId: source, lead: true }
        });
        if (connection.targetHandle === CLOCK_INPUT) return openConnectionMenu({
            kind: 'clock-route', label: (source === TIMOX_PORT ? 'From apps' : portLabel(source)) + ' → Clock in',
            action: 'Use as clock source…', dialog: { kind: 'clock-source', portId: source }
        });
        const destination = connection.targetHandle.slice(3);
        if (engineClock && source === ENGINE_CLOCK_PORT) {
            if (destination === masterPortId || clockOutputs.has(destination) || engineClock.mode === 'mixxx-link')
                return setError('Check the clock source and existing F8 routes before connecting this output.');
            return openConnectionMenu({
                kind: 'clock-route', label: 'Clock out → ' + portLabel(destination),
                action: 'Route clock to device…', dialog: { kind: 'clock-outputs', generated: true, destination }
            });
        }
        if (source === LINK_MIXXX_PORT) return openRouteMenu(source, destination);
        if (source === LINK_CLOCK_PORT) {
            if (clockOutputs.has(destination)) return setError('This output already receives a clock. Remove that route first.');
            return openConnectionMenu({
                kind: 'clock-route', label: 'Link clock → ' + portLabel(destination),
                action: 'Route clock to device…', dialog: { kind: 'clock-outputs', source, destination }
            });
        }
        if (clockView) return openConnectionMenu({
            kind: 'clock-route', label: portLabel(source) + ' → ' + portLabel(destination),
            action: 'Route clock to device…', dialog: { kind: 'clock-outputs', source, destination }
        });
        openRouteMenu(source, destination);
    };

    // The menu is fixed-positioned, like the audio patchbay menu.
    const openMenu = (event, kind, id) => {
        if (id?.startsWith('restart:')) {
            kind = 'edge';
            id = 'route:' + id.slice(8);
        }
        menuTrigger.current = event.target?.closest('[tabindex]') || graphRef.current;
        const bounds = menuTrigger.current?.getBoundingClientRect();
        setMenu({ kind, id, x: event.clientX ?? bounds?.left ?? 0, y: event.clientY ?? bounds?.top ?? 0 });
    };
    const openRuleMenu = (event, route) => {
        event.preventDefault();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        setDialog(null);
        openMenu({ clientX: left, clientY: bottom }, 'edge', `route:${route.id}`);
        if ((showPaths || overview) && !dialog) menuTrigger.current = event.currentTarget;
    };
    const menuAction = action => { setMenu(null); action(); };
    const contextNode = menu?.id === CLOCK_NODE ? { ...clockNode, kind: 'router' } : menu?.id === LINK_NODE ? linkNode : menu?.kind !== 'node' ? null
        : clockViewPort(menu.id) ? graphNodes.find(node => node.ports.some(port => port.id === clockViewPort(menu.id)))
        : visibleNodes.find(node => node.id === menu.id);
    const contextRoute = menu?.kind === 'edge' && menu.id.startsWith('route:')
        ? configuration.routes.find(route => `route:${route.id}` === menu.id) : null;
    const contextMonitorPorts = (contextNode?.ports || []).filter(port => !isGeneratedClock(port.id) && port.side !== 'absent');

    const unavailable = midi && !midi.available;
    const unavailableMessage = unavailable
        ? `Windows MIDI Services (Windows.Devices.Midi2) is not available on this machine. This version has no legacy MIDI fallback.${midi.error ? ` ${midi.error}` : ''}`
        : '';

    return <section className="section patchbay midi-workspace" aria-label="MIDI patchbay">
        <div className="workspace-heading"><h2>{sessionView ? 'Ableton Link' : 'MIDI'}</h2>
            {!sessionView && midi?.supportsMidiGroups && !engineClient.remote && <button type="button" onClick={() => setDialog({ kind: 'midi-groups' })}>MIDI ports and groups…</button>}
            {sessionView && onSession && <button type="button" onClick={onSession}>Open standalone controls →</button>}
            {!sessionView && <MidiRestart api={api} />}
            <div className="midi-status" role="status">
                {working ? 'Applying…' : unavailable ? `MIDI unavailable · ${unavailableMessage}` :
                    sessionView ? 'Link · ' + session.snapshot.state : midi && overview ? `${configuration.routes.length} configured routes` : midi ? `${flowNodes.length} block${flowNodes.length === 1 ? '' : 's'} · ${configuration.routes.length} connection${configuration.routes.length === 1 ? '' : 's'}` : 'Loading…'}
            </div></div>
        {readError && <p className="notice midi-error" role="alert" title={readError}>
            {readError.includes('fetch failed') ? 'Cannot reach the engine. MIDI status may be out of date.' : readError}
        </p>}
        {error && <p className="notice midi-error" role="alert">{error}</p>}
        {midi?.available && midi.error && <p className="notice" role="status">{midi.error}</p>}
        <MidiGraphToolbar view={view} onView={setView} onDiagnostics={onDiagnostics} endpoints={endpoints} onRoutes={() => setDialog({ kind: 'routes' })} profileCount={preferences.profiles.length}
            onClockSource={midi?.available && !busy ? event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'clock-source' }); } : null}
            onClocks={midi?.available && !busy ? event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'clock-outputs' }); } : null}
            onProfiles={event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'profiles' }); }} onToggle={toggleEndpoint} onRefresh={refresh}
            viewport={{ hasNodes: flowNodes.length > 0, onZoomOut: () => zoomOut(), onZoomIn: () => zoomIn(),
                onRecenter: () => fitView(midiFitOptions), onAutoArrange: autoArrange }} />
        {!sessionView && midi?.available && (clockView || feedback || !!conflicts.size) && <div className="midi-clock-strip">
            {clockView && <details>
                <summary>{clockSummary}</summary>
                <div className="midi-incoming">
                    <section aria-label="MIDI clock paths">
                        {generator && <div>
                            <strong>{clockName} → {engineClock.mode === 'mixxx-link' ? 'Clock out off' : 'Clock out'}</strong>
                            <span>{readError ? 'Last known state' : engineClock.mode === 'mixxx-link' ? 'Link only'
                                : engineClock.mode === 'link' && !linkOut?.standalone && session.snapshot.peers === 0 ? 'Waiting for a Link peer'
                                : mixxxClock && engineClock.waitingForReferenceClock ? 'Waiting for ASIO'
                                : mixxxClock && !engineClock.running ? 'Waiting for Mixxx beats'
                                : engineClock.waitingForReferenceClock ? 'Waiting for audio'
                                : engineClock.mode === 'midi-clock' && externalClockStatus(engineClock, input) ? externalClockStatus(engineClock, input)
                                : engineClock.mode === 'midi-clock' && !engineClock.locked ? 'Measuring tempo'
                                : engineClock.running ? formatBpm(engineClock) + ' BPM' : 'Clock out inactive'}</span>
                            <span>{engineClock.mode === 'mixxx-link' ? 'Paused routes · ' : '→ '}{paths.get(ENGINE_CLOCK_PORT)?.join(', ') || 'No destinations'}</span>
                        </div>}
                        {linkOut && paths.has(LINK_CLOCK_PORT) && <div>
                            <strong>Ableton Link → Link clock</strong>
                            <span>{readError ? 'Last known state' : linkOut.running ? formatBpm(linkOut) + ' BPM' : linkOut.enabled ? 'Waiting for a Link peer' : 'Link clock inactive'}</span>
                            <span>→ {paths.get(LINK_CLOCK_PORT).join(', ')}</span>
                        </div>}
                        {[...paths].map(([id, outputs]) => !isGeneratedClock(id) && !clockInputs.some(port => port.id === id) &&
                            <div key={id}><strong>{portLabel(id)}</strong><span>{readError ? 'Unknown' : 'No F8 detected'} → {outputs.join(', ')}</span></div>)}
                        <IncomingClocks shared={midi.ports.filter(isTimoxPort).length > 1} inputs={clockInputs} observations={observations} stale={!!readError} paths={paths} />
                    </section>
                    {showClock && <div className="midi-clock-master">
                        {lead ? 'Link Lead · ' + portLabel(masterPortId) : mixxxClock ? (engineClock.mode === 'mixxx-sync' ? 'Mixxx · Link peers: ' + (session.snapshot.peers ?? '—') : 'Mixxx · ASIO')
                            : linkClock ? `${engineClock.mode === 'link' ? 'Ableton Link → MIDI Clock' : `Mixxx (${portLabel(masterPortId)}) → Ableton Link`} · Link peers: ${session.snapshot.peers ?? '—'}`
                            : externalTransport ? `Selected clock input: ${masterPortId ? portLabel(masterPortId) : 'Unknown port'}` : 'Internal clock · manual tempo'}
                        {learnedClock && ' · MIDI Learn'}
                        {engineClock.mode === 'midi-clock' && !clockInputs.some(port => port.id === masterPortId) && ' · waiting for clock ticks'}
                    </div>}
                    {referenceClock && <div className="midi-reference-clock">{referenceClockLabel(referenceClock)}</div>}
                    {bridge.enabled && <p className="hint">New connections use audio sync. Synchronized routes need a running audio clock.</p>}
                    <small>Right-click a cable to change timing or measure a BPM change.</small>
                </div>
            </details>}
            {feedback && <strong role="alert">Possible F8 return to the clock source. Check the device return route.</strong>}
            {!!conflicts.size && <strong role="alert">Multiple F8 routes to {[...conflicts].join(', ')}. Keep one clock per destination.</strong>}
        </div>}
        <div className="midi-graph-area" ref={graphRef} tabIndex="-1">
        {!active ? null : sessionView ? <LinkSession traktorClients={traktorClients} session={session} storage={storage} Modal={Modal}
            portLabel={id => portById.has(id) ? portLabel(id) : id} onOverview={() => setView('overview')} />
        : overview ? <MidiOverview onSession={() => setView('session')}
            data={{ configuration, portById, portLabel, statusById, observations, engineClock, linkOut,
                session: session.snapshot, masterPortId, referenceClock, expected, directLink, stale: !!readError || unavailable }}
            busy={busy || !midi?.available || !!readError} onMenu={openRuleMenu}
            onClock={event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'clock-source' }); }}
            onMap={() => setView('map')} onRoutes={() => setDialog({ kind: 'routes' })}
            onNeeds={event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'expected' }); }} />
        : showPaths ? <MidiSignalPaths {...{ configuration, portLabel, statusById, clockName, referenceClock }}
            busy={busy || !midi?.available || !!readError} stale={!!readError}
            onMenu={openRuleMenu} />
        : <div className="patchbay-flow midi-flow" role="region" aria-label="MIDI connections" tabIndex="0"
            onContextMenu={event => { if (event.defaultPrevented) return; event.preventDefault(); openMenu(event, 'pane'); }}
            onKeyDown={event => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const item = event.target.closest('[aria-roledescription="node"], [aria-roledescription="edge"]');
                    openMenu(event, item?.getAttribute('aria-roledescription') || 'pane', item?.dataset.id);
                }
            }}>
            <MidiGraphCanvas monitorLayout={monitorPorts.length ? (monitorOpen ? 'open' : 'collapsed') : 'hidden'}
                modelNodes={flowNodes} edges={flowEdges} layoutRevision={layoutRevision}
                isValidConnection={isValidConnection} onConnect={onConnect}
                onSavePosition={(id, position) => setLayout(current => ({ ...current, [layoutKey(id)]: { x: position.x, y: position.y } }))}
                onPaneContextMenu={event => openMenu(event, 'pane')}
                onNodeContextMenu={(event, id) => id === TRACE_NODE ? openTrace() : openMenu(event, 'node', id)}
                onEdgeContextMenu={(event, id) => id.startsWith('trace/') ? openTrace() : id === LINK_INPUT ? openMenu(event, 'node', LINK_NODE) : id === CLOCK_INPUT ? openMenu(event, 'node', CLOCK_NODE) : openMenu(event, 'edge', id)} />
        </div>}
        {!sessionView && monitorPorts.length > 0 && monitorOpen && <MonitorDivider width={width} setWidth={setWidth} />}
        {monitorPorts.length > 0 && <aside hidden={sessionView} style={width && monitorOpen ? { flexBasis: width + '%' } : undefined} className={`midi-monitor-panel${monitorOpen ? ' open' : ''}`} aria-label="MIDI monitor">
            <div className="trace-tabs">
                {monitorOpen && <>
                    <button type="button" aria-pressed={!conversation} onClick={() => setConversation(false)}>Monitors ({monitorPorts.length})</button>
                    <button type="button" aria-pressed={conversation} onClick={openTrace}>Conversation</button>
                </>}
                <button type="button" aria-expanded={monitorOpen} aria-controls="midi-monitor-content"
                    onClick={() => setMonitorOpen(open => !open)}>{monitorOpen ? 'Collapse monitor' : 'Expand monitor'}</button>
            </div>
            <div id="midi-monitor-content" hidden={!monitorOpen}>
                <Conversation trace={trace} monitors={monitorPorts} captures={captures} visible={active && !sessionView && monitorOpen && conversation} />
                <div hidden={conversation}>
                {[...groups].map(([device, ports]) => <div className="trace-device" key={device}>
                    <button type="button" className="trace-group" aria-expanded={!folded.includes(device)}
                        onClick={() => setFolded(old => old.includes(device) ? old.filter(id => id !== device) : [...old, device])}>
                        {folded.includes(device) ? '▸' : '▾'} {ports[0].deviceLabel} · {ports.length}
                    </button>
                    <div hidden={folded.includes(device)}>
                    {ports.sort((a, b) => Number(a.sent) - Number(b.sent)).map(monitorPort =>
                        <section key={monitorPort.key} tabIndex={-1}
                            data-selected-monitor={selected?.key === monitorPort.key || undefined}
                            aria-label={`${monitorPort.sent ? 'Sent to' : 'Received from'} ${monitorPort.name}`}>
                            <div className="midi-monitor-heading">
                                <strong><span className={monitorPort.sent ? 'trace-send' : 'trace-in'}>
                                    {monitorPort.sent ? 'SEND' : 'IN'}</span> {monitorPort.name}</strong>
                                <button type="button" disabled={trace.locked && trace.ports.includes(monitorPort)}
                                    title={trace.locked ? 'Stop recording before removing a recorded stream' : undefined}
                                    aria-label={`Remove ${monitorPort.sent ? 'sent ' : ''}monitor for ${monitorPort.name}`}
                                    onClick={() => {
                                        if (monitorPorts.length === 1) setConversation(false);
                                        setMonitorPorts(old => old.filter(port => port.key !== monitorPort.key));
                                    }}>Remove</button>
                            </div>
                            <MidiMonitor current={portById.get(monitorPort.id) || {}}
                                port={monitorPort} visible={active && !sessionView && monitorOpen && !conversation && !folded.includes(device)}
                                capture={captures.get(monitorPort)} />
                        </section>)}
                    </div>
                </div>)}
                </div>
            </div>
        </aside>}
        </div>
        {menu && createPortal(<div className="patchbay-context-menu midi-context-menu" role="menu" aria-label="MIDI actions" ref={menuRef}
            style={{
                left: `clamp(var(--space-2), ${menu.x}px, calc(var(--length-100-vw) - var(--length-360) - var(--space-2)))`,
                top: `clamp(var(--space-2), ${menu.y}px, calc(var(--length-100-vh) - var(--routing-menu-height)))`,
            }}
            onPointerDown={event => event.stopPropagation()}
            onKeyDown={event => {
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const items = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
                const index = items.indexOf(document.activeElement);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[next]?.focus();
            }}>
            {menu.kind === 'clock-route' && <>
                <strong>{menu.label}</strong>
                <button type="button" role="menuitem" disabled={busy || !!readError}
                    onClick={() => menuAction(() => setDialog(menu.dialog))}>{menu.action}</button>
                <button type="button" role="menuitem" onClick={() => setMenu(null)}>Cancel</button>
            </>}
            {menu.kind === 'new-route' && <>
                <strong>{menu.route.source === LINK_MIXXX_PORT ? 'Link and Mixxx' : 'New connection'}</strong>
                {menu.route.source === LINK_MIXXX_PORT ? <>
                    <button type="button" role="menuitem" onClick={() => menuAction(() =>
                        apply(withUpdatedRoute(menu.next, { ...menu.route, messages: ['ordinaryControlChange'] })))}>Send tempo and phase</button>
                    <button type="button" role="menuitem" onClick={() => menuAction(() =>
                        apply(withUpdatedRoute(menu.next, { ...menu.route, mixxxPeer: true })))}>
                        Mixxx Link Peer · bidirectional</button>
                </> : <>
                <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setDialog({ kind: 'route', route: menu.route, draft: menu.next }))}>Set message filter…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() => apply(withUpdatedRoute(menu.next,
                    { ...menu.route, messages: NOT_CLOCK_MESSAGES })))}>Allow all except clock</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() => apply(menu.next))}>Allow all messages</button></>}
                <button type="button" role="menuitem" onClick={() => setMenu(null)}>Cancel</button>
            </>}
            {menu.kind === 'pane' && <>
                <button type="button" role="menuitem" onClick={() => menuAction(() => setDialog({ kind: 'routes' }))}>MIDI routing table…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(refresh)}>Refresh MIDI ports</button>
            </>}
            {contextNode && <>
                <strong>{contextNode.label}</strong>
                {contextNode.id === LINK_NODE && <>
                    <button type="button" role="menuitem" disabled={busy || !midi?.available}
                        onClick={() => menuAction(() => setDialog({ kind: 'clock-outputs', source: LINK_CLOCK_PORT }))}>Clock outputs…</button>
                    {portById.has(LINK_MIXXX_PORT) && <button type="button" role="menuitem" disabled={busy || !midi?.available}
                        onClick={() => menuAction(() => setDialog({ kind: 'clock-source', lead: true }))}>Link Lead…</button>}
                    <LinkTransportItems clock={linkOut} busy={busy} onTransport={transport => menuAction(() => setClock({ clock: 'link', transport }))} />
                </>}
                {contextNode.kind !== 'router' && contextNode.id !== LINK_NODE && <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setDialog({ kind: 'appearance', mode: 'block', node: contextNode }))}>Appearance…</button>}
                {contextNode.kind === 'router' && <>
                    {contextNode.id === CLOCK_NODE ? <>
                        <button type="button" role="menuitem" disabled={busy || !midi?.available || engineClock?.mode === 'mixxx-link'}
                            onClick={() => menuAction(() => setDialog({ kind: 'clock-outputs', generated: true }))}>Clock outputs…</button>
                        {!engineClient.remote && !!generatedPaths.length && <button type="button" role="menuitem" disabled={busy || !!readError}
                            onClick={() => menuAction(() => setDialog({ kind: 'tempo-test' }))}>Measure BPM change…</button>}
                    </> : <>
                        <button type="button" role="menuitem" onClick={() => menuAction(() => setDialog({ kind: 'midi-groups' }))}>MIDI ports and groups…</button>
                        <button type="button" role="menuitem" disabled={busy || !midi?.available}
                            onClick={() => menuAction(() => apply({ ...configuration, bridge: { ...bridge, enabled: !bridge.enabled } }))}>
                            {bridge.enabled ? 'Pause audio sync and create direct routes' : 'Enable audio sync for synchronized and new routes'}</button>
                        <button type="button" role="menuitem" onClick={() => menuAction(() => setDialog({ kind: 'bridge-help' }))}>Using TimoxVasio…</button>
                    </>}
                    {contextNode.id === CLOCK_NODE && mixxxClock && <button type="button" role="menuitem"
                        disabled={busy || !engineClock.running || engineClock.waitingForReferenceClock}
                        title="Send Stop then Start to all outputs that allow transport. Mixxx Beat carries no bar number."
                        onClick={() => menuAction(() => setClock({ transport: 'start' }))}>Restart patterns on next Mixxx beat</button>}
                    {contextNode.id === CLOCK_NODE && engineClock?.mode === 'link' && engineClock.startPending !== undefined &&
                        <LinkTransportItems clock={engineClock} busy={busy} onTransport={transport => menuAction(() => setClock({ transport }))} />}
                    {contextNode.id === CLOCK_NODE && !externalTransport && <>
                        <button type="button" role="menuitem" disabled={busy || engineClock?.running || !referenceClock || referenceClock.source === 'none'}
                            title={referenceClock?.source === 'none' ? 'Start audio first: the clock counts the reference clock samples' : undefined}
                            onClick={() => menuAction(() => setClock({ transport: 'start' }))}>Start clock</button>
                        <button type="button" role="menuitem" disabled={busy || engineClock?.running || !referenceClock || referenceClock.source === 'none'}
                            onClick={() => menuAction(() => setClock({ transport: 'continue' }))}>Continue clock</button>
                        <button type="button" role="menuitem" disabled={busy || !engineClock?.running}
                            onClick={() => menuAction(() => setClock({ transport: 'stop' }))}>Stop clock</button>
                        <button type="button" role="menuitem" disabled={busy}
                            onClick={() => menuAction(() => setDialog({ kind: 'tempo' }))}>Set tempo…</button>
                    </>}
                    {contextNode.id === CLOCK_NODE && <><button type="button" role="menuitem" disabled={busy}
                        onClick={() => menuAction(() => setDialog({ kind: 'clock-source' }))}>MIDI clock source…</button>
                    <button type="button" role="menuitem" disabled={busy}
                        onClick={() => menuAction(() => setDialog({ kind: 'midi-learn' }))}>MIDI Learn clock…</button></>}
                </>}
                {!engineClient.remote && contextMonitorPorts.map(port => {
                    const sent = port.side === 'destination';
                    const key = sent ? 'sent:' + port.id : port.id;
                    const label = sent ? 'Monitor sent MIDI' : 'Monitor incoming MIDI';
                    return <button key={key} type="button" role="menuitem" onClick={() => menuAction(() => {
                        setMonitorPorts(ports => ports.some(item => item.key === key) ? ports : [...ports, {
                            key, sent, id: port.id, name: port.portRef.name, device: contextNode.id,
                            deviceLabel: contextNode.label,
                            baseline: monitorPackets(port.portRef, sent)?.at(-1)?.sequence ?? 0
                        }]);
                        reveal(key, contextNode.id);
                    })}>{label}{contextMonitorPorts.filter(item => item.side === port.side).length > 1 && ' · ' + port.name}…</button>;
                })}
            </>}
            {contextRoute && <>
                <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => setDialog({ kind: 'route', route: contextRoute }))}>Connection properties…</button>
                <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => setDialog({ kind: 'route', route: contextRoute, restart: true }))}>
                    {contextRoute.restartTicks ? 'Edit pattern restart…' : 'Add pattern restart…'}</button>
                {!isGeneratedClock(contextRoute.source) && passesClock(contextRoute) &&
                    <button type="button" role="menuitem" disabled={busy || !!readError}
                        onClick={() => menuAction(() => apply(withUpdatedRoute(configuration,
                            { ...contextRoute, reclock: !contextRoute.reclock })))}>
                        {contextRoute.reclock ? 'Turn off clock correction' : 'Turn on clock correction'}
                    </button>}
                {!engineClient.remote && measurePaths.some(path => path.id === contextRoute.id) && <button type="button" role="menuitem" disabled={busy || !!readError}
                    onClick={() => menuAction(() => setDialog({ kind: 'tempo-test', routeId: contextRoute.id }))}>Measure BPM change…</button>}
                {portOwner.get(actualPort(bridge, contextRoute.source)) && <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setDialog({ kind: 'appearance', mode: 'cable', route: contextRoute,
                        node: portOwner.get(actualPort(bridge, contextRoute.source)) }))}>Appearance…</button>}
                <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => apply(withoutRoute(configuration, contextRoute.id)))}>Delete connection</button>
            </>}
        </div>, document.body)}
        {dialog?.kind === 'midi-groups' && <MidiGroupsDialog api={api} midi={midi} onClose={() => setDialog(null)} />}
        {dialog?.kind === 'tempo-test' && <Modal label="Measure BPM change" onClose={() => setDialog(null)}>
            <MidiTempoTest api={api} paths={measuredRoute} />
        </Modal>}
        {scanning && midi && <ClockOutputs initialSource={dialog.generated ? ENGINE_CLOCK_PORT : dialog.source} initialDestination={dialog.destination} midi={midi} configuration={configuration} reference={referenceClock}
            engineClock={engineClock} clockName={clockName} busy={busy} error={error || readError} stale={!!readError} onClose={() => setDialog(null)}
            onSave={async next => { if (await apply(next)) setDialog(null); }} />}
        {dialog?.kind === 'profiles' && <Modal label="MIDI graph profiles" onClose={() => setDialog(null)}>
            <MidiGraphProfiles profiles={preferences.profiles} onSave={saveProfile} onLoad={loadProfile}
                onShowPreset={all => {
                    setPreferences(current => ({ ...current, placed: all ? endpoints.map(node => node.id) : [] }));
                    setDialog(null);
                }}
                onRemove={name => setPreferences(current => ({ ...current,
                    profiles: current.profiles.filter(profile => profile.name !== name) }))} />
        </Modal>}
        {dialog?.kind === 'appearance' && <Modal label={dialog.mode === 'block' ? 'MIDI block appearance' : 'MIDI cable appearance'}
            onClose={() => setDialog(null)}>
            <MidiAppearanceForm mode={dialog.mode}
                deviceBadge={dialog.mode === 'block' && dialog.node.kind === 'device' ? midiEndpointBadge(dialog.node) : undefined}
                appearance={dialog.mode === 'block' ? preferences.blocks[dialog.node.id] : preferences.cables[dialog.route.id]}
                canSend={dialog.node.ports.some(port => port.side === 'source')}
                palette={midiPalette(dialog.node.kind, preferences.blocks[dialog.node.id]?.palette)}
                onSave={appearance => {
                    const [section, id] = dialog.mode === 'block' ? ['blocks', dialog.node.id] : ['cables', dialog.route.id];
                    setPreferences(current => ({ ...current, [section]: { ...current[section], [id]: appearance } }));
                    setDialog(null);
                }} onClose={() => setDialog(null)} />
        </Modal>}
        {dialog?.kind === 'bridge-help' && <Modal label="Using TimoxVasio" onClose={() => setDialog(null)}>
            <p>Select TimoxVasio as your app’s MIDI output. Connect From apps to your instrument.</p>
            <p>To play into the app, connect your controller to To apps. Select TimoxVasio as the app’s MIDI input.</p>
            <p>Choose one clock source. Enabling Sync in both directions can cause feedback.</p>
            <p>Direct connections work independently of audio. Audio sync applies to new and synchronized connections only.</p>
        </Modal>}
        {dialog?.kind === 'routes' && <Modal label="MIDI routing table" onClose={() => setDialog(null)}>
            <NewRoute ports={portById} configuration={configuration} portLabel={portLabel} busy={busy || !midi?.available || !!readError}
                onOptions={openRouteMenu} />
            <p className="hint">Routes are saved automatically in <code>%LOCALAPPDATA%\TimoxVasio\midi-patchbay.json</code> and restored when the MIDI module starts. Hidden devices are included. Select a route to edit or delete it.</p>
            <div className="midi-rule-list"><table aria-label="MIDI routing table">
                <thead><tr><th>Source → destination</th><th>Action</th><th>Message types</th><th>Channels</th><th>Clock</th></tr></thead>
                <tbody>{!routes.length && <tr><td colSpan={5}>No routes yet. Choose a source and destination above.</td></tr>}
                    {configuration.routes.map(route => <tr key={route.id}>
                    <td><button type="button" aria-haspopup="menu" onClick={event => openRuleMenu(event, route)}>{portLabel(route.source)} → {portLabel(route.destination)}</button>
                        {!statusById[route.id]?.active && <small>{route.enabled === false ? 'Disabled' : 'Inactive'}</small>}
                    </td>
                    <td>{route.action === 'deny' ? 'Deny' : 'Allow only'}</td>
                    <td>{ruleSummary(route)}</td>
                    <td>{!route.channels || route.channels.length === 16 ? 'All' : route.channels.join(', ')}</td>
                    <td>{clockTreatment(route, referenceClock)}</td>
                </tr>)}</tbody>
            </table></div>
            <p className="hint">Channels apply to channel messages only. Clock and transport are independent of channel.</p>
        </Modal>}
        {dialog?.kind === 'route' && <RouteDialog addRestart={dialog.restart} route={dialog.route} supportsRouteActions={supportsRouteActions}
            status={statusById[dialog.route.id]} portLabel={portLabel} busy={busy} error={error}
            configuration={dialog.draft || configuration}
            title={dialog.draft ? ['source', 'destination'].map(side =>
                portLabel(actualPort(dialog.draft.bridge, dialog.route[side]))).join(' → ') :
                `${portLabel(dialog.route.source)} → ${portLabel(dialog.route.destination)}`}
            onClose={() => setDialog(null)}
            onDelete={dialog.draft ? null : () => { setDialog(null); apply(withoutRoute(configuration, dialog.route.id)); }}
            onSave={async route => {
                if (await apply(withUpdatedRoute(dialog.draft || configuration, route))) setDialog(null);
            }} />}
        {dialog?.kind === 'tempo' && <TempoDialog bpm={engineClock?.bpm} onClose={() => setDialog(null)}
            onSave={bpm => { setDialog(null); setClock({ bpm }); }} />}
        {dialog?.kind === 'expected' && <Modal label="Expected signals" onClose={() => setDialog(null)}>
            <p className="hint">Local checks only. By default, Link clock outputs expect Clock, Start and Stop.
                Mark a destination that already follows Link to check for duplicate clock routes.
                This suspends default checks and keeps custom requirements. It does not change routing or verify membership.</p>
            {[...new Set([...routes.map(r => r.destination), ...Object.keys(expected), ...directLink,
                ...[...portById.values()].filter(p => p.destination && !p.id.startsWith(BRIDGE_PREFIX)).map(p => p.id)])].map(id => {
                const native = directLink.includes(id);
                const values = expected[id] ?? (!native && routes.some(r => r.destination === id && r.source === LINK_CLOCK_PORT)
                    ? hardware : []);
                const update = next => {
                    const result = { ...expected, [id]: next };
                    if (!next) delete result[id];
                    setExpected(result);
                    try { storage?.setItem('timox.midi.expected.v1', JSON.stringify(result)); }
                    catch { setError('Checks apply only until this view closes. Local storage unavailable.'); }
                };
                return <fieldset key={id}><legend>{portById.has(id) ? portLabel(id) : id}</legend>
                    <label><input type="checkbox" checked={native} onChange={event => {
                        const next = event.target.checked ? [...directLink, id] : directLink.filter(port => port !== id);
                        setDirectLink(next);
                        try { storage.setItem(nativeKey, JSON.stringify(next)); }
                        catch { setError('Direct Link selection is temporary. Local storage unavailable.'); }
                    }} /> Uses Link directly (manual)</label>
                    <div className="mo-tools">{Object.entries(needs).map(([type, label]) => <label key={type}>
                        <input type="checkbox" checked={values.includes(type)} onChange={event => update(event.target.checked
                            ? [...values, type] : values.filter(v => v !== type))} /> {label}</label>)}
                    <button type="button" disabled={!expected[id]} onClick={() => update(null)}>Use defaults</button></div>
                </fieldset>;
            })}
        </Modal>}
        {dialog?.kind === 'clock-source' && <ClockSourceDialog ports={midi?.ports || []} engineClock={dialog.portId || dialog.lead ? { ...engineClock, mode: dialog.lead ? 'link-lead' : 'midi-clock', source: dialog.portId || masterPortId } : engineClock} current={engineClock} observations={observations}
            onClose={() => setDialog(null)}
            onSave={settings => { setDialog(null); setClock(settings); }} />}
        {dialog?.kind === 'midi-learn' && <MidiLearnDialog api={api} engineClock={engineClock} ports={midi?.ports || []}
            onChanged={next => setMidi(next)} onClose={() => setDialog(null)} />}
    </section>;
}
