import React, { useState } from 'react';
import ChannelMeter from './ChannelMeter';
import './LinkAudio.css';

export default function LinkAudio({ link, engine, groups, meters = {}, routes = [], focus, disabled, send }) {
    const [name, setName] = useState('');
    const [selected, setSelected] = useState('');
    const [offset, setOffset] = useState('80');
    const [delay, setDelay] = useState('');
    const audio = link?.audio;
    const change = (op, args = {}) => send({ op, revision: link.audioRevision, ...args });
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
    if (!audio) return <>
        {!formatReady && <p>Start the engine at 48 kHz with 1–4096 frames per block.</p>}
        <p>Connect an application to In 1/2 to send audio. Subscribe to a remote channel to hear it on Out 1/2.</p>
        <button disabled={disabled || !formatReady}
            onClick={() => change('open', { frames: engine.bufferFrames })}>Open stereo ports at 48 kHz</button>
    </>;
    const { publish: tx, subscribe: rx } = audio;
    const validDelay = Number.isInteger(+delay) && +delay >= 1 && +delay <= 500;
    const available = Object.values(link.channelProviders || {}).flatMap(peer =>
        peer.ids.map((id, i) => ({ id, label: peer.peerName + ' · ' + peer.channels[i] })));
    const channels = available.map(c => available.some(other => other !== c && other.label === c.label)
        ? { ...c, label: c.label + ' · ' + c.id } : c);
    const current = channels.find(c => c.id === rx?.id);
    const target = channels.find(c => c.id === selected);
    const compatible = formatReady && engine.bufferFrames === audio.frames;
    const blocked = disabled || !ready || !compatible;
    const outputs = paths.filter(pair => matches(pair.source) && [1, 2].includes(pair.output.channel));
    const pairs = new Map(paths.filter(p => matches(p.source) || matches(p.destination)).map(p => [p.id, p]));
    const connect = () => change(rx ? 'switch' : 'subscribe',
        { ...(rx && { previousId: rx.id }), id: target.id, offsetMs: +offset });
    function panel(sending) {
        const flow = sending ? tx : rx;
        const port = (sending ? groups.destinations : groups.sources).find(matches);
        const levels = [1, 2].map(channel => {
            const endpoint = port?.endpoints.find(e => e.channel === channel);
            return ready && compatible && endpoint ? meters[endpoint.id] : undefined;
        });
        const signal = levels.some(m => m?.peakDbfs > -120);
        const silent = levels.every(m => Number.isFinite(m?.peakDbfs) && m.peakDbfs <= -120);
        const local = sending ? 'In 1 / 2' : 'Out 1 / 2';
        const remote = sending ? tx?.name : current?.label || (rx && 'Channel unavailable');
        const status = describeFlow({ sending, flow, signal, silent, canShare, ready, compatible,
            wired: outputs.some(pair => !pair.route.mute) });
        return <section>
            <div className="ls-actions"><h3>{sending ? '↑ Send to Link' : '↓ Receive from Link'}</h3>
                <span>{sending ? 'This computer → Network' : 'Network → This computer'}</span></div>
            <div className="la-path">
                <div><small>{sending ? 'TimoxLinkClient' : 'Subscribed channel'}</small><strong>{sending ? local : remote || 'None'}</strong></div>
                <span aria-hidden="true">→</span>
                <div><small>{sending ? 'Published channel' : 'TimoxLinkClient'}</small><strong>{sending ? remote || 'None' : local}</strong></div>
            </div>
            <div className="la-levels">
                <strong>{sending ? 'Input signal' : 'Output signal'}</strong>
                {levels.map((meter, i) => <ChannelMeter key={i} endpoint={{ name: i ? 'R' : 'L' }} meter={meter} />)}
            </div>
            <div className="la-state" data-tone={status[2]} role="status"><strong>{status[0]}</strong><p>{status[1]}</p></div>
            {flow && <section className="la-state" aria-label={sending ? 'Send error counters' : 'Receive error counters'}>
                <strong>{sending ? 'Block counters · since publication' : 'Error counters · since subscription'}</strong>
                <p>{flow.rejectedBlocks} rejected blocks</p>
                {sending && <p>Rejections can occur without subscribers. They do not prove network loss.</p>}
                {!sending && <>
                    <p>{flow.silencedFrames} frames replaced by silence · {flow.lateFrames} late frames</p>
                    <p>{flow.missingSequences} missing sequences · {flow.foreignBlocks} foreign-session blocks</p>
                    <p>These counters overlap. Signal clipping is separate from delivery errors.</p>
                </>}
            </section>}
            {sending ? <>
                {!tx && <fieldset className="ls-entry" disabled={blocked || !canShare}>
                    <label>Channel name<input value={name} onChange={event => setName(event.target.value)} /></label>
                    <button disabled={!name.trim()} onClick={() => change('publish', { name, shareSession: true })}>Publish to session</button>
                </fieldset>}
                <div className="ls-actions"><button onClick={() => focus('')}>Open Routing</button>
                    {tx && <button disabled={disabled} onClick={() => change('unpublish')}>Unpublish</button>}</div>
            </> : <>
                <fieldset className="ls-entry" disabled={blocked}>
                    <label>{rx ? 'New source' : 'Source'}
                        <select value={target ? selected : ''} onChange={e => setSelected(e.target.value)}>
                            <option value="">{channels.length ? 'Choose a channel' : 'No channels available'}</option>
                            {channels.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </select>
                    </label>
                    <label>Offset (ms)<input type="number" min="1" max="500" step="1" value={offset}
                        onChange={e => setOffset(e.target.value)} /></label>
                    <button className="la-primary" disabled={!validOffset || !target || target.id === rx?.id}
                        onClick={connect}>{rx ? 'Switch channel' : 'Subscribe'}</button>
                </fieldset>
                {!validOffset && <p role="alert">Enter a whole number from 1 to 500 ms.</p>}
                <p>Check the source before listening. Names are unverified. Avoid routing a return back into its source.</p>
                <p>Your own publication also appears in Source. Subscribe to it to receive your input on Out 1/2.</p>
                {rx && <div className="ls-actions"><button disabled={disabled} onClick={() => change('unsubscribe')}>Unsubscribe</button>
                    <span>Current offset · {rx.offsetMs} ms</span></div>}
                {rx && <fieldset className="ls-entry" disabled={blocked || !!rx.error}>
                    <label>Receive compensation delay (ms)<input type="number" min="1" max="500" step="1"
                        value={delay === '' ? rx.offsetMs : delay} onChange={e => setDelay(e.target.value)} /></label>
                    <button disabled={!validDelay || +delay === rx.offsetMs}
                        onClick={() => change('set-delay', { id: rx.id, previousOffsetMs: rx.offsetMs, offsetMs: +delay })}>Apply delay and resubscribe</button>
                </fieldset>}
                {rx && <p>1–500 ms. More delay gives arriving audio more time and increases listening latency. Applying briefly interrupts reception and restarts its counters. This is a receive buffer delay, not Live’s recording alignment correction.</p>}
            </>}
        </section>;
    }
    return <div className="la">
        <section aria-label="Link session" className="la-state">
            <strong>Link session · {link.session ? (link.session.enabled ? 'Enabled' : 'Disabled') : 'State unavailable'}</strong>
            {link.session && <>
                <p>{link.session.tempo.toFixed(2)} BPM · {link.peers} other Link participants · Audio sharing {link.session.audioEnabled ? 'enabled' : 'disabled'}</p>
                <p>Start/stop sync {link.session.startStopSyncEnabled ? 'enabled' : 'disabled'} · Local transport {link.session.playing ? 'playing' : 'stopped'}</p>
                <p>Local Link Audio timeline · Beat {link.session.beat?.toFixed(2)} · Phase {link.session.phase?.toFixed(2)} / {link.session.quantum} beats</p>
                <p>Latest client observation. Beat numbers may differ between participants; phase aligns for equal quantum. Quantum is an alignment cycle, not a time signature.</p>
                {rx && <p>Received audio → Link timeline + {rx.offsetMs} ms → local audio output. Device and routing latency are additional.</p>}
            </>}
            <p>Independent audio playback in this bridge. Set the source player’s musical synchronization in its own window.</p>
            <p>Link provides the audio timeline. A stopped transport does not stop audio. Participant counts include local Link clients.</p>
        </section>
        <div className="ls-actions"><strong>{ready && compatible ? 'Stereo ports ready' : 'Stereo ports unavailable'}</strong>
            <span>48 kHz · {audio.frames} frames · {link.peers} Link peers</span></div>
        {audio.error && <p role="alert">{audio.error}</p>}
        {!compatible && <p role="alert">Start the engine at 48 kHz with the same block size. Close and reopen ports after a format change.</p>}
        <div className="ls-columns">{panel(true)}{panel(false)}</div>
        <details><summary>Local routing · {inputs.length} input routes · {outputs.length} output routes</summary>
            {inputs.map(({ route, input, source, output }) => <p key={route.id}>In {input.channel} ← {source.label} · {output.name} · {route.mute ? 'Muted' : route.gainDb + ' dB'}</p>)}
            {outputs.map(({ route, output, destination, input }) => <p key={route.id}>Out {output.channel} → {destination.label} · {input.name} · {route.mute ? 'Muted' : route.gainDb + ' dB'}</p>)}
            <div className="ls-entry">{[...pairs.values()].map(pair => <button key={pair.id} onClick={() => focus(pair.id)}>
                Isolate {pair.source.label} → {pair.destination.label}</button>)}</div>
        </details>
        <details><summary>Timing and diagnostics · {audio.clockSource || 'Waiting for clock'}</summary>
            {link.session && <p>Timeline observation · {link.session.observedAtUs} µs on this client’s monotonic Link clock. This is not UTC or a directly comparable timestamp from another computer.</p>}
            <p>AudioTimebase · {audio.clockSpanSeconds > 0
                ? audio.clockRateHz.toFixed(2) + ' Hz · ' + audio.clockDriftPpm.toFixed(1) + ' ppm drift over ' + audio.clockSpanSeconds.toFixed(1) + ' s'
                : 'Waiting for a measured rate'}</p>
            <p>TimoxLinkClient · PID {audio.pid} · stereo PCM16 · {audio.missedFrames} missed frames</p>
            {[tx, rx].map((flow, i) => flow && <p key={i}>{i ? 'Receive · ' + flow.id : 'Send · ' + flow.name} · {flow.frames} frames · {flow.signalBlockFrames} frames in signal blocks · {flow.rejectedBlocks} rejected blocks</p>)}
            {rx && <p>{rx.receivedFrames} received frames · {rx.silencedFrames} missing frames silenced · {rx.lateFrames} late frames · {rx.correctionPpm?.toFixed(1)} ppm rate correction · {rx.filterDelayUs} µs filter delay</p>}
            {channels.map(c => <p key={c.id}>{c.label} · {c.id}</p>)}
        </details>
        <details><summary>How to connect another participant</summary>
            <p>Route Firefox L/R to TimoxLinkClient In 1/2. Publish the channel. In Live, select TimoxVasio Audio → {tx?.name || 'your channel'} under Audio From on an audio track and set Monitor to In. Route Live’s output to your speakers.</p>
            <p>For the opposite direction, choose a track shared by Live, subscribe and route Out 1/2 to your speakers.</p>
            <p>Optional Linux relay · Find the ID with <code>timox-link linux list</code> then run <code>timox-link linux subscribe ID 2 80</code>.</p>
        </details>
        <button disabled={disabled} onClick={() => change('close')}>Close ports and stop both flows</button>
    </div>;
}

function describeFlow({ sending, flow, signal, silent, canShare, ready, compatible, wired }) {
    if (flow?.error) return ['Stream error', flow.error, 'warning'];
    if (!compatible || !ready) return ['Ports unavailable', 'Check the client and engine format.'];
    if (sending && !canShare) return ['No unmuted input', 'Route a source to TimoxLinkClient In 1/2 and unmute it.', 'warning'];
    if (!flow) return sending ? ['Not published', 'Publishing shares In 1/2 with all subscribers in the session.']
        : ['No subscription', 'Select a remote channel below to receive audio on Out 1/2.'];
    if (!flow.active) {
        if (!sending) return ['No recent playback', 'Check that the sender is streaming and review the timing counters.', 'warning'];
        return [flow.frames ? 'Transmission paused' : 'No blocks sent',
            'Check that another Link Audio participant has subscribed to ' + flow.name + '. Rejections alone cannot identify the cause.', 'warning'];
    }
    if (silent) return sending ? ['Sending · Silent input', 'Check the source level and routing.', 'warning']
        : ['Stream active · Silent output', 'Check the source track level or select a different channel.', 'warning'];
    if (!sending && !wired) return ['Stream active · No output route', 'Connect Out 1/2 to a listening destination.', 'warning'];
    return [sending ? 'Sending blocks' : 'Playing received blocks',
        !signal ? 'Waiting for level measurements.' : sending ? 'Input signal present. Confirm playback on the receiving device.' : 'Signal present on Out 1/2.', 'good'];
}
