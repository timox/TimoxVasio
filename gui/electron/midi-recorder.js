const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const LIMIT = 5_000_000;

// One writer per window. Reserve bytes before scheduling asynchronous writes so
// concurrent batches cannot exceed the limit. Only complete CSV records fit.
function createRecorder(limit = LIMIT) {
    let current, opening;
    async function closeFile(file = current) {
        if (!file || file.closed) return;
        file.running = false;
        if (!file.closing) file.closing = file.tail.finally(() => file.handle.close()).finally(() => { file.closed = true; });
        await file.closing;
    }
    function status(file) {
        return { id: file.id, name: file.name, bytes: file.written, full: file.full, running: file.running };
    }
    async function append(file, rows) {
        let batch = '';
        for (const row of rows) {
            const line = row + '\r\n';
            const bytes = Buffer.byteLength(line);
            if (file.reserved + bytes > limit) { file.full = true; break; }
            file.reserved += bytes;
            batch += line;
            if (file.reserved === limit) { file.full = true; break; }
        }
        if (batch) {
            file.tail = file.tail.then(async () => {
                await file.handle.writeFile(batch);
                file.written += Buffer.byteLength(batch);
            });
        }
        try {
            if (file.full) await closeFile(file);
            else await file.tail;
        } catch (error) {
            await closeFile(file).catch(() => {});
            throw error;
        }
        return status(file);
    }
    async function close() {
        if (opening) {
            opening.cancelled = true;
            await opening.task;
        }
        await closeFile();
    }
    async function start(filename, header) {
        if (opening || (current && !current.closing)) throw new Error('Already recording MIDI');
        const request = { cancelled: false };
        opening = request;
        request.task = (async () => {
            await closeFile();
            if (request.cancelled) return null;
            const handle = await fs.open(filename, 'wx', 0o600);
            current = { handle, name: path.basename(filename), id: randomUUID(), running: true,
                full: false, tail: Promise.resolve(), reserved: 0, written: 0 };
            const result = await append(current, ['\uFEFF' + header]);
            if (!request.cancelled) return result;
            await closeFile(current);
            return null;
        })();
        try { return await request.task; }
        finally { opening = null; }
    }
    async function command(id, action, rows) {
        const file = current;
        if (!file || file.id !== id) throw new Error('Unknown MIDI recording');
        if (action === 'finish') { await closeFile(file); return status(file); }
        if (file.closing) { await file.closing; return status(file); }
        if (action === 'append' && file.running) return append(file, rows);
        if (action === 'pause' || action === 'resume') {
            file.running = action === 'resume';
            await file.tail;
            return status(file);
        }
        return status(file);
    }
    return { start, command, close, pending: () => !!opening || (!!current && !current.closed) };
}

module.exports = { createRecorder, LIMIT };
