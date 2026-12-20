const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createRecorder, LIMIT } = require('./midi-recorder');

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-csv-'));
    const filename = path.join(dir, 'session.csv');
    const recorder = createRecorder();
    t.after(async () => {
        await recorder.close();
        await fs.rm(dir, { recursive: true, force: true });
    });
    return { recorder, filename };
}

test('exclusive file, pause and resume, stale session and flush on shutdown', async t => {
    const { recorder, filename } = await fixture(t);
    const { id } = await recorder.start(filename, 'UTC,Port');
    await recorder.command(id, 'append', ['1,TD-3']);
    await recorder.command(id, 'pause');
    await recorder.command(id, 'append', ['2,Ignored']);
    await recorder.command(id, 'resume');
    const batch = recorder.command(id, 'append', ['3,Renoise']);
    await recorder.close();
    await batch;
    await assert.rejects(recorder.start(filename, 'new'), { code: 'EEXIST' });
    assert.equal(await fs.readFile(filename, 'utf8'), '\uFEFFUTC,Port\r\n1,TD-3\r\n3,Renoise\r\n');
    await recorder.start(filename + '.csv', 'new');
    await assert.rejects(recorder.command(id, 'append', ['stale']), /Unknown/);
});

test('overlapping batches stop before a UTF-8 line would exceed 5 MB', async t => {
    const { recorder, filename } = await fixture(t);
    const { id, bytes } = await recorder.start(filename, 'UTC,Port');
    const fill = 'x'.repeat(LIMIT - bytes - 2 - 5);
    const [, final] = await Promise.all([
        recorder.command(id, 'append', [fill]),
        recorder.command(id, 'append', ['éé', 'x'])
    ]);
    assert.equal(final.running, false);
    assert.equal(final.full, true);
    assert.equal(final.bytes, 4999995);
    assert.equal((await fs.stat(filename)).size, final.bytes);
    assert.equal((await fs.readFile(filename, 'utf8')).slice(-3), 'x\r\n');
});

test('exactly 5 MB stops automatically, including BOM and CRLF', async t => {
    const { recorder, filename } = await fixture(t);
    const { id, bytes } = await recorder.start(filename, 'UTC,Port');
    const final = await recorder.command(id, 'append', ['a'.repeat(LIMIT - bytes - 2)]);
    assert.equal(final.full, true);
    assert.equal((await fs.stat(filename)).size, 5000000);
});

test('reload cancels an opening session and leaves the next window free to record', async t => {
    const { recorder, filename } = await fixture(t);
    const opening = recorder.start(filename, 'UTC,Port');
    assert.equal(recorder.pending(), true);
    await Promise.resolve(); // allow the asynchronous open to start
    await recorder.close();
    assert.equal(await opening, null);
    assert.equal(recorder.pending(), false);
    assert.equal((await recorder.start(filename + '.csv', 'UTC,Port')).running, true);
});
