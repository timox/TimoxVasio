const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function validate(names) {
    if (!Array.isArray(names) || names.length > 15) throw new Error('Use up to 15 additional ports.');
    const used = new Set(['timoxvasio']);
    for (const name of names) {
        if (typeof name !== 'string' || !name || name !== name.trim() ||
            /[\p{Cc}\p{Cf}]/u.test(name) || Buffer.byteLength(name) > 20)
            throw new Error('Enter a port name of up to 20 UTF-8 bytes.');
        if (used.has(name.toLowerCase())) throw new Error('Choose a unique port name.');
        used.add(name.toLowerCase());
    }
    return names;
}

function midiGroups(local) {
    const file = () => {
        if (!local) throw new Error('Local application data unavailable.');
        return path.join(local, 'TimoxVasio', 'midi-groups.json');
    };
    return {
        async read() {
            try { return validate(JSON.parse(await fs.readFile(file(), 'utf8'))); }
            catch (error) { if (error.code === 'ENOENT') return []; throw error; }
        },
        async save(names) {
            validate(names);
            const target = file();
            await fs.mkdir(path.dirname(target), { recursive: true });
            const temporary = target + '.' + randomUUID();
            try {
                await fs.writeFile(temporary, JSON.stringify(names), { flag: 'wx' });
                await fs.rename(temporary, target);
            } finally { await fs.rm(temporary, { force: true }); }
        }
    };
}

module.exports = { midiGroups };
