import fs from 'fs';
import path from 'path';

// Jest stubs stylesheet imports. Numeric React Flow options still read the real tokens.
const themeStyles = document.createElement('style');
themeStyles.textContent = fs.readFileSync(path.join(__dirname, 'theme/tokens.css'), 'utf8');
document.head.appendChild(themeStyles);
const paletteDefaults = themeStyles.sheet.cssRules[0].style;
const graphMeasurements = new Set([
    '--space-2', '--graph-grid-gap', '--circuit-corner-radius', '--step-corner-radius',
    '--cable-hit-width', '--cable-arrow-size', '--routing-menu-height', '--appearance-menu-height',
    '--patchbay-node-width'
]);
for (const token of Array.from(paletteDefaults).filter(name => graphMeasurements.has(name) || name.startsWith('--legacy-cable-'))) {
    document.documentElement.style.setProperty(token, paletteDefaults.getPropertyValue(token));
}

// jsdom does not implement the layout observer used by React Flow.
global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
};

global.DOMMatrixReadOnly = class DOMMatrixReadOnly {
    constructor() { this.m22 = 1; }
};
