import React, { useState } from 'react';
import { cableVariants } from './routing-appearance';
import { midiLinkStyles, midiPalettes } from './midi-graph-appearance';

export default function MidiAppearanceForm({ appearance, mode, deviceBadge, canSend, palette, onSave, onClose }) {
    const [draft, setDraft] = useState(appearance || {});
    const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
    return <form onSubmit={event => { event.preventDefault(); onSave(draft); }}>
        {mode === 'block' ? <>
            {['Device', 'Passthru'].includes(deviceBadge) && <label className="field">Endpoint role
                <select value={draft.role || ''} onChange={event => set('role', event.target.value)}>
                    <option value="">Default ({deviceBadge})</option>
                    <option>Device</option><option>Passthru</option>
                </select>
            </label>}
            <label className="field">Block palette
                <select value={draft.palette ?? ''} onChange={event => set('palette', event.target.value)}>
                    <option value="">Endpoint category</option>
                    {midiPalettes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
            </label>
            {canSend && <label className="field">Outgoing cable style
                <select value={draft.outgoing ?? 'circuit'} onChange={event => set('outgoing', event.target.value)}>
                    {midiLinkStyles.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
            </label>}
        </> : <>
            <label className="field">Cable label
                <input value={draft.label ?? ''} maxLength={32} placeholder="MIDI" onChange={event => set('label', event.target.value)} />
            </label>
            <label className="field">Cable color · {palette.label}
                <select value={draft.variant ?? ''} onChange={event => set('variant', event.target.value === '' ? null : Number(event.target.value))}>
                    <option value="">Use the source block color</option>
                    {cableVariants(palette).map((token, index) => <option key={token} value={index}>Variant {index + 1}</option>)}
                </select>
            </label>
            <p className="hint">A color variant follows the source block’s palette.</p>
        </>}
        <div className="dialog-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary">Save appearance</button>
        </div>
    </form>;
}
