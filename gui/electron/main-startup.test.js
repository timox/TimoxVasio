const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

async function launch(ownsLock, isPackaged = true) {
    const calls = { fetch: 0, spawn: 0, windows: 0, quit: 0, focus: 0, restore: 0, paths: {}, name: null };
    const app = Object.assign(new EventEmitter(), {
        isPackaged,
        getPath: () => '/app-data',
        setPath: (key, value) => { calls.paths[key] = value; },
        setName: value => { calls.name = value; },
        requestSingleInstanceLock: () => ownsLock,
        whenReady: () => Promise.resolve(),
        quit: () => { calls.quit++; }
    });
    class Window extends EventEmitter {
        constructor() { super(); calls.windows++; this.webContents = { send() {}, openDevTools() {} }; }
        loadURL() {}
        isDestroyed() { return false; }
        isMinimized() { return true; }
        restore() { calls.restore++; }
        focus() { calls.focus++; }
    }
    vm.runInNewContext(fs.readFileSync(require.resolve('./main'), 'utf8'), {
        require: name => {
            if (name === 'electron') return { app, BrowserWindow: Window,
                ipcMain: { handle() {} }, Menu: { buildFromTemplate: x => x, setApplicationMenu() {} } };
            if (name === 'fs') return { ...fs, readFileSync(file, ...args) {
                if (String(file).includes('build_codex_110') && String(file).endsWith('engine-build.json'))
                    return JSON.stringify({ version: '1.3.0-alpha.2', revision: 'b'.repeat(40) });
                return fs.readFileSync(file, ...args);
            } };
            if (name === './engine-process') return { launchEngine() { calls.spawn++; throw new Error('Unexpected spawn'); } };
            if (name === 'ws') return class WebSocket {};
            if (name === './api-client') return { ApiClient: class ApiClient {} };
            if (name === './engine-discovery') return { discoverEngine: async (_fetch, options) => { calls.fetch++; calls.discoveryOptions = options;
                assert.equal(options.requiredApiVersion, '1.1');
                assert.equal(options.requiredEngineVersion, '1.3.0-alpha.2');
                assert.match(options.requiredEngineRevision, /^[a-f0-9]{40}$/); return 52525; } };
            return require(name);
        },
        __dirname, process, fetch: () => {}, console: { log() {}, error() {} }
    });
    await new Promise(resolve => setImmediate(resolve));
    return { calls, app };
}
test('second GUI quits before discovery, engine launch or window creation', async () => {
    const { calls, app } = await launch(false);
    app.emit('activate');
    assert.equal(calls.quit, 1);
    assert.equal(calls.fetch, 0);
    assert.equal(calls.spawn, 0);
    assert.equal(calls.windows, 0);
});
test('first GUI reuses engine and second launch restores its existing window', async () => {
    const { calls, app } = await launch(true);
    assert.equal(calls.fetch, 1);
    assert.equal(calls.name, 'TimoxVSSC');
    assert.equal(calls.paths.userData, require('path').join('/app-data', 'timox-vsounddealer'));
    assert.equal(calls.windows, 1);
    app.emit('second-instance');
    assert.equal(calls.restore, 1);
    assert.equal(calls.focus, 1);
    assert.equal(calls.windows, 1);
    assert.equal(calls.spawn, 0);
});
test('development GUI pins discovery to the canonical engine build receipt', async () => {
    const { calls } = await launch(true, false);
    assert.equal(calls.discoveryOptions.requiredEngineVersion, '1.3.0-alpha.2');
    assert.equal(calls.discoveryOptions.requiredEngineRevision, 'b'.repeat(40));
});
