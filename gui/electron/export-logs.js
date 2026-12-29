const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ZipFile } = require('yazl');

async function exportLogs(root, destination, report, sessions) {
    if (path.extname(destination).toLowerCase() !== '.zip') throw new Error('Choose a .zip file.');
    const files = [];
    async function collect(directory) {
        const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
            if (error.code === 'ENOENT') return [];
            throw error;
        });
        for (const entry of entries) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory()) await collect(file);
            else if (entry.isFile() && /\.log(?:\.\d+)?$/i.test(entry.name)) files.push(file);
        }
    }
    await collect(root);
    if (!files.length && !report && !sessions) throw new Error('No TimoxVasio logs found.');
    const temp = destination + '.' + randomUUID() + '.tmp';
    const zip = new ZipFile();
    zip.on('error', error => zip.outputStream.destroy(error));
    try {
        // Snapshot each log before compression. The engine can keep appending.
        for (const file of files) {
            zip.addBuffer(await fs.readFile(file), path.relative(root, file).split(path.sep).join('/'));
        }
        if (report) zip.addBuffer(Buffer.from(report), 'midi-diagnostic.txt');
        if (sessions) zip.addBuffer(Buffer.from(sessions), 'wasapi-sessions.txt');
        zip.end();
        await pipeline(zip.outputStream, createWriteStream(temp, { flags: 'wx' }));
        await fs.rename(temp, destination);
        return { count: files.length, path: destination };
    } finally {
        await fs.rm(temp, { force: true });
    }
}
module.exports = { exportLogs };
