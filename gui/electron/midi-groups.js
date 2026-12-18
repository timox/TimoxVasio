const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function validate(names) {
    if (!Array.isArray(names) || names.length > 15) throw new Error('Use up to 15 additional ports.');
    const used = new Set(['timoxvasio']);
    for (const name of names) {
        if (name === null) continue;
        if (typeof name !== 'string' || !name || name !== name.trim() ||
            /[\p{Cc}\p{Cf}]/u.test(name))
            throw new Error('Enter a port name without control characters or surrounding spaces.');
        if (used.has(name.toLowerCase())) throw new Error('Choose a unique port name.');
        used.add(name.toLowerCase());
    }
    if (Buffer.byteLength(JSON.stringify(names)) > 4096)
        throw new Error('The combined port list exceeds the module’s 4096-byte configuration capacity.');
    return names;
}

function midiGroups(local) {
    const file = () => {
        if (!local) throw new Error('Local application data unavailable.');
        return path.join(local, 'TimoxVasio', 'midi-groups.json');
    };
    return {
        async enabled() {
            try { await fs.access(path.join(path.dirname(file()), 'virtual-midi.enabled')); return true; }
            catch (error) { if (error.code === 'ENOENT') return false; throw error; }
        },
        async enable(value) {
            if (typeof value !== 'boolean') throw new Error('Choose whether to enable the virtual device.');
            const dir = path.dirname(file());
            const target = path.join(dir, 'virtual-midi.enabled');
            if (!value) return fs.rm(target, { force: true });
            await fs.mkdir(dir, { recursive: true });
            await fs.writeFile(target, 'enabled');
        },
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
