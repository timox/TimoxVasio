const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { midiGroups } = require('./midi-groups');

test('named groups preserve order and invalid submissions keep the previous list', async t => {
    const local = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-groups-'));
    t.after(() => fs.rm(local, { recursive: true, force: true }));
    const store = midiGroups(local);
    assert.deepEqual(await store.read(), []);
    await store.save(['Mixxx']);
    await store.save(['Mixxx', 'Renoise']);
    for (const names of [[''], ['Mixxx', 'mixxx'], ['é'.repeat(11)], ['\n'], Array.from({length:16}, (_,i) => String(i))])
        await assert.rejects(store.save(names));
    assert.deepEqual(await store.read(), ['Mixxx', 'Renoise']);
});
