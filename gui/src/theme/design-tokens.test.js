const fs = require('node:fs');
const path = require('node:path');
const tokens = require('./tokens.json');
const { contrastPairs } = require('./contrast-audit.cjs');
const { generateTokens } = require('./generate-tokens.cjs');

test('the checked-in theme matches the versioned token registry', () => {
    const css = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\r\n/g, '\n');
    expect(css).toBe(generateTokens(tokens));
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
