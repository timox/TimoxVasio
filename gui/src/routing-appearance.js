import { DEFAULT_ROUTE_COLOR } from './route-visuals';

const STORAGE_KEY = 'timoxvasio.patchbay.appearance.v1';

export const BLOCK_PALETTES = [
    { id: 'default', label: 'Default', cable: DEFAULT_ROUTE_COLOR,
        dark: { cable: '#83b9c9' } },
    { id: 'slate', label: 'Slate', accent: '#526579', header: '#e8eef3', cable: '#4d6176',
        dark: { accent: '#a5b3c4', header: '#303b49', cable: '#a4b2c4' } },
    { id: 'ocean', label: 'Ocean', accent: '#275f8f', header: '#e5eff8', cable: '#266b9f',
        dark: { accent: '#7ab9ef', header: '#263e55', cable: '#76b4ed' } },
    { id: 'teal', label: 'Teal', accent: '#1b6f63', header: '#e2f2ed', cable: '#187e72',
        dark: { accent: '#69ceba', header: '#233f3c', cable: '#6dccb8' } },
    { id: 'amber', label: 'Amber', accent: '#8a591b', header: '#f7ecd8', cable: '#946225',
        dark: { accent: '#e7b265', header: '#493b29', cable: '#e6b570' } },
    { id: 'violet', label: 'Violet', accent: '#654a89', header: '#f0eaf8', cable: '#73539a',
        dark: { accent: '#bda2ea', header: '#3e3454', cable: '#bba1e8' } },
    { id: 'rose', label: 'Rose', accent: '#8e4555', header: '#f7e8ec', cable: '#9b4760',
        dark: { accent: '#eb98af', header: '#4c313c', cable: '#e99ab1' } }
];

const channels = color => [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
const lightTones = [-.52, -.44, -.36, -.28, -.20, -.10, .06, .12, .18, .24, .30, .36];
const darkTones = [-.28, -.23, -.18, -.13, -.09, -.04, .06, .12, .18, .24, .30, .36];
const darkPalettes = new Map(BLOCK_PALETTES.map(({ id, label, dark }) => [id, { id, label, ...dark }]));
const variants = (cable, tones) => tones.map(tone =>
    `#${channels(cable).map(channel => Math.round(channel + ((tone < 0 ? 0 : 255) - channel) * Math.abs(tone))
        .toString(16).padStart(2, '0')).join('')}`);
const variantsByPalette = new Map([
    ...BLOCK_PALETTES.map(palette => [palette, variants(palette.cable, lightTones)]),
    ...Array.from(darkPalettes.values(), palette => [palette, variants(palette.cable, darkTones)])
]);

export const blockPalette = (id, darkMode = false) => darkMode
    ? darkPalettes.get(id) || darkPalettes.get('default')
    : BLOCK_PALETTES.find(palette => palette.id === id) || BLOCK_PALETTES[0];
export const cableVariants = palette => variantsByPalette.get(palette);
export const cableVariant = visual => {
    if (visual?.variant !== undefined) return visual.variant;
    if (!visual?.color || visual.color === DEFAULT_ROUTE_COLOR) return null;
    const original = channels(visual.color);
    const distance = color => channels(color).reduce((sum, channel, index) => sum + (channel - original[index]) ** 2, 0);
    return cableVariants(BLOCK_PALETTES[0]).reduce((best, color, index, variants) =>
        distance(color) < distance(variants[best]) ? index : best, 0);
};
export const cableColor = (palette, visual) => cableVariants(palette)[cableVariant(visual)] || palette.cable;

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
