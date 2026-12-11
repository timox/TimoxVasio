import { BLOCK_PALETTES, OUTGOING_LINK_STYLES, blockPalette } from './routing-appearance';

const categoryPalettes = { device: 'violet', application: 'teal', process: 'teal', engineClock: 'amber', widget: 'teal', bridge: 'ocean', router: 'ocean' };
const categoryTokens = { device: 'device', application: 'loopback', process: 'loopback', engineClock: 'clock', bridge: 'alias', router: 'alias' };
export const midiPalettes = BLOCK_PALETTES.filter(palette => palette.id !== 'default');
export const midiLinkStyles = OUTGOING_LINK_STYLES
    .filter(({ id }) => !id.startsWith('level') && id !== 'default');

export function midiPalette(kind, choice) {
    const palette = midiPalettes.find(option => option.id === choice);
    if (palette) return palette;
    const base = blockPalette(categoryPalettes[kind]);
    const token = categoryTokens[kind];
    return token ? { ...base, cable: `var(--routing-midi-${token})`, accent: `var(--routing-midi-${token})` } : base;
}

export function midiLinkStyle(choice) {
    return midiLinkStyles.find(option => option.id === choice) ?? midiLinkStyles.find(option => option.id === 'circuit');
}
