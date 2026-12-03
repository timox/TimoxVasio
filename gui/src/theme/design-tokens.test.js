const fs = require('node:fs');
const path = require('node:path');
const tokens = require('./tokens.json');
const reference = require('../../artifacts/Gui-Design-System/tokens.json');
const { contrastPairs } = require('./contrast-audit.cjs');
const { generateTokens } = require('./generate-tokens.cjs');

test('the checked-in theme matches the versioned token registry', () => {
    const css = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\r\n/g, '\n');
    expect(css).toBe(generateTokens(tokens));
});

const tokenValue = (theme, name) => {
    const value = theme[`--${name}`];
    const alias = value?.match(/^var\(--(.+)\)$/);
    return alias ? tokenValue(theme, alias[1]) : value;
};

test('shared reference tokens only differ where the Atelier comparison records a decision', () => {
    const themes = { light: tokens.light, dark: { ...tokens.light, ...tokens.dark } };
    const shared = ['color', 'spacing', 'radius', 'size', 'shadow'].flatMap(category => reference[category].tokens);
    expect(new Set(shared.map(({ name }) => name)).size).toBe(72);
    const differences = {};
    for (const { name, value } of shared) {
        for (const [mode, theme] of Object.entries(themes)) {
            const expected = typeof value === 'string' ? value : value[mode];
            const actual = tokenValue(theme, name);
            expect(actual).toBeDefined();
            if (actual !== expected) differences[`${name}.${mode}`] = { expected, actual };
        }
    }
    expect(differences).toEqual({
        'routing-outline.light': { expected: '#aebcc7', actual: '#758591' },
        'routing-outline.dark': { expected: '#525f6d', actual: '#738290' },
        'meter-ssl.light': { expected: '#45c779', actual: '#269b58' },
        'cable-muted.light': { expected: '#89919a', actual: '#808892' },
        'nav-width.light': { expected: '176px', actual: '56px' },
        'nav-width.dark': { expected: '176px', actual: '56px' },
    });
});

test('the Atelier type scale matches the reference roles', () => {
    const sizeNames = {
        'workspace-title': 'view-title', kicker: 'kicker-size', level: 'meter', readout: 'correlation', code: 'code-size',
    };
    const weightNames = { 400: 'body', 500: 'control', 600: 'title', 650: 'badge', 700: 'badge-strong' };
    for (const theme of [tokens.light, { ...tokens.light, ...tokens.dark }]) {
        for (const [family, value] of Object.entries(reference.type.families)) {
            expect(tokenValue(theme, `font-${family}`)).toBe(value);
        }
        for (const { name, fontSize, lineHeight, fontWeight, letterSpacing } of reference.type.groups.flatMap(group => group.styles)) {
            expect(tokenValue(theme, `text-${sizeNames[name] ?? name}`)).toBe(fontSize);
            expect(tokenValue(theme, `text-${name}-line`)).toBe(lineHeight);
            expect(tokenValue(theme, `weight-${weightNames[fontWeight]}`)).toBe(String(fontWeight));
            if (letterSpacing) {
                const tracking = name === 'kicker' ? 'tracking-badge-wide' : 'text-view-title-tracking';
                expect(tokenValue(theme, tracking)?.replace(/^(-?)\./, (_, sign) => `${sign}0.`)).toBe(letterSpacing);
            }
        }
    }
});

test('documented text, controls and graph marks meet the contrast thresholds in both themes', () => {
    const failures = contrastPairs(tokens).filter(row => Math.min(row.light, row.dark) < row.minimum);
    expect(failures).toEqual([]);
});

test('interface colors come from the token stylesheet', () => {
    const findOffenders = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) return findOffenders(file);
        if (!/\.(css|js)$/.test(entry.name) || /\.test\.js$/.test(entry.name) || file === path.join(__dirname, 'tokens.css')) return [];
        return /#[a-f\d]{3,8}\b|\b(?:rgba?|hsla?)\(/i.test(fs.readFileSync(file, 'utf8')) ? [file] : [];
    });
    expect(findOffenders(path.join(__dirname, '..'))).toEqual([]);
});
