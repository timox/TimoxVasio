import React, { useState } from 'react';

export default function LinkAudio({ sendOnly = false, link, engine, groups, routes = [], focus, disabled, send }) {
    const [name, setName] = useState('');
    const [offset, setOffset] = useState('80');
    const audio = link?.audio;
    const change = (op, args = {}) => send({ audio: { op, revision: link.audioRevision, ...args } });
    const ready = audio?.running && !audio.error;
    const validOffset = Number.isInteger(+offset) && +offset >= 1 && +offset <= 500;
    const formatReady = engine?.state === 'running' && engine.sampleRate === 48000 &&
        Number.isInteger(engine.bufferFrames) && engine.bufferFrames >= 1 && engine.bufferFrames <= 4096;
    const matches = port => port.clientPid === audio.pid && port.clientProcessStart === audio.processStart;
    const paths = audio ? routes.flatMap(route => {
        const source = groups.sources.find(g => g.endpoints.some(e => e.id === route.sourceEndpointId));
        const destination = groups.destinations.find(g => g.endpoints.some(e => e.id === route.destinationEndpointId));
        if (!source || !destination) return [];
        const input = destination.endpoints.find(e => e.id === route.destinationEndpointId);
        const output = source.endpoints.find(e => e.id === route.sourceEndpointId);
        return [{ source, destination, id: source.id + '|' + destination.id, input, output, route }];
    }) : [];
    const inputs = paths.filter(pair => matches(pair.destination) && [1, 2].includes(pair.input.channel));
    const canShare = inputs.some(pair => !pair.route.mute);
    function branch(sending) {
        const flow = sending ? audio.publish : audio.subscribe;
        if (!flow) return null;
        const pairs = new Map();
        for (const pair of paths) {
            const port = sending ? pair.destination : pair.source;
            if (matches(port)) pairs.set(pair.id, pair);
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
        {!sendOnly && <>
            <h3>Available channels</h3>
            <p>Names are unverified. Choose a channel by ID.</p>
            <label>Receive offset (ms) <input type="number" min="1" max="500" value={offset}
                onChange={event => setOffset(event.target.value)} /></label>
            {Object.entries(link?.channelProviders || {}).map(([peer, provider]) =>
                <div key={peer}><strong>{provider.peerName} · {peer}</strong>
                    {provider.ids?.map((id, i) => <p key={id}>{provider.channels[i]} · {id}{' '}
                        <button disabled={disabled || !ready || !!audio.subscribe || !validOffset}
                            onClick={() => change('subscribe', { id, offsetMs: +offset })}>Subscribe</button></p>)}</div>)}
        </>}
        <h3>{sendOnly ? 'Stereo send · Ableton Link Audio 5 beta' : 'Active audio · Link 5 beta'}</h3>
        {sendOnly && link && <p>{link.peers} Link peers · Refresh status to check the ports and counters.</p>}
        {sendOnly && !formatReady && <p>Start the engine at 48 kHz with 1–4096 frames per block.</p>}
        {audio === undefined ? <p>Start the MIDI module and enable standalone Link for audio.</p> :
            !audio ? <button disabled={disabled || !formatReady}
                onClick={() => change('open', { frames: engine.bufferFrames })}>Open stereo ports at 48 kHz</button> :
                <>
                    <p>TimoxMidiModule · PID {audio.pid} · stereo PCM16 · 48 kHz · {audio.frames} frames · {audio.missedFrames} missed
                        {' · '}{audio.error || (ready ? 'Ready' : 'Attaching')}</p>
                    {sendOnly && formatReady && engine.bufferFrames !== audio.frames &&
                        <p role="alert">Engine block size changed to {engine.bufferFrames} frames. Close and reopen the ports.</p>}
                    {sendOnly && <div className="ls-columns">
                        <section>
                            <div className="ls-actions"><h3>Engine inputs</h3>
                                <button onClick={() => focus('')}>Open Routing</button></div>
                            <p>Route a source to TimoxMidiModule In 1/2. Unmute at least one input to publish.</p>
                            {[1, 2].map(channel => {
                                const wired = inputs.filter(pair => pair.input.channel === channel);
                                return <div key={channel}><strong>In {channel} · {channel === 1 ? 'Left' : 'Right'}</strong>
                                    {!wired.length && <p>No active route</p>}
                                    {wired.map(({ route, source, output }) => <p key={route.id}>
                                        {source.label} · {output.name} · {route.mute ? 'Muted' : route.gainDb + ' dB'}
                                    </p>)}
                                </div>;
                            })}
                        </section>
                        <section>
                            <h3>Receive on the same network</h3>
                            <p>On another Link Audio participant, subscribe to the channel published by TimoxVasio.</p>
                            <p>On the Linux relay, find the channel ID with <code>timox-link linux list</code>.
                                Replace ID in this example with that value (stereo, 80 ms offset).</p>
                            <code>timox-link linux subscribe ID 2 80</code>
                            <p>Peer and frame counts do not confirm reception.</p>
                        </section>
                    </div>}
                    {branch(true)}{!sendOnly && branch(false)}
                    {!audio.publish && <fieldset className="ls-entry" disabled={disabled || !ready ||
                        (sendOnly && (!formatReady || engine.bufferFrames !== audio.frames || !canShare))}>
                        <label>Channel name <input value={name} onChange={event => setName(event.target.value)} /></label>
                        <p>Publishing shares In 1/2 with all subscribers in the session. Check Routing first.</p>
                        <button disabled={!name.trim()} onClick={() => change('publish', { name, shareSession: true })}>Publish to session</button>
                    </fieldset>}
                    {sendOnly && audio.subscribe ? <p>Reception is active. Manage shared ports in Ableton Link.</p> :
                        <button disabled={disabled} onClick={() => change('close')}>
                            {sendOnly ? 'Close ports and stop sending' : 'Close ports and stop both flows'}</button>}
                </>}
    </section>;
}
