import { BLOCK_PALETTES, OUTGOING_LINK_STYLES, blockPalette } from './routing-appearance';

const categoryPalettes = { device: 'ocean', application: 'violet', process: 'teal', engineClock: 'amber', widget: 'teal' };
export const midiPalettes = BLOCK_PALETTES.filter(palette => palette.id !== 'default');
export const midiLinkStyles = OUTGOING_LINK_STYLES
    .filter(({ id }) => !id.startsWith('level') && id !== 'default');

export function midiPalette(kind, choice) {
    const palette = midiPalettes.find(option => option.id === choice);
    return palette ?? blockPalette(categoryPalettes[kind]);
}

export function midiLinkStyle(choice) {
    return midiLinkStyles.find(option => option.id === choice) ?? midiLinkStyles.find(option => option.id === 'circuit');
}
