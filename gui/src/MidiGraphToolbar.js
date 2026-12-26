import React, { useEffect, useRef, useState } from 'react';
import { PatchbayViewportControls, ToolbarIcon } from './PatchbayGraphToolbar';
import './MidiGraphToolbar.css';

export function MidiGraphToolbar({ view, onView, endpoints, profileCount, onDiagnostics, onRoutes, onClockSource, onClocks, onProfiles, onToggle, onRefresh, viewport }) {
    const [query, setQuery] = useState('');
    const session = view === 'session';
    const canvas = view === 'map' || view === 'clock';
    const matches = endpoints.filter(item => item.label.toLowerCase().includes(query.trim().toLowerCase()));
    const dropdown = useRef(null);
    useEffect(() => {
        const close = event => {
            if (dropdown.current && !dropdown.current.contains(event.target)) dropdown.current.open = false;
        };
        document.addEventListener('pointerdown', close);
        return () => document.removeEventListener('pointerdown', close);
    }, []);

    return <div className="patchbay-graph-toolbar" role="group" aria-label="MIDI graph controls">
        <div className="patchbay-toolbar-actions">
            <button type="button" className="patchbay-toolbar-control" aria-pressed={view === 'overview'} onClick={() => onView('overview')}>Overview</button>
            <button type="button" className="patchbay-toolbar-control" aria-pressed={session} onClick={() => onView('session')}>Link session</button>
            <span className="midi-toolbar-label">MIDI</span>
            <button type="button" className="patchbay-toolbar-control" aria-pressed={view === 'map'} onClick={() => onView('map')}>Map</button>
            <button type="button" className="patchbay-toolbar-control" aria-pressed={view === 'clock'} onClick={() => onView('clock')}>Clock</button>
            <button type="button" className="patchbay-toolbar-control" aria-pressed={view === 'paths'} onClick={() => onView('paths')}>Signal paths</button>
            {canvas && <details className="patchbay-toolbar-foldout" ref={dropdown} onToggle={event => { if (!event.currentTarget.open) setQuery(''); }} onKeyDown={event => {
                if (event.key !== 'Escape') return;
                dropdown.current.open = false;
                dropdown.current.querySelector('summary').focus();
                event.stopPropagation();
            }}>
                <summary className="patchbay-toolbar-control"><ToolbarIcon icon="graph" />MIDI endpoints</summary>
                <div>
                    <fieldset className="midi-endpoint-list">
                        <legend>Show on graph · routing stays unchanged</legend>
                        <input type="search" aria-label="Search MIDI endpoints" placeholder="Search endpoints" value={query} onChange={event => setQuery(event.target.value)} />
                        {!matches.length && !!endpoints.length && <span>No matching endpoints</span>}
                        {matches.map(endpoint => <label key={endpoint.id}>
                            <input type="checkbox" checked={endpoint.visible} disabled={endpoint.required}
                                onChange={event => onToggle(endpoint.id, event.target.checked)} />
                            <span>{endpoint.label}{endpoint.reason && <small>{endpoint.reason}</small>}</span>
                        </label>)}
                        {!endpoints.length && <span>No MIDI endpoints available</span>}
                    </fieldset>
                    <button type="button" onClick={onRefresh}>Refresh MIDI ports</button>
                </div>
            </details>}
            {!session && <><button type="button" className="patchbay-toolbar-control" onClick={onRoutes} aria-haspopup="dialog">MIDI routing table…</button>
            {(view === 'clock' || view === 'overview') && <><button type="button" className="patchbay-toolbar-control" onClick={onClockSource} disabled={!onClockSource}
                aria-haspopup="dialog">Clock source…</button>
            <button type="button" className="patchbay-toolbar-control" onClick={onClocks} disabled={!onClocks}
                aria-haspopup="dialog">Detect MIDI clocks…</button>
            {onDiagnostics && <button type="button" className="patchbay-toolbar-control" onClick={onDiagnostics}>Measure clocks…</button>}</>}
            <button type="button" className="patchbay-toolbar-control" onClick={onProfiles} aria-haspopup="dialog">
                <ToolbarIcon icon="profiles" />MIDI profiles <span className="patchbay-profile-count">{profileCount}</span>
            </button></>}
        </div>
        {canvas && <PatchbayViewportControls {...viewport} />}
    </div>;
}

export function MidiGraphProfiles({ profiles, onSave, onLoad, onRemove, onShowPreset }) {
    const [name, setName] = useState('');
    const trimmed = name.trim();
    const exists = profiles.some(profile => profile.name.toLowerCase() === trimmed.toLowerCase());
    return <>
        <p className="hint">Profiles save the displayed endpoints, block positions, and appearance.</p>
        <div className="patchbay-toolbar-actions" role="group" aria-label="Endpoint presets">
            <button type="button" onClick={() => onShowPreset(false)}>Show TimoxVasio only</button>
            <button type="button" onClick={() => onShowPreset(true)}>Show all endpoints</button>
        </div>
        <form className="midi-profile-form" onSubmit={event => {
            event.preventDefault();
            if (!trimmed) return;
            onSave(trimmed);
            setName('');
        }}>
            <label className="field">Profile name<input value={name} onChange={event => setName(event.target.value)} maxLength={64} autoFocus /></label>
            <button type="submit" className="primary" disabled={!trimmed}>{exists ? 'Update profile' : 'Save graph profile'}</button>
        </form>
        <ul className="midi-profile-list" aria-label="Saved MIDI profiles">
            {profiles.map(({ name: savedName }) => <li key={savedName}>
                <span>{savedName}</span>
                <button type="button" aria-label={`Load ${savedName}`} onClick={() => onLoad(savedName)}>Load</button>
                <button type="button" aria-label={`Delete ${savedName}`} onClick={() => onRemove(savedName)}>Delete</button>
            </li>)}
        </ul>
    </>;
}
