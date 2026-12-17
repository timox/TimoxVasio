const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { existsSync } = require('node:fs');
const run = promisify(execFile);

// TimoxConsole supports these three one-shot queries. No command line is passed to a shell.
async function showDiagnostic(client, executable, topic, execute = run) {
    if (!['state', 'devices', 'routes'].includes(topic)) throw new Error('Unknown show command');
    if (executable && existsSync(executable)) {
        const port = new URL(client.baseUrl).port;
        const { stdout } = await execute(executable, ['--port', port, 'show', topic],
            { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
        return stdout.trimEnd();
    }
    const state = await client.getState();
    if (topic === 'state') return JSON.stringify(state.engine, null, 2);
    if (topic === 'routes') return JSON.stringify(state.configuredRoutes, null, 2);
    return ['ASIO', 'WASAPI'].map(kind => {
        const list = state.physicalDrivers.filter(driver => driver.id.startsWith('wasapi-') === (kind === 'WASAPI'));
        const lines = list.map(({ name, id }, index) => {
            const duplicate = list.some(other => other.name === name && other.id !== id);
            return (index + 1) + '. ' + name + (duplicate ? ' [' + id + ']' : '');
        });
        return kind + '\n' + (lines.join('\n') || 'No devices available.');
    }).join('\n');
}
module.exports = { showDiagnostic };
