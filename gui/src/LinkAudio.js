import React, { useState } from 'react';

export default function LinkAudio({ link, engine, groups, routes = [], focus, disabled, send }) {
    const [name, setName] = useState('');
    const [offset, setOffset] = useState('80');
    const audio = link?.audio;
    const change = (op, args = {}) => send({ audio: { op, revision: link.audioRevision, ...args } });
    const ready = audio?.running && !audio.error;
    const validOffset = Number.isInteger(+offset) && +offset >= 1 && +offset <= 500;
    function path(route) {
        const source = groups.sources.find(g => g.endpoints.some(e => e.id === route.sourceEndpointId));
        const destination = groups.destinations.find(g => g.endpoints.some(e => e.id === route.destinationEndpointId));
        if (!source || !destination) return null;
        return { source, destination, id: source.id + '|' + destination.id };
    }
    function branch(sending) {
        const flow = sending ? audio.publish : audio.subscribe;
        if (!flow) return null;
        const pairs = new Map();
        for (const route of routes) {
            const pair = path(route);
            if (!pair) continue;
            const port = sending ? pair.destination : pair.source;
            if (port.clientPid === audio.pid && port.clientProcessStart === audio.processStart) pairs.set(pair.id, pair);
        }
        return <article>
            <strong>{sending ? 'TimoxMidiModule In 1/2 → ' + flow.name : flow.id + ' → TimoxMidiModule Out 1/2'}</strong>
            <p>{flow.error || (flow.active ? 'Active' : 'No recent audio')} · {flow.frames} frames · {flow.signalBlockFrames} frames in signal blocks
                {' · '}{flow.rejectedBlocks} rejected blocks
                {!sending && <> · {flow.offsetMs} ms offset · {flow.receivedFrames} received · {flow.silencedFrames} missing frames silenced</>}</p>
            {[...pairs.values()].map(pair => <button key={pair.id} onClick={() => focus(pair.id)}>
                Isolate {pair.source.label} → {pair.destination.label}</button>)}
            {!pairs.size && <p>Connect ports manually in Routing.</p>}
            <button disabled={disabled} onClick={() => change(sending ? 'unpublish' : 'unsubscribe')}>
                {sending ? 'Unpublish' : 'Unsubscribe'}</button>
        </article>;
    }
    return <section>
        <h3>Available channels</h3>
        <p>Names are unverified. Choose a channel by ID.</p>
        <label>Receive offset (ms) <input type="number" min="1" max="500" value={offset}
            onChange={event => setOffset(event.target.value)} /></label>
        {Object.entries(link?.channelProviders || {}).map(([peer, provider]) =>
            <div key={peer}><strong>{provider.peerName} · {peer}</strong>
                {provider.ids?.map((id, i) => <p key={id}>{provider.channels[i]} · {id}{' '}
                    <button disabled={disabled || !ready || !!audio.subscribe || !validOffset}
                        onClick={() => change('subscribe', { id, offsetMs: +offset })}>Subscribe</button></p>)}</div>)}
        <h3>Active audio · Link 5 beta</h3>
        {audio === undefined ? <p>Start the MIDI module and enable standalone Link for audio.</p> :
            !audio ? <button disabled={disabled || engine?.sampleRate !== 48000 || !engine.bufferFrames}
                onClick={() => change('open', { frames: engine.bufferFrames })}>Open stereo ports at 48 kHz</button> :
                <>
                    <p>TimoxMidiModule · PID {audio.pid} · stereo PCM16 · 48 kHz · {audio.frames} frames · {audio.missedFrames} missed
                        {' · '}{audio.error || (ready ? 'Ready' : 'Attaching')}</p>
                    {branch(true)}{branch(false)}
                    {!audio.publish && <fieldset disabled={disabled || !ready}>
                        <label>Channel name <input value={name} onChange={event => setName(event.target.value)} /></label>
                        <p>Publishing shares In 1/2 with all subscribers in the session. Check Routing first.</p>
                        <button disabled={!name.trim()} onClick={() => change('publish', { name, shareSession: true })}>Publish to session</button>
                    </fieldset>}
                    <button disabled={disabled} onClick={() => change('close')}>Close ports and stop both flows</button>
                </>}
    </section>;
}
