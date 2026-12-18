const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs/promises');

// Independent of /midi, the optional SDK console and the ASIO driver.
async function diagnoseMidi(client, directory, system = path.join(process.env.SystemRoot, 'System32'), run = promisify(execFile)) {
    const lines = ['MIDI diagnostic · ' + new Date().toISOString()];
    const service = run(path.join(system, 'sc.exe'), ['query', 'MidiSrv'],
        { timeout: 4000, windowsHide: true }).then(({ stdout }) => {
        // Match the numeric service state, including on localized Windows.
        const match = stdout.match(/:\s*([1-7])\s+[A-Z_]+\s*$/m);
        return match ? ['','Stopped','Starting','Stopping','Running','Resuming','Pausing','Paused'][match[1]] : stdout.trim();
    }, error => error.code === 1060 ? 'Not installed' : 'Query failed · ' + error.message);
    let timer;
    try {
        if (!client) throw new Error('Engine disconnected');
        const { midiModule, midiDetail, midiStartedAt } = await Promise.race([
            client.getDrivers(),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Engine timeout')), 4000); })
        ]);
        lines.push('Module · ' + (midiModule || 'Unknown'));
        if (midiModule === 'starting' && midiStartedAt)
            lines.push('Elapsed · ' + Math.max(0, Math.floor((Date.now() - midiStartedAt) / 1000)) + ' s');
        if (midiDetail) lines.push('Startup · ' + midiDetail);
    } catch (error) {
        lines.push('Engine · ' + error.message);
    } finally { clearTimeout(timer); }
    lines.push('Windows MIDI Services (MidiSrv) · ' + await service);
    for (const name of ['TimoxMidiModule.exe', 'Windows.Devices.Midi2.dll', 'Windows.Devices.Midi2.pri']) {
        const status = await fs.stat(path.join(directory, name)).then(file => file.isFile() ? 'Present' : 'Not a file',
            error => error.code === 'ENOENT' ? 'Missing' : error.code);
        lines.push(name + ' · ' + status);
    }
    return lines.join('\n');
}
module.exports = { diagnoseMidi };
