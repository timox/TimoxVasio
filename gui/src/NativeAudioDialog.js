import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const states = {
    disabled: ['Disabled', 'Native Windows audio is disabled.'],
    starting: ['Starting', 'Waiting for the audio engine and native stream.'],
    running: ['Running', 'Windows audio is connected to the routing graph.'],
    unavailable: ['Unavailable', 'The native audio service or device is unavailable.'],
    denied: ['Access denied', 'Windows refused access to the native audio stream.'],
    ownedElsewhere: ['In use elsewhere', 'Another session owns the native audio stream.'],
    removed: ['Device removed', 'The native device is no longer available.'],
    failed: ['Failed', 'The native audio stream stopped after an error.']
};
const cardStates = {
    disabled: 'Off', starting: 'Connecting to Windows…', attached: 'Connected to Windows',
    detached: 'Detached from Windows', failed: 'Failed'
};
const count = value => Number.isFinite(value) && value >= 0 ? value.toLocaleString() : '—';

export default function NativeAudioDialog({ status, connected, onClose, cardClient }) {
    const closeButton = useRef(null);
    const dialogRef = useRef(null);
    const [card, setCard] = useState(null);
    const [cardBusy, setCardBusy] = useState(false);
    const [cardError, setCardError] = useState('');
    useEffect(() => {
        if (!cardClient || !connected) return undefined;
        let live = true;
        // The card attaches in the background and can be detached by Windows: the engine announces each change.
        let announced = false;
        const show = value => { setCard(value); setCardError(value?.error || ''); };
        const unsubscribe = cardClient.subscribe(value => { announced = true; show(value); });
        cardClient.get().then(value => { if (live && !announced) show(value); })
            .catch(error => { if (live) setCardError(error.message); });
        return () => { live = false; unsubscribe(); };
    }, [cardClient, connected]);
    const toggleCard = async () => {
        setCardBusy(true); setCardError('');
        try {
            const value = await cardClient.setEnabled(!card?.enabled);
            setCard(value);
            if (value?.error) setCardError(value.error);
        } catch (error) { setCardError(error.message); }
        finally { setCardBusy(false); }
    };
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        const previous = document.activeElement;
        closeButton.current?.focus();
        const keydown = event => {
            if (event.key === 'Escape') { event.preventDefault(); close.current(); }
            if (event.key === 'Tab') {
                event.preventDefault();
                const buttons = [...(dialogRef.current?.querySelectorAll('button:not([disabled])') || [])];
                const index = buttons.indexOf(document.activeElement);
                (buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length] || closeButton.current)?.focus();
            }
        };
        document.addEventListener('keydown', keydown);
        return () => {
            document.removeEventListener('keydown', keydown);
            if (previous?.isConnected && previous !== document.body) previous.focus();
            else document.querySelector('.patchbay-flow')?.focus();
        };
    }, []);
    const knownState = Object.prototype.hasOwnProperty.call(states, status?.state) ? states[status.state] : null;
    const [label, description] = !connected ? ['Connection lost', 'Reconnect to the engine to read the current audio state.'] :
        knownState || ['Status unavailable', 'This engine does not report native Windows audio status.'];
    const current = connected && !!knownState;
    const native = current && status.nativeFormat;
    const graph = current && status.state === 'running' && status.graphFormat;
    const health = current && status.health;
    return createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
    }}><div className="routing-dialog native-audio-dialog" role="dialog" aria-modal="true" aria-label="TimoxVasio virtual sound card" ref={dialogRef}>
        <div className="routing-dialog-heading"><h2>TimoxVasio virtual sound card</h2>
            <button type="button" ref={closeButton} onClick={onClose}>Close</button></div>
        <p role="status"><strong>{label}</strong> — {description}</p>
        <p>Windows applications play to the TimoxVasio speakers and record from the TimoxVasio microphone. In the graph, the card is the Windows node: connect its outputs to your interface outputs, and your inputs to its microphone channels.</p>
        {cardClient && <div className="native-audio-card">
            <p><strong>Card</strong> — {!connected ? '—' : card ? (cardStates[card.state] || card.state) : cardError ? 'Status unavailable' : 'Reading…'}</p>
            <button type="button" disabled={!connected || !card || cardBusy} onClick={toggleCard}>
                {card?.enabled ? 'Disable the card' : 'Enable the card'}</button>
            {cardError && <p className="wasapi-unavailable">{cardError}</p>}
        </div>}
        <dl className="native-audio-details">
            <dt>Requested state</dt><dd>{current ? (status.enabled ? 'Enabled' : 'Disabled') : '—'}</dd>
            <dt>Native stream format</dt><dd>{native ? `${native.sampleRate} Hz · ${native.channels} channels · PCM32` : '—'}</dd>
            <dt>Active graph format</dt><dd>{graph ? `${graph.sampleRate} Hz · ${graph.channels} channels · ${graph.maxQuantum} frames per block` : current ? 'No active native stream' : '—'}</dd>
        </dl>
        {current && status.systemError > 0 && <p>Windows error: {status.systemError}</p>}
        {health && <><h3>Stream observations</h3><dl className="native-audio-details">
            <dt>Windows to graph: dropped frames</dt><dd>{count(health.kernelRenderDroppedNativeFrames)}</dd>
            <dt>Graph to Windows: dropped frames</dt><dd>{count(health.kernelCaptureDroppedNativeFrames)}</dd>
            <dt>Discontinuities</dt><dd>{count(health.discontinuities)}</dd>
        </dl><p className="hint">Frame counts use the native sample rate. Observations may remain after the stream stops.</p></>}
        {!cardClient && <p className="hint">Status only. Activation is not available in this version.</p>}
    </div></div>, document.body);
}
