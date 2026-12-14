const { spawn } = require('node:child_process');

function launchEngine(command, args, cwd) {
    return spawn(command, args, {
        cwd,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

function releaseEngine(child) {
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.unref();
}

// Stops every TimoxVirtualAsioEngine.exe, including an engine started by an earlier session of the
// interface (detached, so it is not this process's child). Only one engine can run at a time.
function killEngine(run = spawn) {
    return new Promise(resolve => {
        const child = run('taskkill', ['/IM', 'TimoxVirtualAsioEngine.exe', '/F'], { windowsHide: true, stdio: 'ignore' });
        child.on('exit', code => resolve(code === 0));
        child.on('error', () => resolve(false));
    });
}

module.exports = { launchEngine, releaseEngine, killEngine };
