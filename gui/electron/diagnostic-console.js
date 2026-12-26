const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { existsSync } = require('node:fs');
const run = promisify(execFile);

// TimoxConsole supports these one-shot queries. No command line is passed to a shell.
async function showDiagnostic(client, executable, topic, execute = run) {
    if (!['state', 'clients', 'devices', 'routes', 'midi', 'midi-config', 'midi-routes', 'midi-clock'].includes(topic)) throw new Error('Unknown show command');
    if (executable && existsSync(executable)) {
        const port = new URL(client.baseUrl).port;
        const { stdout } = await execute(executable, ['--port', port, 'show', topic],
            { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
        return stdout.trimEnd();
    }
    if (topic.startsWith('midi')) {
        const { available, error, ports, configuration, routes, engineClock, linkClock, referenceClock } = await client.getMidi(true);
        if (topic === 'midi-config') return JSON.stringify(configuration, null, 2);
        if (topic === 'midi-clock') return JSON.stringify({ engineClock, linkClock, referenceClock }, null, 2);
        if (topic === 'midi-routes') return JSON.stringify({ rules: configuration.routes, status: routes }, null, 2);
        return JSON.stringify({ available, error, ports: ports.map(({ id, name, source, destination, online }) =>
            ({ id, name, source, destination, online })) }, null, 2);
    }
    const state = await client.getState();
    if (topic === 'state') return JSON.stringify(state.engine, null, 2);
    if (topic === 'clients') return JSON.stringify(state.virtualDrivers.flatMap(driver =>
        driver.clients.map(({pid,processStart,processName,routingConfiguration,buffersReady,missingInputs,missingOutputs,activity}) =>
            ({driver:driver.id,pid,processStart,processName,routingConfiguration,buffersReady,missingInputs,missingOutputs,activity}))),null,2);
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
