import { getMidiClient } from './engine-client';
import { readThemeNumber } from './theme/read-theme-token';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { MidiEndpointNode, MidiBpmNode, WIDGET_HANDLE } from './MidiGraphNodes';
import MidiGraphCanvas, { midiFitOptions } from './MidiGraphCanvas';
import { useCableLabelLayout } from './patchbay-label-layout';
import { arrangePatchbayNodes } from './patchbay-layout';
import { MidiGraphProfiles, MidiGraphToolbar } from './MidiGraphToolbar';
import { readMidiGraphPreferences, saveMidiGraphPreferences } from './midi-graph-preferences';
import { midiPalette } from './midi-graph-appearance';
import MidiAppearanceForm from './MidiAppearanceForm';
import { makeMidiGraphEdges } from './midi-graph-edges';
import { captureMidi, midiMonitorRows } from './midi-monitor-messages';
import './MidiWorkspace.css';
import {
    BRIDGE_PREFIX, MIDI_ROUTER_NODE, validMidiRoute, ENGINE_CLOCK_PORT, ENGINE_CLOCK_NODE, LINK_BRIDGE_NODE, MESSAGE_CATEGORIES, MIDI_CHANNELS, VIRTUAL_PREFIX, activeMidiNodeIds, applicationNodeId, buildMidiNodes,
    referenceClockLabel, buildMidiAppNodes, midiPortUsageTags, midiEndpointBadge, defaultPosition, emptyConfiguration,
    formatBpm, formatMidiWords, formatRouteStatus, loadLayout, loadWidgets, observationsByPort, portObservation, routeStatusById,
    saveLayout, saveWidgets, selectedMidiMessages, slugify, sourcePorts, suggestedClockPort, validPortName, widgetNodeId,
    loopbackInUse, withApplicationPort, withRoute, withUpdatedRoute, withoutApplicationPort, withoutRoute
} from './midi-model';

function Modal({ label, onClose, children }) {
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

function ApplicationPortDialog({ port, takenIds, onSave, onClose }) {
    const [name, setName] = useState(port?.name || '');
    const [input, setInput] = useState(port ? port.input !== false : true);
    const [output, setOutput] = useState(port ? port.output !== false : true);
    const nameValid = validPortName(name);
    const valid = nameValid && (input || output);
    return <Modal label={port ? `MIDI loopback ${port.name}` : 'New MIDI loopback'} onClose={onClose}>
        <p className="hint">Each direction is a separate Windows MIDI Services Basic MIDI 1.0 loopback
            that an application can select in its own MIDI settings.</p>
        <label className="field">Name shown to applications
            <input value={name} maxLength={24} onChange={event => setName(event.target.value)} autoFocus /></label>
        {!nameValid && name && <p className="midi-dialog-error">Use 1 to 24 plain characters (no accents), without leading or trailing spaces.</p>}
        <label className="checkbox"><input type="checkbox" checked={input} onChange={event => setInput(event.target.checked)} />
            “{name || 'Name'} In”: the application sends to the patchbay</label>
        <label className="checkbox"><input type="checkbox" checked={output} onChange={event => setOutput(event.target.checked)} />
            “{name || 'Name'} Out”: the patchbay sends to the application</label>
        {!input && !output && <p className="midi-dialog-error">Keep at least one direction.</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid} onClick={() =>
                onSave({ id: port?.id || slugify(name, takenIds), name, input, output })}>Save</button>
        </div>
    </Modal>;
}

function BridgeAssignmentsDialog({ bridge, ports, routes, onSave, onClose }) {
    const [bindings, setBindings] = useState(() => bridge?.ports || []);
    const [names, setNames] = useState(() => Object.fromEntries((bridge?.ports || []).map(binding => [binding.portId, binding.name])));
    const choices = ports.filter(port => port.kind === 'port' || port.kind === 'virtual');
    const missing = bindings.filter(binding => !choices.some(port => port.id === binding.portId))
        .map(binding => ({ id: binding.portId, name: binding.portId, kind: 'port' }));
    const valid = bindings.every(binding => validPortName(binding.name));
    const updateName = (portId, name) => {
        setNames(current => ({ ...current, [portId]: name }));
        setBindings(current => current.map(binding => binding.portId === portId ? { ...binding, name } : binding));
    };
    const toggle = port => setBindings(current => current.some(binding => binding.portId === port.id)
        ? current.filter(binding => binding.portId !== port.id)
        : [...current, { id: slugify('port', new Set(current.map(binding => binding.id))),
            name: names[port.id] || port.name.slice(0, 24), portId: port.id }]);
    return <Modal label="Assign ports to the MIDI bridge" onClose={onClose}>
        <p className="hint">Each assigned port appears inside the synchronized domain with the same capability.
            Messages received from it are positioned on the reference clock; messages sent to it are scheduled on that clock,
            and late ones leave at once. No Windows MIDI device is created.</p>
        <div className="midi-assignment-table-scroll"><table className="midi-assignment-table">
            <thead><tr><th>Ordinary port</th><th>Capability</th><th>Internal name</th><th>Assigned</th><th><span className="sr-only">Connections</span></th></tr></thead>
            <tbody>{[...choices, ...missing].map(port => {
                const binding = bindings.find(item => item.portId === port.id);
                const count = binding ? routes.filter(route => route.source === BRIDGE_PREFIX + binding.id || route.destination === BRIDGE_PREFIX + binding.id).length : 0;
                const label = port.endpointName && port.endpointName !== port.name ? `${port.endpointName} · ${port.name}` : port.name;
                const useLabel = `In use by ${count} connection${count === 1 ? '' : 's'}`;
                return <tr key={port.id}>
                    <td><span className={`midi-assignment-category ${port.kind === 'virtual' ? 'loopback' : 'device'}`} />{label}</td>
                    <td>{[port.source && 'Source', port.destination && 'Destination'].filter(Boolean).join(' · ') || 'Unavailable'}</td>
                    <td><input type="text" aria-label={`Internal name for ${label}`} value={names[port.id] ?? binding?.name ?? ''}
                        placeholder={port.name} maxLength={24} onChange={event => updateName(port.id, event.target.value)} /></td>
                    <td className="midi-assignment-check"><input type="checkbox" aria-label={`Assign ${label}`} checked={!!binding}
                        disabled={count > 0 || (!binding && bindings.length >= 64)} title={count ? `${useLabel}. Disconnect internal connections before removing this assignment.` : undefined}
                        onChange={() => toggle(port)} /></td>
                    <td><small>{count > 0 ? useLabel : ''}</small></td>
                </tr>;
            })}</tbody>
        </table></div>
        {!valid && <p className="midi-dialog-error">Use 1 to 24 plain characters for each assigned internal name.</p>}
        <div className="dialog-actions midi-assignment-actions"><span>Disconnect an internal port before removing its assignment. Direct connections are not changed.</span>
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid} onClick={() => onSave({ enabled: bridge?.enabled === true, ports: bindings })}>Apply</button></div>
    </Modal>;
}

