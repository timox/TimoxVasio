const fs = require('node:fs');
const path = require('node:path');
const tokens = require('./tokens.json');

function generateTokens({ light, dark, notes }) {
    const root = (selector, values, showNotes) => `${selector} {\n${Object.entries(values).map(([name, value]) => {
        const note = showNotes && notes[name];
        return `${note ? `    /* ${note} */\n` : ''}    ${name}: ${value};`;
    }).join('\n')}\n}`;
    return `/* Generated from tokens.json. Run node src/theme/generate-tokens.cjs from gui. */\n${root(':root', light, true)}\n\n${root(':root[data-timox-dark]', dark, false)}\n`;
}

if (require.main === module) fs.writeFileSync(path.join(__dirname, 'tokens.css'), generateTokens(tokens));

module.exports = { generateTokens };
