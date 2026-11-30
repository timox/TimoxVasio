const STORAGE_KEY = 'timoxvasio.patchbay.appearance.v1';

export const BLOCK_PALETTES = [
    { id: 'default', label: 'Default' },
    { id: 'slate', label: 'Slate', accent: '#526579', header: '#e8eef3' },
    { id: 'ocean', label: 'Ocean', accent: '#275f8f', header: '#e5eff8' },
    { id: 'teal', label: 'Teal', accent: '#1b6f63', header: '#e2f2ed' },
    { id: 'amber', label: 'Amber', accent: '#8a591b', header: '#f7ecd8' },
    { id: 'violet', label: 'Violet', accent: '#654a89', header: '#f0eaf8' },
    { id: 'rose', label: 'Rose', accent: '#8e4555', header: '#f7e8ec' }
];

export const OUTGOING_LINK_STYLES = [
    { id: 'default', label: 'Default', description: 'Use the graph’s standard cable appearance.' },
    { id: 'plain', label: 'Plain', description: 'Static curve.' },
    { id: 'arrow', label: 'Arrow', description: 'Curve with an arrow at the destination.', arrow: true },
    { id: 'step', label: 'Step', description: 'Rounded corners with an arrow at the destination.', arrow: true },
    { id: 'flow', label: 'Flow', description: 'A moving arrow indicates signal activity.', arrow: true },
    { id: 'level', label: 'Level (animated)', description: 'Enables moving dots on outgoing cables. Their size shows estimated short-term loudness after route gain.' },
    { id: 'level-segments', label: 'Segments', description: 'Moving segments lengthen as the signal gets louder.' },
    { id: 'level-meter', label: 'VU meter', description: 'A stationary circle with a vertical bar that shows loudness.' }
];

export const readBlockAppearance = () => {
    try {
        const values = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
        return Object.fromEntries(Object.entries(values).filter(([, value]) => value && typeof value === 'object')
            .map(([key, { palette, outgoing }]) => [key, {
                palette: BLOCK_PALETTES.find(entry => entry.id === palette)?.id || 'default',
                outgoing: OUTGOING_LINK_STYLES.find(entry => entry.id === outgoing)?.id || 'default'
            }]));
    } catch { return {}; }
};

export const saveBlockAppearance = appearance => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance)); }
    catch { /* Local storage may be disabled. */ }
};