function RouteDialog({ route, title, status, onSave, onDelete, onClose }) {
    const [enabled, setEnabled] = useState(route.enabled !== false);
    const [reclock, setReclock] = useState(route.reclock === true);
    const fromEngineClock = route.source === ENGINE_CLOCK_PORT;
    const [channels, setChannels] = useState(() => new Set(route.channels || MIDI_CHANNELS));
    const [messages, setMessages] = useState(() => selectedMidiMessages(route.messages));
    const [outputChannel, setOutputChannel] = useState(route.outputChannel ?? '');
    const [transpose, setTranspose] = useState(route.transpose ?? 0);
    const toggle = (setter, value) => setter(current => {
        const next = new Set(current);
        if (next.has(value)) next.delete(value); else next.add(value);
        return next;
    });
    const transposeValid = Number.isInteger(Number(transpose)) && Math.abs(Number(transpose)) <= 127;
    const valid = channels.size > 0 && messages.size > 0 && transposeValid;
    const save = () => {
        const next = { id: route.id, source: route.source, destination: route.destination, enabled };
        if (channels.size < MIDI_CHANNELS.length) next.channels = MIDI_CHANNELS.filter(channel => channels.has(channel));
        if (messages.size < MESSAGE_CATEGORIES.length) next.messages = MESSAGE_CATEGORIES.map(([id]) => id).filter(id => messages.has(id));
        if (outputChannel !== '') next.outputChannel = Number(outputChannel);
        if (Number(transpose) !== 0) next.transpose = Number(transpose);
        if (reclock && !fromEngineClock) next.reclock = true;
        onSave(next);
    };
    return <Modal label="MIDI connection properties" onClose={onClose}>
        <p className="hint">{title}</p>
        <p className="hint">{formatRouteStatus(route, status || { active: false })}</p>
        <label className="checkbox"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
            Connection enabled</label>
        {!fromEngineClock && <label className="checkbox"><input type="checkbox" checked={reclock}
            onChange={event => setReclock(event.target.checked)} />
            Reclock on the reference clock: re-emit clock ticks on a regular grid in reference clock samples (removes jitter, keeps the source tempo)</label>}
        <fieldset className="midi-channel-grid"><legend>Source channels</legend>
            <div className="midi-filter-controls">
                <button type="button" onClick={() => setChannels(new Set(MIDI_CHANNELS))}>Allow all channels</button>
                <button type="button" onClick={() => setChannels(new Set())}>Clear channel selection</button>
            </div>
            {MIDI_CHANNELS.map(channel =>
                <label key={channel}><input type="checkbox" checked={channels.has(channel)}
                    onChange={() => toggle(setChannels, channel)} />{channel}</label>)}
            <p className="hint midi-filter-hint">Channel selection applies to channel messages. System messages have no channel.</p>
        </fieldset>
        <fieldset className="midi-message-grid"><legend>Messages</legend>
            <div className="midi-filter-controls">
                <button type="button" onClick={() => setMessages(selectedMidiMessages())}>Allow all messages</button>
                <button type="button" onClick={() => setMessages(new Set())}>Clear message selection</button>
            </div>
            {MESSAGE_CATEGORIES.map(([id, label]) =>
                <label key={id}><input type="checkbox" checked={messages.has(id)}
                    onChange={() => toggle(setMessages, id)} />{label}</label>)}
        </fieldset>
        <label className="field">Send on channel
            <select value={outputChannel} onChange={event => setOutputChannel(event.target.value)}>
                <option value="">Unchanged</option>
                {MIDI_CHANNELS.map(channel => <option key={channel} value={channel}>{channel}</option>)}
            </select></label>
        <label className="field">Transpose (semitones)
            <input type="number" min="-127" max="127" value={transpose} onChange={event => setTranspose(event.target.value)} /></label>
        {!valid && <p className="midi-dialog-error">Select at least one channel and one message type. Transpose must be between −127 and 127 semitones.</p>}
        <div className="dialog-actions">
            <button type="button" className="danger" onClick={onDelete}>Delete connection</button>
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!valid} onClick={save}>Save</button>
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

