import React, { useEffect, useRef, useState } from 'react';
import LinkAudio from './LinkAudio';
import { TapTempo } from 'tempo-tap';
import { engineClient } from './engine-client';
import LinkSession, { useLinkSession } from './LinkSession';

import { actualPort, isTimoxPort, liveMidiPort, LINK_MIXXX_PORT, withRoute, withUpdatedRoute } from './midi-model';

const groups = midi => midi.ports.filter(port => isTimoxPort(port) && liveMidiPort(port) && port.source && port.destination);
const groupName = port => port.name + ' · Group ' + port.group;

function MixxxConnection({ Modal, api, peer, onChange, disabled, moduleState }) {
    const [midi, setMidi] = useState(null);
    const [id, select] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const config = midi?.configuration;
    const selected = id && groups(midi).find(port => port.id === id);
    const destination = route => actualPort(config.bridge, route.destination);
    const existing = id && config?.routes.find(route => route.source === LINK_MIXXX_PORT && destination(route) === id);
    const conflicts = id && config ? config.routes.filter(route => route !== existing && route.enabled !== false &&
        (route.source === LINK_MIXXX_PORT || destination(route) === id || actualPort(config.bridge, route.source) === id)) : [];
    const label = key => midi.ports.find(port => port.id === actualPort(config.bridge, key))?.name || key;

    async function configure(action) {
        setBusy(true);
        setError('');
        try {
            const current = await api.getMidi();
            if (!current.available || !current.configuration) throw new Error(current.error || 'MIDI unavailable.');
            if (action === 'choose') {
                if (!peer && !groups(current).length) throw new Error('Enable a TimoxVasio duplex group in MIDI ports and groups.');
                setMidi(current);
                select('');
                return;
            }
            const previous = current.configuration;
            const active = previous.routes.find(r => r.mixxxPeer && r.enabled !== false);
            let next;
            if (action === 'disconnect') {
                if (!active || active.destination !== peer.port) throw new Error('Mixxx connection changed. Check the current group.');
                next = withUpdatedRoute(previous, { ...active, enabled: false });
            } else {
                if (JSON.stringify(previous) !== JSON.stringify(config) ||
                        !groups(current).some(port => port.id === id && groupName(port) === groupName(selected)))
                    throw new Error('MIDI configuration changed. Cancel and select the group again.');
                next = existing ? previous : withRoute(previous, LINK_MIXXX_PORT, id);
                const route = existing || next.routes[next.routes.length - 1];
                next = withUpdatedRoute(next, { ...route, enabled: true, mixxxPeer: true });
                if (conflicts.length) next.routes = next.routes.map(r =>
                    conflicts.some(other => other.id === r.id) ? { ...r, enabled: false } : r);
            }
            await api.replaceMidiConfiguration(next);
            select('');
            setMidi(null);
            onChange();
        } catch (e) { setError(e.message); }
        finally { setBusy(false); }
    }

    const trigger = useRef(null);
    const menu = useRef(null);
    useEffect(() => {
        if (midi && !id) menu.current?.querySelector('button')?.focus();
    }, [midi, id]);
    const close = () => {
        if (busy) return;
        select('');
        setMidi(null);
        setError('');
        trigger.current?.focus();
    };
    const open = event => {
        event.preventDefault();
        if (!disabled && !busy) configure('choose');
    };
    if (moduleState !== 'running') return <p>Start the MIDI module to connect Mixxx.</p>;
    return <fieldset disabled={disabled || busy} onContextMenu={open}>
        {peer && <p>{peer.port}</p>}
        <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={!!midi && !id} onClick={open}>
            {peer ? 'Mixxx connection…' : 'Connect Mixxx'}</button>
        {midi && !id && <div role="menu" aria-label="Mixxx connection" className="patchbay-context-menu midi-context-menu"
            ref={menu} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMidi(null); }}
            onKeyDown={event => {
                if (event.key === 'Escape') close();
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const items = [...event.currentTarget.querySelectorAll('button')];
                    items[(items.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
                }
            }}>
            {peer ? <button type="button" role="menuitem" onClick={() => configure('disconnect')}>Disconnect Mixxx</button>
                : groups(midi).map(port => <button key={port.id} type="button" role="menuitem"
                    onClick={() => select(port.id)}>{groupName(port)}</button>)}
        </div>}
        {id && <Modal label="Connect Mixxx" onClose={close}>
            <p>Enable Mixette Link Peer on {groupName(selected)} in Mixxx → Preferences → Controllers.</p>
            {existing && <p>Use the existing Link route as a dedicated bidirectional connection.</p>}
            {conflicts.length > 0 && <><p>Connecting will disable these MIDI routes. Disconnecting leaves them disabled.</p>
                <ul>{conflicts.map(r => <li key={r.id}>{label(r.source)} → {label(r.destination)} ({r.id})</li>)}</ul></>}
            {error && <p role="alert">{error}</p>}
            <button type="button" disabled={busy || disabled} onClick={() => configure('connect')}>
                {conflicts.length ? 'Disable listed routes and connect' : 'Connect'}</button>
        </Modal>}
        {!id && error && <p role="alert">{error}</p>}
    </fieldset>;
}

