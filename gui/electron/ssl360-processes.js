const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function ssl360Processes(action = 'status') {
    if (process.platform !== 'win32') return { processes: [], started: false, events: [] };
    if (!['status', 'start', 'stop'].includes(action)) throw new Error('Unsupported SSL action');
    const helper = require('electron').app?.isPackaged
        ? path.join(process.resourcesPath, 'TimoxWindows.exe')
        : path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    try {
        const { stdout } = await run(helper, ['ssl-' + action], { windowsHide: true, timeout: 30000 });
        return JSON.parse(stdout);
    } catch (error) {
        const detail = error.code ? ` (${error.code})` : '';
        throw new Error(`Windows could not ${action === 'status' ? 'check' : action} SSL 360°${detail}.`, { cause: error });
    }
}

async function writeSsl360Log(file, level, message) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const entry = { timestamp: new Date().toISOString(), level, component: 'ssl360', message };
    await fs.appendFile(file, JSON.stringify(entry) + '\n');
}

async function readSsl360Log(file, limit) {
    const log = await fs.readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
    });
    return log.split('\n').flatMap(line => {
        try {
            const entry = JSON.parse(line);
            return typeof entry?.timestamp === 'string' && typeof entry.message === 'string' ? [entry] : [];
        } catch { return []; }
    }).slice(-limit);
}

module.exports = { ssl360Processes, writeSsl360Log, readSsl360Log };
