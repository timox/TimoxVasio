import React, { useCallback, useEffect, useRef, useState } from 'react';
import ProfileDialogFrame from './ProfileDialogFrame';

// The engine filters the catalogue by the typed text; the list is its answer, unfiltered here.
export default function ProfileCatalogDialog({ listProfiles, deleteProfile, onLoad, onClose }) {
    const [query, setQuery] = useState('');
    const [profiles, setProfiles] = useState(null);
    const [confirming, setConfirming] = useState(null);
    const [error, setError] = useState('');
    // Only the answer for the text typed last is shown: an earlier, slower answer is dropped.
    const latest = useRef(0);
    const load = useCallback(async text => {
        const request = ++latest.current;
        setError('');
        try {
            const answer = await listProfiles(text);
            if (request === latest.current) setProfiles(answer.profiles);
        } catch (failure) { if (request === latest.current) setError(failure.message); }
    }, [listProfiles]);
    useEffect(() => { load(query); }, [load, query]);
    const remove = async profile => {
        setConfirming(null);
        try { await deleteProfile(profile.id); await load(query); }
        catch (failure) { setError(failure.message); }
    };
    return <ProfileDialogFrame title="Profile catalog" onClose={onClose}>
        <label className="field">Search<input type="search" aria-label="Search profiles" value={query}
            onChange={event => setQuery(event.target.value)} /></label>
        {error && <p role="alert">{error}</p>}
        {profiles === null ? <p className="hint">Loading profiles…</p> : profiles.length === 0 ? <p className="hint">No profile</p> :
            <ul className="profile-catalog-list">{profiles.map(profile => <li key={profile.id}>
                <span className="profile-catalog-name">{profile.name}</span>
                <span className="hint">{profile.nodes.map(node => node.targetApplication || node.type).join(', ')}</span>
                <button type="button" aria-label={`Load ${profile.name}`} onClick={() => onLoad(profile)}>Load</button>
                {confirming === profile.id
                    ? <button type="button" className="critical" aria-label={`Confirm deletion of ${profile.name}`} onClick={() => remove(profile)}>Confirm deletion</button>
                    : <button type="button" aria-label={`Delete ${profile.name}`} onClick={() => setConfirming(profile.id)}>Delete</button>}
            </li>)}</ul>}
    </ProfileDialogFrame>;
}
