const key = 'timox-vssc.midi.graph-preferences.v1';

export function readMidiGraphPreferences(storage) {
    try {
        const saved = JSON.parse(storage?.getItem(key) || '{}');
        return {
            placed: saved.manual === true && Array.isArray(saved.placed) ? saved.placed.filter(id => typeof id === 'string') : null,
            profiles: Array.isArray(saved.profiles) ? saved.profiles.filter(profile =>
                typeof profile?.name === 'string' && Array.isArray(profile.placed) &&
                profile.layout && typeof profile.layout === 'object') : [],
            blocks: saved.blocks && typeof saved.blocks === 'object' && !Array.isArray(saved.blocks) ? saved.blocks : {},
            cables: saved.cables && typeof saved.cables === 'object' && !Array.isArray(saved.cables) ? saved.cables : {},
        };
    } catch { return { placed: null, profiles: [], blocks: {}, cables: {} }; }
}

export function saveMidiGraphPreferences(storage, preferences) {
    try { storage?.setItem(key, JSON.stringify({ ...preferences, manual: true })); } catch { /* storage full or disabled */ }
}
