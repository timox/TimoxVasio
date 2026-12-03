import { readThemeToken } from './theme/read-theme-token';

const STORAGE_KEY = 'timoxvasio.patchbay.appearance.v1';

const paletteIds = ['default', 'slate', 'ocean', 'teal', 'amber', 'violet', 'rose'];
export const BLOCK_PALETTES = paletteIds.map(id => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    cable: `var(--palette-${id}-cable)`,
    ...(id === 'default' ? {} : {
        accent: `var(--palette-${id}-accent)`,
        header: `var(--palette-${id}-header)`
    })
}));

export const blockPalette = id => BLOCK_PALETTES.find(palette => palette.id === id) || BLOCK_PALETTES[0];
export const cableVariants = palette => Array.from({ length: 12 }, (_, index) => `var(--palette-${palette.id}-cable-${index})`);
const channels = color => [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));

export const cableVariant = visual => {
    if (visual?.variant !== undefined) return visual.variant;
    if (!visual?.color || visual.color === readThemeToken('--legacy-cable-default')) return null;
    const original = channels(visual.color);
    const distance = color => channels(color).reduce((sum, channel, index) => sum + (channel - original[index]) ** 2, 0);
    const legacyColors = Array.from({ length: 12 }, (_, index) => readThemeToken(`--legacy-cable-${index}`));
    const distances = legacyColors.map(distance);
    return distances.reduce((best, value, index) => value < distances[best] ? index : best, 0);
};
export const cableColor = (palette, visual) => {
    const variant = cableVariant(visual);
    return variant === null ? palette.cable : `var(--palette-${palette.id}-cable-${variant})`;
};

export const OUTGOING_LINK_STYLES = [
    { id: 'default', label: 'Default', description: 'Use the graph’s standard cable appearance.' },
    { id: 'plain', label: 'Plain', description: 'Static curve.' },
    { id: 'straight', label: 'Straight', description: 'Direct line from source to destination.' },
    { id: 'arc', label: 'Arc', description: 'A raised arc with an arrow at the destination.', arrow: true },
    { id: 'arrow', label: 'Arrow', description: 'Curve with an arrow at the destination.', arrow: true },
    { id: 'step', label: 'Step', description: 'Rounded corners with an arrow at the destination.', arrow: true },
    { id: 'circuit', label: 'Circuit', description: 'Orthogonal route that goes around blocks when space allows.', arrow: true },
    { id: 'flow', label: 'Flow', description: 'A moving arrow indicates signal activity.', arrow: true },
    { id: 'level', label: 'Level (animated)', description: 'Enables moving dots on outgoing cables. Their size shows estimated short-term loudness after route gain.' },
    { id: 'level-segments', label: 'Segments', description: 'Moving segments lengthen as the signal gets louder.' },
    { id: 'level-meter', label: 'VU meter', description: 'A stationary circle with a vertical bar that shows loudness.' }
];

export const readBlockAppearance = () => {
    try {
        const values = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
        return Object.fromEntries(Object.entries(values).filter(([, value]) => value && typeof value === 'object')
            .map(([key, { palette, outgoing, showUnusedPorts }]) => [key, {
                palette: BLOCK_PALETTES.find(entry => entry.id === palette)?.id || 'default',
                outgoing: OUTGOING_LINK_STYLES.find(entry => entry.id === outgoing)?.id || 'default',
                ...(typeof showUnusedPorts === 'boolean' ? { showUnusedPorts } : {})
            }]));
    } catch { return {}; }
};

export const saveBlockAppearance = appearance => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance)); }
    catch { /* Local storage may be disabled. */ }
};