function ClockOutputs({ midi, configuration, reference, engineClock, busy, error, onSave, onClose }) {
    const [source, setSource] = useState('');
    const [outputs, setOutputs] = useState([]);
    const ordinary = midi.ports.filter(port => port.online && !port.id.startsWith(BRIDGE_PREFIX) && port.id !== ENGINE_CLOCK_PORT);
    const inputs = ordinary.filter(port => port.source && port.open && port.clock?.running);
    const detected = inputs.find(port => port.id === source);
    const simulated = source === ENGINE_CLOCK_PORT;
    const manual = engineClock && (!engineClock.mode || engineClock.mode === 'manual');
    const ready = simulated ? manual && reference?.source && reference.source !== 'none'
        : detected?.clock.bpm > 0 && !detected.clock.echoSuspected && reference?.source === 'asio';
    const label = port => [port.endpointName, port.name].filter(Boolean).join(' · ');
    const binding = id => configuration.bridge?.ports?.find(item => BRIDGE_PREFIX + item.id === id)?.portId || id;
    const destinations = ordinary.filter(port => port.destination && port.id !== source);
    const conflict = id => configuration.routes.some(route => binding(route.destination) === id &&
        (binding(route.source) === source || (route.enabled !== false && selectedMidiMessages(route.messages).has('clock'))));
    const selected = destinations.filter(port => outputs.includes(port.id) && !conflict(port.id));
    const save = () => {
        let next = configuration;
        for (const port of selected) {
            next = withRoute(next, source, port.id);
            const route = next.routes.at(-1);
            next = withUpdatedRoute(next, { ...route, messages: ['clock'], reclock: !simulated });
        }
        onSave(next);
    };
    return <Modal label="Detect MIDI clocks" onClose={onClose}>
        <p className="hint">Listening for F8 ticks on shared and already open inputs. Close to end the scan.</p>
        <p>{referenceClockLabel(reference)}</p>
        <label className="field">Clock source
            <select value={source} onChange={event => { setSource(event.target.value); setOutputs([]); }}>
                <option value="">{inputs.length ? 'Choose a clock' : 'Waiting for incoming ticks…'}</option>
                {inputs.map(port => <option key={port.id} value={port.id}>{label(port)} · {formatBpm(port.clock)} BPM{port.clock.echoSuspected ? ' · Possible echo' : ''}</option>)}
                {source && !simulated && !detected && <option value={source} disabled>Clock stopped</option>}
                {manual && <option value={ENGINE_CLOCK_PORT}>Engine clock · {engineClock.bpm} BPM (simulation)</option>}
            </select>
        </label>
        {simulated ? <p className="hint">Use Set tempo and Start clock on the Engine clock block. These controls affect all its outputs.</p>
            : <p className="hint">Incoming timestamps are aligned to one ASIO sample grid for every selected output. The source sets the tempo. Allow 2 ms for scheduling after eight ticks.</p>}
        {detected?.clock.echoSuspected && <p role="alert">Possible clock echo. Check the return path before routing.</p>}
        {(!simulated && reference?.source !== 'asio') && <p role="status">Start an ASIO reference to correct incoming ticks.</p>}
        <fieldset className="midi-clock-outputs"><legend>Clock destinations</legend>
            {destinations.map(port => <label key={port.id} className="checkbox">
                <input type="checkbox" disabled={!source || conflict(port.id) || busy}
                    checked={selected.includes(port)} onChange={event => setOutputs(event.target.checked ?
                        [...outputs, port.id] : outputs.filter(id => id !== port.id))} />
                {label(port)}{conflict(port.id) && ' · Check existing connection'}
            </label>)}
            {!destinations.length && <p>No MIDI output available.</p>}
        </fieldset>
        <p className="hint">Adds saved clock-only connections. Notes and transport stay on their current routes. Check that no other application sends clock to these outputs.</p>
        {!simulated && <p className="hint">Correction follows the active audio reference. If audio stops, direct connections pass the original ticks through.</p>}
        {error && <p role="alert" className="midi-dialog-error">{error}</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={!ready || busy || !selected.length || selected.length !== outputs.length}
                onClick={save}>{simulated ? 'Route engine clock' : 'Route corrected clock'}</button>
        </div>
    </Modal>;
}

function ClockSourceDialog({ ports, source, onSave, onClose }) {
    const [value, setValue] = useState(source || '');
    const choices = ports.filter(port => port.kind === 'port' && port.source && port.online);
    return <Modal label="MIDI clock source" onClose={onClose}>
        <p className="hint">Choose what drives the clock. Link sends MIDI ticks to the engine clock’s routed outputs. Mixxx publishes its MIDI for light beats and BPM to Link.</p>
        <label className="field">Source port
            <select value={value} onChange={event => setValue(event.target.value)} autoFocus>
                <option value="">Manual BPM</option>
                <option value="link">Ableton Link → MIDI Clock</option>
                {choices.map(port => <option key={port.id} value={port.id}>{port.name} · {port.endpointName || port.endpointId}</option>)}
                <optgroup label="Mixxx MIDI for light → Ableton Link">
                    {ports.filter(port => port.source && port.online && (port.kind === 'port' || port.kind === 'virtual')).map(port => <option key={port.id} value={`mixxx-link:${port.id}`}>{port.name} · {port.endpointName || port.endpointId}</option>)}
                </optgroup>
            </select>
        </label>
        {!choices.length && <p className="hint">No native MIDI source port is currently available.</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" onClick={() => onSave(value)}>Save</button>
        </div>
    </Modal>;
}

function MidiLearnDialog({ api, engineClock, ports, onChanged, onClose }) {
    const [slot, setSlot] = useState('beat');
    const sourcePorts = ports.filter(port => (port.kind === 'port' || port.kind === 'virtual') && port.source && port.online);
    const [port, setPort] = useState(sourcePorts[0]?.id || '');
    const [state, setState] = useState(engineClock || {});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const signal = state.learnedSignals?.[slot];
    useEffect(() => {
        if (!state.learningSlot || !api?.getMidi) return undefined;
        const timer = window.setInterval(async () => {
            try { const next = await api.getMidi(); setState(next.engineClock || {}); } catch (_) { /* dialog stays open */ }
        }, 250);
        return () => window.clearInterval(timer);
    }, [api, state.learningSlot]);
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

function WidgetDialog({ widget, choices, suggested, onSave, onClose }) {
    const [portId, setPortId] = useState(widget?.portId || suggested || '');
    return <Modal label={widget ? 'Assign BPM display' : 'New BPM display'} onClose={onClose}>
        <p className="hint">The display shows the tempo of the MIDI clock arriving on the chosen port.
            A clock has no sender address: the port it arrives on identifies its emitter.</p>
        <label className="field">Port to observe
            <select value={portId} onChange={event => setPortId(event.target.value)} autoFocus>
                <option value="">Not assigned</option>
                {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select></label>
        {!choices.length && <p className="hint">No port can send MIDI yet. Add a MIDI loopback with its In enabled, or connect a MIDI 1.0 device.</p>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" onClick={() => onSave(portId)}>Save</button>
        </div>
    </Modal>;
}

function MidiMonitor({ current, capture }) {
    const [timing, setTiming] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [showRaw, setShowRaw] = useState(false);
    const [groupRepeats, setGroupRepeats] = useState(false);
    const rows = useMemo(() => midiMonitorRows(capture?.packets || [], 0, groupRepeats), [capture, groupRepeats]);
    return <>
        <p className="hint">{capture?.received || 0} packets captured · {capture?.packets.length || 0} retained · newest first</p>
        {capture?.restarted && <p className="hint">Port sequence restarted. Showing the new capture.</p>}
        {capture?.missed > 0 && <p className="midi-dialog-error" role="status">{capture.missed} packets missed between reads.</p>}
        {timing && <p className="hint">Event time in ns from Windows MIDI Services or local arrival. Audio frames share a timeline within one clock generation. Groups show the latest time.</p>}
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
        {current.error && <p className="midi-dialog-error" role="alert">{current.error}</p>}
        {!rows.length ? <p className="hint" role="status">{current.open === false
            ? 'The engine has not opened this MIDI port.' : 'No MIDI messages received by this monitor yet.'}</p> :
            <div className="midi-monitor">
                <table className="midi-monitor-table" aria-label="Received MIDI messages">
                    <thead><tr><th scope="col">Time</th><th scope="col">Message</th><th scope="col">Channel</th>
                        <th scope="col">Data</th>{showRaw && <th scope="col">Raw UMP</th>}</tr></thead>
                    <tbody>{(expanded ? rows : rows.slice(0, 64)).map(row => <React.Fragment key={row.sequence}><tr>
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
                        {row.frame == null ? ' · No audio reference' : ` · Frame ${row.frame} · Generation ${row.generation}`}
                    </td></tr>}
                    </React.Fragment>)}</tbody>
                </table>
            </div>}
    </>;
}

export default function MidiWorkspace(props) {
    return <ReactFlowProvider><MidiGraph {...props} /></ReactFlowProvider>;
}

function MidiGraph({ api = getMidiClient(),
    storage = typeof window !== 'undefined' ? window.localStorage : undefined, now: fixedNow }) {
    const [midi, setMidi] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [observations, setObservations] = useState({});
    const [live, setLive] = useState({});  // engineClock and referenceClock from supervision events
    const [widgets, setWidgets] = useState(() => loadWidgets(storage));
    const [layout, setLayout] = useState(() => loadLayout(storage));
    const [preferences, setPreferences] = useState(() => {
        const saved = readMidiGraphPreferences(storage);
        return { ...saved, placed: saved.placed || Object.keys(loadLayout(storage)).filter(id => id.startsWith('midi-')) };
    });
    const [layoutRevision, setLayoutRevision] = useState(0);
    const [tick, setTick] = useState(() => Date.now());
    const [menu, setMenu] = useState(null);
    const [dialog, setDialog] = useState(null);
    const [monitorPorts, setMonitorPorts] = useState([]);
    const history = useRef(new Map());
    const [captures, setCaptures] = useState(history.current);
    const [monitorOpen, setMonitorOpen] = useState(false);
    const graphRef = useRef(null);
    const menuRef = useRef(null);
    const menuTrigger = useRef(null);
    const scanning = dialog?.kind === 'clock-outputs';
    const scanIds = scanning ? JSON.stringify((midi?.ports || []).filter(port => port.source && port.online &&
        port.kind === 'port' && (port.supportsMultiClient || port.open)).map(port => port.id)) : '';
    const dialogOpen = !!dialog;
    useEffect(() => {
        if (!dialogOpen) return;
        const trigger = menuTrigger.current, graph = graphRef.current;
        return () => (trigger?.isConnected ? trigger : graph)?.focus();
    }, [dialogOpen]);
    const { fitView, zoomIn, zoomOut, getNodes } = useReactFlow();
    const getRoutingNodes = React.useCallback(() => getNodes().filter(node =>
        node.id !== 'midi-synchronized-domain' && !node.id.startsWith('midi-boundary:')), [getNodes]);
    useCableLabelLayout(graphRef, getRoutingNodes);
    const now = fixedNow ?? tick;

    const refresh = React.useCallback(async () => {
        if (!api?.getMidi) { setError('Launch the application to reach the MIDI patchbay.'); return; }
        try { setMidi(await api.getMidi()); setError(''); }
        catch (failure) { setError(failure.message || 'The MIDI patchbay is unavailable'); }
    }, [api]);

    useEffect(() => { refresh(); }, [refresh]);
    useEffect(() => {
        if (!api?.observeMidi || busy) return undefined;
        let cancelled = false;
        let timer;
        const interval = monitorPorts.length > 0 || scanIds ? 250 : 1500;
        const observe = async () => {
            try {
                const after = Object.fromEntries(monitorPorts.map(port => [port.id,
                    history.current.get(port)?.cursor ?? port.recentMessages?.at(-1)?.sequence ?? 0]));
                const ids = [...new Set([...Object.keys(after), ...(scanIds ? JSON.parse(scanIds) : [])])];
                const next = monitorPorts.length ? await api.observeMidi(ids, after) : await api.observeMidi(ids);
                if (cancelled) return;
                const updated = new Map();
                for (const port of monitorPorts) {
                    const previous = history.current.get(port) || { cursor: after[port.id], received: 0, missed: 0, packets: [] };
                    const source = next.ports?.find(item => item.id === port.id);
                    updated.set(port, captureMidi(previous, source?.recentMessages));
                }
                history.current = updated;
                setCaptures(updated);
                setMidi(next);
            } catch { /* a retry must not replace the last known graph */ }
            if (!cancelled) timer = window.setTimeout(observe, interval);
        };
        observe();
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [api, busy, monitorPorts, scanIds]);
    useEffect(() => () => { api?.observeMidi?.([]).catch(() => {}); }, [api]);
    useEffect(() => {
        if (!api?.subscribeEvents) return undefined;
        return api.subscribeEvents(message => {
            if (message.event === 'supervision.observations' && message.payload?.midi) {
                setObservations(observationsByPort(message.payload.midi));
                setLive({ engineClock: message.payload.midi.engineClock, referenceClock: message.payload.midi.referenceClock });
            }
        });
    }, [api]);
    useEffect(() => {
        if (fixedNow != null) return undefined;
        const timer = window.setInterval(() => setTick(Date.now()), 250);
        return () => window.clearInterval(timer);
    }, [fixedNow]);
    useEffect(() => saveWidgets(storage, widgets), [storage, widgets]);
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
    const apply = async next => {
        if (!api?.replaceMidiConfiguration) return false;
        setBusy(true);
        try {
            setMidi(await api.replaceMidiConfiguration(next));
            setError('');
            return true;
        }
        catch (failure) { setError(failure.message || 'The MIDI configuration was not applied'); }
        finally { setBusy(false); }
        return false;
    };

    const engineClock = useMemo(() => live.engineClock ? { ...midi?.engineClock, ...live.engineClock } : midi?.engineClock, [live.engineClock, midi]);
    const learnedClock = engineClock?.mode === 'midi-learn';
    const linkClock = engineClock?.mode === 'link' || engineClock?.mode === 'mixxx-link';
    const externalTransport = engineClock?.mode === 'midi-clock' || learnedClock || linkClock;
    const referenceClock = live.referenceClock || midi?.referenceClock;
    const setClock = async settings => {
        if (!api?.setMidiClock) return;
        setBusy(true);
        try { setMidi(await api.setMidiClock(settings)); setLive({}); setError(''); }
        catch (failure) { setError(failure.message || 'The engine clock was not changed'); }
        finally { setBusy(false); }
    };

    const bridge = configuration.bridge || { enabled: false, ports: [] };
    const graphNodes = useMemo(() => {
        const ports = [...(midi?.ports || [])];
        for (const binding of midi?.configuration?.bridge?.ports || []) {
            if (ports.some(port => port.id === BRIDGE_PREFIX + binding.id)) continue;
            const bound = ports.find(port => port.id === binding.portId);
            ports.push({ id: BRIDGE_PREFIX + binding.id, kind: 'bridge', name: binding.name, endpointId: binding.portId,
                source: bound?.source === true, destination: bound?.destination === true, online: false, open: false });
        }
        return [{ id: MIDI_ROUTER_NODE, kind: 'router', label: 'MIDI bridge', ports: [] }, ...buildMidiNodes({ ...midi, ports })];
    }, [midi]);
    const portOwner = useMemo(() => {
        const owners = new Map();
        for (const node of graphNodes) for (const port of node.ports) owners.set(port.id, node);
        return owners;
    }, [graphNodes]);
    const portLabel = portId => {
        const node = portOwner.get(portId);
        const port = node?.ports.find(item => item.id === portId && item.side !== 'destination') ||
            node?.ports.find(item => item.id === portId);
        return node ? (node.kind === 'application' ? `${node.label} In` : `${node.label} · ${port?.name || portId}`) : portId;
    };
    const portById = useMemo(() => new Map((midi?.ports || []).map(port => [port.id, port])), [midi]);
    const statusById = routeStatusById(midi);
    const activeNodeIds = useMemo(() => activeMidiNodeIds(graphNodes, observations, fixedNow ?? Date.now()),
        [graphNodes, observations, fixedNow]);
    useEffect(() => {
        setPreferences(current => {
            const newlyActive = activeNodeIds.filter(id => !current.placed.includes(id));
            return newlyActive.length ? { ...current, placed: [...current.placed, ...newlyActive] } : current;
        });
    }, [activeNodeIds]);
    const linkedNodeIds = useMemo(() => {
        const ids = new Set([
            ...configuration.routes.flatMap(route => [route.source, route.destination]),
            ...widgets.map(widget => widget.portId),
            ...bridge.ports.map(binding => binding.portId)
        ].map(id => portOwner.get(id)?.id));
        if (linkClock) {
            ids.add(LINK_BRIDGE_NODE);
            ids.add(engineClock.mode === 'link' ? ENGINE_CLOCK_NODE : portOwner.get(engineClock.source)?.id);
        }
        return ids;
    }, [configuration.routes, bridge.ports, widgets, portOwner, linkClock, engineClock]);
    const visibleNodes = useMemo(() => graphNodes.filter(node =>
        node.kind === 'router' || node.kind === 'bridge' || linkedNodeIds.has(node.id) || activeNodeIds.includes(node.id) ||
        preferences.placed.includes(node.id)), [graphNodes, linkedNodeIds, activeNodeIds, preferences.placed]);

    const appNodes = useMemo(() => buildMidiAppNodes(visibleNodes), [visibleNodes]);
    const usageByPort = useMemo(() => new Map((midi?.ports || []).map(port => [port.id,
        midiPortUsageTags(port, { ...midi, engineClock }, monitorPorts.map(item => item.id))])), [midi, engineClock, monitorPorts]);
    const flowNodes = useMemo(() => [
        ...[...visibleNodes, ...appNodes].map(node => ({ id: node.id, type: 'midi',
            ariaLabel: node.kind === 'linkBridge' ? 'Ableton Link bridge' : node.kind === 'engineClock' ? 'Engine clock' : `MIDI ${node.kind === 'process' ? 'application' : node.kind === 'application' ? 'loopback' : 'device'} ${node.label}`,
            position: layout[node.id] || defaultPosition(node, node.kind === 'process' ? appNodes.indexOf(node) : node.kind === 'bridge' ? graphNodes.filter(item => item.kind === 'bridge' && item.ports.some(port => port.side === 'source') === node.ports.some(port => port.side === 'source')).indexOf(node) : visibleNodes.indexOf(node)), data: { model: node, render: () => <MidiEndpointNode node={node} engineClock={engineClock} referenceClock={referenceClock}
                boundPortLabel={node.kind === 'bridge' ? portLabel(bridge.ports.find(binding => BRIDGE_PREFIX + binding.id === node.ports[0]?.id)?.portId) : undefined}
                bridge={bridge} available={midi?.available} observations={observations} now={now} usageByPort={usageByPort} roleOverride={preferences.blocks[node.id]?.role}
                tint={midiPalette(node.kind, preferences.blocks[node.id]?.palette).cable} /> } })),
        ...widgets.map((widget, index) => ({ id: widgetNodeId(widget.id), type: 'midi',
            ariaLabel: 'BPM display',
            position: layout[widgetNodeId(widget.id)] || defaultPosition({ kind: 'widget' }, index),
            data: { render: () => <MidiBpmNode widget={widget} port={portById.get(widget.portId)} label={portLabel(widget.portId)}
                observations={observations} now={now} tint={midiPalette('widget').cable} /> } }))
    // render closures read the latest observations through `now`
    // eslint-disable-next-line react-hooks/exhaustive-deps
    ], [graphNodes, visibleNodes, appNodes, widgets, layout, observations, now, portById, engineClock, referenceClock, preferences.blocks, usageByPort]);

    const flowEdges = makeMidiGraphEdges({ routes: configuration.routes, widgets, portOwner, portById, portLabel, statusById,
        observations, now, blocks: preferences.blocks, cables: preferences.cables });
    for (const node of graphNodes.filter(node => node.kind === 'bridge')) {
        const port = node.ports[0]?.portRef;
        const binding = bridge.ports.find(item => BRIDGE_PREFIX + item.id === port?.id);
        const boundPortId = binding?.portId || port?.endpointId;
        const external = portOwner.get(boundPortId);
        if (!external) continue;
        for (const side of ['in', 'out']) {
            if (!(side === 'in' ? port.source : port.destination)) continue;
            flowEdges.push({ id: `assignment:${port.id}:${side}`,
                source: side === 'in' ? external.id : node.id, target: side === 'in' ? node.id : external.id,
                ...(side === 'in' ? { sourceHandle: `out:${boundPortId}` } : { targetHandle: `in:${boundPortId}` }),
                data: { assignment: { aliasId: node.id, side } },
                ariaLabel: `Assignment: ${external.label} to ${node.label}`,
                selectable: false, deletable: false, focusable: false,
                style: { stroke: 'var(--routing-midi-alias)', strokeDasharray: 'var(--cable-dash-pending)' } });
        }
    }
    if (linkClock) {
        const followsLink = engineClock.mode === 'link';
        const source = followsLink ? LINK_BRIDGE_NODE : portOwner.get(engineClock.source)?.id;
        if (source) flowEdges.push({
            id: 'ableton-link-clock', source, target: followsLink ? ENGINE_CLOCK_NODE : LINK_BRIDGE_NODE,
            sourceHandle: followsLink ? 'link' : `out:${engineClock.source}`, targetHandle: 'link',
            markerEnd: { type: 'arrowclosed' }, label: followsLink ? 'Link tempo & phase' : 'Mixxx beat & BPM',
            ariaLabel: followsLink ? 'Ableton Link drives MIDI Clock' : 'Mixxx input drives Ableton Link',
            selectable: false, deletable: false
        });
    }
    for (const app of appNodes) {
        for (const [endpointId, endpointLabel] of app.endpoints) {
            const label = `${app.label} has ${endpointLabel} open`;
            flowEdges.push({ id: `session:${JSON.stringify([app.id, endpointId])}`, source: app.id, target: endpointId,
                sourceHandle: 'session', targetHandle: 'session', className: 'midi-session-edge',
                ariaLabel: label, selectable: false, deletable: false });
        }
    }

    const endpoints = graphNodes.map(node => {
        const reason = node.kind === 'router' || node.kind === 'bridge' ? 'Synchronized domain' : linkedNodeIds.has(node.id) ? 'Connected' : activeNodeIds.includes(node.id) ? 'Active' : '';
        return { id: node.id, label: node.label, required: !!reason, reason,
            visible: !!reason || preferences.placed.includes(node.id) };
    });
    const toggleEndpoint = (id, checked) => setPreferences(current => ({ ...current,
        placed: checked ? [...new Set([...current.placed, id])] : current.placed.filter(value => value !== id) }));
    const autoArrange = () => {
        const measured = new Map(getNodes().map(node => [node.id, node.measured]));
        const arranged = arrangePatchbayNodes(flowNodes.map(node => ({
            ...node, measured: measured.get(node.id) || { width: readThemeNumber('--length-320') },
        })), flowEdges);
        setLayout(current => ({ ...current, ...Object.fromEntries(arranged.map(node => [node.id, node.position])) }));
        setLayoutRevision(current => current + 1);
    };
    const saveProfile = name => {
        const positions = Object.fromEntries(getNodes().filter(node => node.id !== 'midi-synchronized-domain' &&
            !node.id.startsWith('midi-boundary:')).map(({ id, position }) => [id, position]));
        setPreferences(current => ({ ...current, profiles: [
            ...current.profiles.filter(profile => profile.name.toLowerCase() !== name.toLowerCase()),
            { name, placed: current.placed, widgets, layout: { ...layout, ...positions },
                blocks: current.blocks, cables: current.cables },
        ] }));
    };
    const loadProfile = name => {
        const profile = preferences.profiles.find(item => item.name === name);
        if (!profile) return;
        setPreferences(current => ({ ...current, placed: profile.placed,
            blocks: profile.blocks || {}, cables: profile.cables || {} }));
        setWidgets(profile.widgets);
        setLayout(profile.layout);
        setLayoutRevision(current => current + 1);
        setDialog(null);
    };

    const isValidConnection = connection =>
        connection.sourceHandle?.startsWith('out:') && connection.targetHandle?.startsWith('in:') &&
        (connection.targetHandle === WIDGET_HANDLE || validMidiRoute(connection.sourceHandle.slice(4), connection.targetHandle.slice(3)));
    const assignWidget = (widgetId, portId) =>
        setWidgets(current => current.map(widget => widget.id === widgetId ? { ...widget, portId } : widget));
    const onConnect = connection => {
        if (!isValidConnection(connection) || busy) return;
        const source = connection.sourceHandle.slice(4);
        if (connection.targetHandle === WIDGET_HANDLE) {
            assignWidget(connection.target.slice('bpm:'.length), source);
            return;
        }
        apply(withRoute(configuration, source, connection.targetHandle.slice(3)));
    };

    // The menu is fixed-positioned, like the audio patchbay menu.
    const openMenu = (event, kind, id) => {
        if (kind === 'edge' && (id?.startsWith('session:') || id?.startsWith('assignment:'))) return;
        menuTrigger.current = event.target?.closest('[tabindex]') || graphRef.current;
        const bounds = menuTrigger.current?.getBoundingClientRect();
        setMenu({ kind, id, x: event.clientX ?? bounds?.left ?? 0, y: event.clientY ?? bounds?.top ?? 0 });
    };
    const menuAction = action => { setMenu(null); action(); };
    const widgetChoices = sourcePorts(midi).map(port => {
        const clock = portObservation(port, observations).clock;
        return { id: port.id, label: `${portLabel(port.id)}${clock?.running ? ` · clock ${formatBpm(clock)} BPM` : ''}` };
    });
    const addWidget = portId => setDialog({ kind: 'widget', widget: null,
        suggested: portId || suggestedClockPort(midi, observations) });

    const contextNode = menu?.kind === 'node' ? graphNodes.find(node => node.id === menu.id) || appNodes.find(node => node.id === menu.id) : null;
    const contextWidget = menu?.kind === 'node' && menu.id.startsWith('bpm:')
        ? widgets.find(widget => widgetNodeId(widget.id) === menu.id) : null;
    const contextRoute = menu?.kind === 'edge' && menu.id.startsWith('route:')
        ? configuration.routes.find(route => `route:${route.id}` === menu.id) : null;
    const contextWidgetEdge = menu?.kind === 'edge' && menu.id.startsWith('widget:')
        ? widgets.find(widget => `widget:${widget.id}` === menu.id) : null;
    const contextVirtual = contextNode?.kind === 'application'
        ? configuration.virtualPorts.find(port => port.id === contextNode.resourceId) : null;
    const contextPort = contextVirtual ? portById.get(`midi:virtual:${contextVirtual.id}`) : null;
    const contextMonitorPort = contextPort || contextNode?.ports.find(port => port.side === 'source')?.portRef || null;
    const firstSource = node => node?.ports.find(port => port.side === 'source')?.id;

    const masterPortId = learnedClock ? configuration.engineClock?.learn?.beat?.port ?? engineClock.learnedSignals?.beat?.port
        : engineClock?.source;
    const clockInputs = (midi?.ports || []).filter(port => port.source && port.id !== ENGINE_CLOCK_PORT &&
        portObservation(port, observations).clock?.running);
    const otherClockInputs = clockInputs.filter(port => port.id !== masterPortId);
    const unavailable = midi && !midi.available;
    const unavailableMessage = unavailable
        ? `Windows MIDI Services (Windows.Devices.Midi2) is not available on this machine. This version has no legacy MIDI fallback.${midi.error ? ` ${midi.error}` : ''}`
        : '';

    return <section className="section patchbay midi-workspace" aria-label="MIDI patchbay">
        <div className="workspace-heading"><div><h2>MIDI</h2>
            <p>MIDI 1.0 endpoints through Windows MIDI Services. Use a source block’s context menu to monitor incoming messages.</p></div>
            <div className="midi-status" role="status">
                {busy ? 'Applying…' : unavailable ? `MIDI unavailable · ${unavailableMessage}` :
                    midi ? `${flowNodes.length} block${flowNodes.length === 1 ? '' : 's'} · ${configuration.routes.length} connection${configuration.routes.length === 1 ? '' : 's'}` : 'Loading…'}
                {midi?.available && engineClock && <div className="midi-clock-master">
                    {linkClock ? `${engineClock.mode === 'link' ? 'Ableton Link → MIDI Clock' : `Mixxx (${portLabel(masterPortId)}) → Ableton Link`} · Link peers: ${engineClock.linkPeers ?? 0}`
                        : externalTransport ? `Selected clock input: ${masterPortId ? portLabel(masterPortId) : 'Unknown port'}` : 'MIDI clock master: Engine (manual)'}
                    {learnedClock && ' · MIDI Learn'}
                    {engineClock.mode === 'midi-clock' && !clockInputs.some(port => port.id === masterPortId) && ' · waiting for clock ticks'}
                </div>}
                {otherClockInputs.length > 0 && <div>Clock ticks on other inputs: {otherClockInputs.map(port => portLabel(port.id)).join(', ')}</div>}
                {referenceClock && <div className="midi-reference-clock">{referenceClockLabel(referenceClock)}</div>}
            </div></div>
        {error && <p className="notice midi-error" role="alert">{error}</p>}
        <MidiGraphToolbar endpoints={endpoints} profileCount={preferences.profiles.length}
            onClocks={midi?.available && !busy ? event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'clock-outputs' }); } : null}
            onProfiles={event => { menuTrigger.current = event.currentTarget; setDialog({ kind: 'profiles' }); }} onToggle={toggleEndpoint} onRefresh={refresh}
            viewport={{ hasNodes: flowNodes.length > 0, onZoomOut: () => zoomOut(), onZoomIn: () => zoomIn(),
                onRecenter: () => fitView(midiFitOptions), onAutoArrange: autoArrange }} />
        <div className="midi-graph-area">
        <div className="patchbay-flow midi-flow" role="region" aria-label="MIDI connections" ref={graphRef} tabIndex="0"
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
                onSavePosition={(id, position) => setLayout(current => ({ ...current, [id]: { x: position.x, y: position.y } }))}
                onPaneContextMenu={event => openMenu(event, 'pane')}
                onNodeContextMenu={(event, id) => openMenu(event, 'node', id)}
                onEdgeContextMenu={(event, id) => openMenu(event, 'edge', id)} />
            {midi && !flowNodes.length && <div className="patchbay-flow-empty" role="status">
                {unavailable ? <><strong>MIDI is unavailable</strong><span>{unavailableMessage}</span></> :
                    <><strong>No MIDI block on the graph</strong><span>Select an endpoint from the toolbar or add a loopback from the graph menu.</span></>}
            </div>}
        </div>
        {monitorPorts.length > 0 && <aside className={`midi-monitor-panel${monitorOpen ? ' open' : ''}`} aria-label="MIDI monitor">
            <button type="button" aria-expanded={monitorOpen} aria-controls="midi-monitor-content"
                onClick={() => setMonitorOpen(open => !open)}>{monitorOpen ? 'Collapse monitor' : 'Expand monitor'}</button>
            <div id="midi-monitor-content" hidden={!monitorOpen}>
                {monitorOpen && monitorPorts.map(monitorPort => <section key={monitorPort.id} aria-label={`Monitor · ${monitorPort.name}`}>
                    <div className="midi-monitor-heading">
                        <h3>{monitorPort.name}</h3>
                        <button type="button" aria-label={`Remove monitor for ${monitorPort.name}`}
                            onClick={() => setMonitorPorts(ports => ports.filter(port => port.id !== monitorPort.id))}>Remove</button>
                    </div>
                    <MidiMonitor current={midi?.ports?.find(port => port.id === monitorPort.id) || { recentMessages: [] }}
                        capture={captures.get(monitorPort)} />
                </section>)}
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
            {menu.kind === 'pane' && <>
                <button type="button" role="menuitem" disabled={busy || unavailable}
                    onClick={() => menuAction(() => setDialog({ kind: 'port', port: null }))}>Add MIDI loopback…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() => addWidget())}>Add BPM display…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(refresh)}>Refresh MIDI ports</button>
            </>}
            {contextNode && <>
                <strong>{contextNode.label}</strong>
                {contextNode.kind !== 'router' && <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setDialog({ kind: 'appearance', mode: 'block', node: contextNode }))}>Appearance…</button>}
                {contextNode.kind === 'router' && <>
                    <button type="button" role="menuitem" disabled={busy || !midi?.available}
                        onClick={() => menuAction(() => setDialog({ kind: 'bridge' }))}>Assign ports…</button>
                    <button type="button" role="menuitem" disabled={busy || !midi?.available}
                        onClick={() => menuAction(() => apply({ ...configuration, bridge: { ...bridge, enabled: !bridge.enabled } }))}>
                        {bridge.enabled ? 'Disable bridge' : 'Enable bridge'}</button>
                    <hr />
                    <button type="button" role="menuitem" onClick={() => menuAction(() => setDialog({ kind: 'bridge-help' }))}>Help: MIDI time bridge</button>
                </>}
                {contextNode.kind === 'linkBridge' && <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => setDialog({ kind: 'clock-source' }))}>MIDI clock source…</button>}
                {contextNode.kind === 'engineClock' && <>
                    {externalTransport && !linkClock && <span>Use the external MIDI source to start or stop the clock.</span>}
                    <button type="button" role="menuitem" disabled={busy || externalTransport || engineClock?.running || !referenceClock || referenceClock.source === 'none'}
                        title={referenceClock?.source === 'none' ? 'Start audio first: the clock counts the reference clock samples' : undefined}
                        onClick={() => menuAction(() => setClock({ transport: 'start' }))}>Start clock</button>
                    <button type="button" role="menuitem" disabled={busy || externalTransport || engineClock?.running || !referenceClock || referenceClock.source === 'none'}
                        onClick={() => menuAction(() => setClock({ transport: 'continue' }))}>Continue clock</button>
                    <button type="button" role="menuitem" disabled={busy || externalTransport || !engineClock?.running}
                        onClick={() => menuAction(() => setClock({ transport: 'stop' }))}>Stop clock</button>
                    <button type="button" role="menuitem" disabled={busy || externalTransport}
                        onClick={() => menuAction(() => setDialog({ kind: 'tempo' }))}>Set tempo…</button>
                    <button type="button" role="menuitem" disabled={busy}
                        onClick={() => menuAction(() => setDialog({ kind: 'clock-source' }))}>MIDI clock source…</button>
                    <button type="button" role="menuitem" disabled={busy}
                        onClick={() => menuAction(() => setDialog({ kind: 'midi-learn' }))}>MIDI Learn clock…</button>
                </>}
                {contextVirtual && <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => setDialog({ kind: 'port', port: contextVirtual }))}>Edit MIDI loopback…</button>}
                {contextMonitorPort && <button type="button" role="menuitem"
                    onClick={() => menuAction(() => {
                        setMonitorPorts(ports => ports.some(port => port.id === contextMonitorPort.id) ? ports : [...ports, contextMonitorPort]);
                        setMonitorOpen(true);
                    })}>Monitor incoming MIDI…</button>}
                {firstSource(contextNode) && <button type="button" role="menuitem"
                    onClick={() => menuAction(() => addWidget(firstSource(contextNode)))}>Add BPM display for this block…</button>}
                {contextVirtual && <button type="button" role="menuitem" disabled={busy || !contextPort}
                    onClick={() => menuAction(async () => {
                        const reason = loopbackInUse(configuration, contextPort, monitorPorts, widgets);
                        if (reason) { setError(reason); return; }
                        if (await apply(withoutApplicationPort(configuration, contextVirtual.id)))
                            toggleEndpoint(applicationNodeId(contextVirtual.id), false);
                    })}>Remove MIDI loopback</button>}
            </>}
            {contextWidget && <>
                <strong>BPM display</strong>
                <button type="button" role="menuitem"
                    onClick={() => menuAction(() => setDialog({ kind: 'widget', widget: contextWidget }))}>Assign to a port…</button>
                <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setWidgets(current => current.filter(widget => widget.id !== contextWidget.id)))}>Remove BPM display</button>
            </>}
            {contextRoute && <>
                <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => setDialog({ kind: 'route', route: contextRoute }))}>Connection properties…</button>
                {portOwner.get(contextRoute.source) && <button type="button" role="menuitem" onClick={() => menuAction(() =>
                    setDialog({ kind: 'appearance', mode: 'cable', route: contextRoute,
                        node: portOwner.get(contextRoute.source) }))}>Appearance…</button>}
                <button type="button" role="menuitem" disabled={busy}
                    onClick={() => menuAction(() => apply(withoutRoute(configuration, contextRoute.id)))}>Delete connection</button>
            </>}
            {contextWidgetEdge && <button type="button" role="menuitem"
                onClick={() => menuAction(() => assignWidget(contextWidgetEdge.id, ''))}>Unassign BPM display</button>}
        </div>, document.body)}
        {scanning && midi && <ClockOutputs midi={midi} configuration={configuration} reference={referenceClock}
            engineClock={engineClock} busy={busy} error={error} onClose={() => setDialog(null)}
            onSave={async next => { if (await apply(next)) setDialog(null); }} />}
        {dialog?.kind === 'profiles' && <Modal label="MIDI graph profiles" onClose={() => setDialog(null)}>
            <MidiGraphProfiles profiles={preferences.profiles} onSave={saveProfile} onLoad={loadProfile}
                onShowPreset={all => {
                    setPreferences(current => ({ ...current, placed: all ? graphNodes.map(node => node.id) : activeNodeIds }));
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
        {dialog?.kind === 'bridge-help' && <Modal label="MIDI time bridge" onClose={() => setDialog(null)}>
            <p className="hint">Assign ordinary device or application ports to create internal ports in the synchronized MIDI domain.
                Each internal port keeps the capability of its ordinary port. No Windows MIDI device is created.</p>
            <p className="hint">Incoming messages are positioned on the audio reference clock. Outgoing messages are scheduled on that clock;
                late messages leave at once. Timing is automatic.</p>
            <p className="hint">Connect internal ports inside the domain. Ordinary direct connections stay outside it and are not synchronized.
                Disable the bridge to suspend its passages while keeping assignments. Disconnect an internal port before removing its assignment.</p>
            <p className="hint">Timox usage tags explain the engine’s known role on ordinary ports. They are not connections.
                “Port open” means the API does not expose a more precise purpose. Hover a tag for details.</p>
        </Modal>}
        {dialog?.kind === 'bridge' && <BridgeAssignmentsDialog bridge={bridge} routes={configuration.routes} ports={midi?.ports || []}
            onClose={() => setDialog(null)} onSave={async next => {
                if (await apply({ ...configuration, bridge: next })) setDialog(null);
            }} />}
        {dialog?.kind === 'port' && <ApplicationPortDialog port={dialog.port}
            takenIds={new Set(configuration.virtualPorts.map(port => port.id))}
            onClose={() => setDialog(null)}
            onSave={async port => {
                setDialog(null);
                if (await apply(withApplicationPort(configuration, port))) toggleEndpoint(applicationNodeId(port.id), true);
            }} />}
        {dialog?.kind === 'route' && <RouteDialog route={dialog.route}
            status={statusById[dialog.route.id]}
            title={`${portLabel(dialog.route.source)} → ${dialog.route.destination.startsWith(VIRTUAL_PREFIX)
                ? `${portOwner.get(dialog.route.destination)?.label || dialog.route.destination} Out`
                : portLabel(dialog.route.destination)}`}
            onClose={() => setDialog(null)}
            onDelete={() => { setDialog(null); apply(withoutRoute(configuration, dialog.route.id)); }}
            onSave={route => { setDialog(null); apply(withUpdatedRoute(configuration, route)); }} />}
        {dialog?.kind === 'tempo' && <TempoDialog bpm={engineClock?.bpm} onClose={() => setDialog(null)}
            onSave={bpm => { setDialog(null); setClock({ bpm }); }} />}
        {dialog?.kind === 'clock-source' && <ClockSourceDialog ports={midi?.ports || []} source={engineClock?.mode === 'link' ? 'link'
            : engineClock?.mode === 'mixxx-link' ? `mixxx-link:${engineClock.source}` : engineClock?.source}
            onClose={() => setDialog(null)}
            onSave={source => { setDialog(null); setClock({ source }); }} />}
        {dialog?.kind === 'midi-learn' && <MidiLearnDialog api={api} engineClock={engineClock} ports={midi?.ports || []}
            onChanged={next => setMidi(next)} onClose={() => setDialog(null)} />}
        {dialog?.kind === 'widget' && <WidgetDialog widget={dialog.widget} choices={widgetChoices} suggested={dialog.suggested}
            onClose={() => setDialog(null)}
            onSave={portId => {
                const target = dialog.widget;
                setDialog(null);
                if (target) assignWidget(target.id, portId);
                else setWidgets(current => [...current, { id: `w${Date.now().toString(36)}${current.length}`, portId }]);
            }} />}
    </section>;
}
