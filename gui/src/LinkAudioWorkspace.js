import React, { useEffect, useState } from 'react';
import { engineClient } from './engine-client';
import LinkAudio from './LinkAudio';
import './LinkSession.css';

export default function LinkAudioWorkspace({ api = engineClient, canEdit, ...routing }) {
    const [link, setLink] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const unsubscribe = api.onLinkAudio(setLink);
        api.linkAudio({ op: 'status' }).then(setLink).catch(e => setError(e.message));
        return unsubscribe;
    }, [api]);

    async function send(command) {
        setBusy(true);
        setError('');
        try { await (command.op === 'open-player' ? api.openLinkPlayer() : api.linkAudio(command)); }
        catch (e) { setError(e.message); }
        finally { setBusy(false); }
    }

    return <main className="main-content"><section className="section link-workspace link-session">
        <div className="workspace-heading"><h2>Link Audio</h2>
            <button disabled={busy} onClick={() => send({ op: 'status' })}>Refresh status</button>
        </div>
        <p>This bridge sends and receives independently. Inputs never play directly through outputs. Configure the source player’s musical synchronization in its own window.</p>
        <button disabled={busy || !canEdit || !api.openLinkPlayer} onClick={() => send({ op: 'open-player' })}>Open shared player…</button>
        <p>Select build.json from the SCMixer Link player package to open its waveform and beat grid in a dedicated window. Musical synchronization is enabled in the player.</p>
        {(error || link?.error) && <p role="alert">{error || link.error}</p>}
        {link && <LinkAudio link={link} {...routing} disabled={busy || !canEdit} send={send} />}
    </section></main>;
}
