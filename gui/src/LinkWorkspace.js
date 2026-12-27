import React, { useEffect, useRef, useState } from 'react';
import { TapTempo } from 'tempo-tap';
import { engineClient } from './engine-client';
import LinkSession, { useLinkSession } from './LinkSession';

export default function LinkWorkspace({ canEdit, Modal, moduleState, onOverview, api = engineClient }) {
    const [link, setLink] = useState(null);
    const [error, setError] = useState('');
    const [readError, setReadError] = useState('');
    const [refresh, requestRefresh] = React.useReducer(n => n + 1, 0);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState('');
    const [tapping, setTapping] = useState(false);
    const taps = useRef({ ...TapTempo, timeContainer: [] });
    const timer = useRef();
    const session = useLinkSession(null, link, !link, true);
    const enabled = link?.standalone && !link.publisher && canEdit;
    useEffect(() => {
        const tapper = taps.current;
        tapper.clear();
        setTapping(false);
        return () => clearTimeout(timer.current);
    }, [enabled]);

    // Phase is sampled from the SDK only while this view is mounted. A write
    // invalidates any older read. Never extrapolate a beat from a UI timer.
    useEffect(() => {
        if (busy) return;
        let cancelled = false, timeout;
        const read = async () => {
            try {
                const state = await api.getLink();
                if (cancelled) return;
                setReadError('');
                setLink(state);
                if (state.enabled) timeout = setTimeout(read, 80);
            } catch (e) {
                if (!cancelled) { setLink(null); setReadError(e.message); }
            }
        };
        read();
        return () => { cancelled = true; clearTimeout(timeout); };
    }, [api, busy, moduleState, refresh]);

    async function send(change) {
        setBusy(true);
        setError('');
        try { setLink(await api.setLink(change)); setDraft(''); requestRefresh(); }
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

    return <main className="main-content"><section className="section link-workspace">
        <div className="workspace-heading"><h2>Ableton Link</h2>
            <label><input type="checkbox" checked={!!link?.standalone} disabled={!canEdit || busy || !link}
                onChange={event => send({ standalone: event.target.checked })} /> Standalone Link</label>
        </div>
        <p>{link?.routed ? 'Shared with MIDI. Turning off standalone control keeps the routed session connected.'
            : 'Join the local network without MIDI. Start and Stop are shared with peers using Start Stop Sync.'}</p>
        {link?.mixxxPeer && <p role="status"><strong>Mixxx Link Peer</strong> · {link.mixxxPeer.connected
            ? 'Connected · Deck ' + link.mixxxPeer.deck + (link.mixxxPeer.transport ? ' · Start/Stop shared' : ' · Manual playback')
            : link.mixxxPeer.deck ? 'Joining Link' : 'Waiting for Mixette Link Peer'} · {link.mixxxPeer.port}</p>}
        {link?.publisher && <p role="status">Tempo controlled by {link.publisher}. Release this source in MIDI to take control.</p>}
        {readError && <p role="alert">{readError}{' '}
            <button type="button" onClick={requestRefresh}>Refresh Link</button></p>}
        {error && <p role="alert">{error}</p>}
        <fieldset className="ls-entry" disabled={!enabled || busy}>
            <form className="ls-entry" onSubmit={event => { event.preventDefault(); send({ bpm: Number(draft) }); }}>
                <label>Tempo (BPM)<input type="number" min="20" max="300" step="0.01" required
                    placeholder={String(session.snapshot.bpm ?? '—')} value={draft} onChange={e => setDraft(e.target.value)} /></label>
                <button type="submit" disabled={!draft}>Set BPM</button>
            </form>
            <button type="button" onClick={tap}>Tap Tempo</button>
            <button type="button" disabled={!!link?.playing} onClick={() => send({ playing: true })}>Start</button>
            <button type="button" disabled={!link?.playing} onClick={() => send({ playing: false })}>Stop</button>
            <strong>{link?.enabled ? link.playing ? 'Playing' : 'Stopped' : 'Disconnected'}</strong>
            {tapping && <span>Tap again to refine tempo</span>}
        </fieldset>
        <div className="ls-actions"><strong>Phase · 4 beats</strong>
            <span>Link phase continues while stopped</span></div>
        <div className="link-phase" aria-label="Link phase" role="meter" aria-valuemin={0} aria-valuemax={4}
            aria-valuenow={link?.phase ?? 0} aria-valuetext={link?.enabled ? link.phase.toFixed(2) + ' beats' : 'Unavailable'}>
            {[0, 1, 2, 3].map(beat => <div key={beat} data-current={beat === Math.floor(link?.phase)}>
                {beat + 1}<progress max="1" value={Math.min(1, Math.max(0, (link?.phase ?? 0) - beat))} /></div>)}
        </div>
        <LinkSession session={session} storage={window.localStorage} Modal={Modal} onOverview={onOverview} />
    </section></main>;
}