export default function LinkWorkspace({ sendOnly = false, engine, groups, routes, focus, traktorClients, canEdit, Modal, moduleState, onOverview, api = engineClient }) {
    const [link, setLink] = useState(null);
    const [error, setError] = useState('');
    const [readError, setReadError] = useState('');
    const [refresh, requestRefresh] = React.useReducer(n => n + 1, 0);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState('');
    const [tapping, setTapping] = useState(false);
    const taps = useRef({ ...TapTempo, timeContainer: [] });
    const timer = useRef();
    const session = useLinkSession(null, link, !link, !sendOnly);
    const waiting = link?.startInMs != null;
    const enabled = link?.standalone && !link.publisher && canEdit;
    useEffect(() => {
        const tapper = taps.current;
        tapper.clear();
        setTapping(false);
        return () => clearTimeout(timer.current);
    }, [enabled]);

    // The sender reads a snapshot on entry or explicit refresh. It never samples phase.
    const [reading, setReading] = useState(false);
    const pauseSampling = !sendOnly && busy;
    // Phase is sampled from the SDK only while this view is mounted. A write
    // invalidates any older read. Never extrapolate a beat from a UI timer.
    useEffect(() => {
        if (pauseSampling) return;
        if (sendOnly) setReading(true);
        let cancelled = false, timeout;
        const read = async () => {
            try {
                const state = await api.getLink();
                if (cancelled) return;
                setReadError('');
                setLink(state);
                if (!sendOnly && state.enabled) timeout = setTimeout(read, 80);
            } catch (e) {
                if (!cancelled) { setLink(null); setReadError(e.message); }
            } finally {
                if (sendOnly && !cancelled) setReading(false);
            }
        };
        read();
        return () => { cancelled = true; clearTimeout(timeout); };
    }, [api, pauseSampling, moduleState, refresh, sendOnly]);

    async function send(change) {
        setBusy(true);
        setError('');
        try { setLink(await api.setLink(change)); setDraft(''); if (!sendOnly) requestRefresh(); }
        catch (e) { setError(e.message); }
        finally { setBusy(false); }
    }

    function tap() {
        clearTimeout(timer.current);
        const bpm = taps.current.tap();
        setTapping(true);
        timer.current = setTimeout(() => { taps.current.clear(); setTapping(false); }, 3100);
        if (bpm === -1) return;
        if (bpm >= 20 && bpm <= 300) send({ bpm });
        else { taps.current.clear(); setError('Tap between 20 and 300 BPM.'); }
    }

    if (sendOnly) return <main className="main-content"><section className="section link-workspace link-session">
        <div className="workspace-heading"><h2>Link Audio</h2>
            <button disabled={busy || reading} onClick={requestRefresh}>Refresh status</button>
        </div>
        <p>Send engine inputs at their original speed. Session tempo and Start/Stop do not control the audio.</p>
        {readError && <p role="alert">{readError}</p>}
        {error && <p role="alert">{error}</p>}
        {moduleState !== 'running' ? <p>Start the MIDI module to use its Link Audio ports.</p> :
            !link ? null : !link.standalone ? <button disabled={busy || reading || !canEdit}
                onClick={() => send({ standalone: true })}>Enable standalone Link</button> :
                <LinkAudio sendOnly link={link} engine={engine} groups={groups} routes={routes} focus={focus}
                    disabled={busy || reading || !canEdit} send={send} />}
    </section></main>;

    return <main className="main-content"><section className="section link-workspace">
        <div className="workspace-heading"><h2>Ableton Link</h2>
            <label><input type="checkbox" checked={!!link?.standalone} disabled={!canEdit || busy || !link}
                onChange={event => send({ standalone: event.target.checked })} /> Standalone Link</label>
        </div>
        <h3>Synchronization</h3>
        {link && !link.standalone && <p>Enable Standalone Link to control the transport.</p>}
        {link?.publisher && <p role="status">Tempo controlled by {link.publisher}. Release this source in MIDI to take control.</p>}
        {readError && <p role="alert">{readError}{' '}
            <button type="button" onClick={requestRefresh}>Refresh Link</button></p>}
        {error && <p role="alert">{error}</p>}
        <fieldset className="ls-entry" disabled={!enabled || busy}>
            <form className="ls-entry" onSubmit={event => { event.preventDefault(); send({ bpm: Number(draft) }); }}>
                <label>Tempo (BPM)<input disabled={waiting} type="number" min="20" max="300" step="0.01" required
                    placeholder={String(session.snapshot.bpm ?? '—')} value={draft} onChange={e => setDraft(e.target.value)} /></label>
                <button type="submit" disabled={waiting || !draft}>Set BPM</button>
            </form>
            <button type="button" disabled={waiting} onClick={tap}>Tap Tempo</button>
            <button type="button" disabled={waiting || !!link?.playing} onClick={() => send({ playing: true })}>Start</button>
            <button type="button" disabled={waiting || !!link?.playing}
                onClick={() => send({ startOnBar: true })}>Start on next bar</button>
            <button type="button" disabled={!waiting && !link?.playing}
                onClick={() => send(waiting ? { startOnBar: false } : { playing: false })}>{waiting ? 'Cancel start' : 'Stop'}</button>
            <strong>{waiting ? 'Starting in ' + Math.ceil(link.startInMs) + ' ms' :
                link?.enabled ? link.playing ? 'Playing' : 'Stopped' : 'Disconnected'}</strong>
            {tapping && <span>Tap again to refine tempo</span>}
        </fieldset>
        <div className="ls-actions"><strong>Phase · 4 beats</strong>
            <span>Beat 1 of 4 · Enable Start/Stop Sync in each participating app.</span></div>
        <div className="link-phase" aria-label="Link phase" role="meter" aria-valuemin={0} aria-valuemax={4}
            aria-valuenow={link?.phase ?? 0} aria-valuetext={link?.enabled ? link.phase.toFixed(2) + ' beats' : 'Unavailable'}>
            {[0, 1, 2, 3].map(beat => <div key={beat} data-current={beat === Math.floor(link?.phase)}>
                {beat + 1}<progress max="1" value={Math.min(1, Math.max(0, (link?.phase ?? 0) - beat))} /></div>)}
        </div>
        <LinkAudio link={link} engine={engine} groups={groups} routes={routes} focus={focus}
            disabled={busy || !canEdit} send={send} />
        <LinkSession traktorClients={traktorClients} session={session} storage={window.localStorage} Modal={Modal} onOverview={onOverview}>
            {canEdit && api.getMidi && api.replaceMidiConfiguration &&
                <MixxxConnection Modal={Modal} key={moduleState + (link?.mixxxPeer?.port || '')} api={api} peer={link?.mixxxPeer}
                    disabled={busy || !link} moduleState={moduleState} onChange={requestRefresh} />}
        </LinkSession>
    </section></main>;
}
