const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

async function launch(ownsLock, isPackaged = true, appData = '/app-data', pwarInstalled = false, midiPreview = false, configurationError = null) {
    const calls = { fetch: 0, spawn: 0, windows: 0, quit: 0, focus: 0, restore: 0, paths: {}, name: null };
    const handlers = new Map();
    const app = Object.assign(new EventEmitter(), {
        isPackaged,
        getPath: key => calls.paths[key] || appData,
        setPath: (key, value) => { calls.paths[key] = value; },
        setName: value => { calls.name = value; },
        getName: () => calls.name,
        getVersion: () => '1.3.2-alpha.1',
        requestSingleInstanceLock: () => ownsLock,
        whenReady: () => Promise.resolve(),
        quit: () => { calls.quit++; }
    });
    class Window extends EventEmitter {
        constructor(options) { super(); calls.windows++; calls.windowOptions = options; this.webContents = { on() {}, send() {}, openDevTools() {} }; }
        loadURL() {}
        loadFile(file) { calls.loadedFile = file; }
        isDestroyed() { return false; }
        isMinimized() { return true; }
        restore() { calls.restore++; }
        focus() { calls.focus++; }
    }
    vm.runInNewContext(fs.readFileSync(require.resolve('./main'), 'utf8'), {
        require: name => {
            if (name === 'electron') return { app, BrowserWindow: Window,
                ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
                Menu: { buildFromTemplate: x => x, setApplicationMenu() {} } };
            if (name === 'fs') return { ...fs, readFileSync(file, ...args) {
                if (String(file).includes('build_codex_110') && String(file).endsWith('engine-build.json'))
                    return JSON.stringify({ version: '1.3.0-alpha.2', revision: 'b'.repeat(40) });
                if (String(file).includes('midi-132') && String(file).endsWith('engine-build.json'))
                    return JSON.stringify({ version: '1.3.0-alpha.2', revision: 'c'.repeat(40) });
                return fs.readFileSync(file, ...args);
            }, statSync(file, ...args) {
                if (path.basename(file) !== 'PwarAsioClient.exe') return fs.statSync(file, ...args);
                calls.pwarPath = file;
                if (!pwarInstalled) throw new Error('PWAR module inaccessible');
                return { isFile: () => true };
            } };
            if (name === './engine-process') return { launchEngine() { calls.spawn++; throw new Error('Unexpected spawn'); } };
            if (name === 'ws') return class WebSocket {};
            if (name === './api-client') return { ApiClient: class ApiClient extends EventEmitter {
                async connect() {}
                async getState() { return { engine: {}, routes: [] }; }
                async applyConfiguration() { if (configurationError) throw configurationError; return { accepted: true }; }
            } };
            if (name === './engine-discovery') return { discoverEngine: async (_fetch, options) => { calls.fetch++; calls.discoveryOptions = options;
                assert.equal(options.requiredApiVersion, '2.0');
                assert.equal(options.requiredEngineVersion, require('../artifacts.lock.json').release.engine.version);
                assert.match(options.requiredEngineRevision, /^[a-f0-9]{40}$/); return 52525; } };
            return require(name);
        },
        __dirname, process: {
            ...process, resourcesPath: '/resources',
            env: { ...process.env, TIMOXVASIO_MIDI_PREVIEW: midiPreview ? '1' : '' }
        }, fetch: () => {}, console: { log() {}, error() {} }
    });
    await new Promise(resolve => setImmediate(resolve));
    return { calls, app, handlers };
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
    assert.equal(calls.name, 'TimoxVasio');
    assert.equal(calls.windowOptions.title, 'TimoxVasio');
    assert.equal(calls.windowOptions.icon, path.join(__dirname, 'icons', 'icon.ico'));
    assert.equal(calls.paths.userData, require('path').join('/app-data', 'timox-vsounddealer'));
    assert.equal(calls.windows, 1);
    assert.ok(!calls.windowOptions.webPreferences.additionalArguments.includes('--pwar-module-installed'));
    app.emit('second-instance');
    assert.equal(calls.restore, 1);
    assert.equal(calls.focus, 1);
    assert.equal(calls.windows, 1);
    assert.equal(calls.spawn, 0);
});
test('only an installed PWAR binary advertises the module without launching it', async () => {
    const { calls } = await launch(true, true, '/app-data', true);
    assert.equal(calls.pwarPath, path.join('/resources', 'backend', 'PwarAsioClient.exe'));
    assert.ok(calls.windowOptions.webPreferences.additionalArguments.includes('--pwar-module-installed'));
    assert.equal(calls.spawn, 0);
});
test('development GUI pins discovery to the canonical engine build receipt', async () => {
    const { calls } = await launch(true, false);
    assert.equal(calls.discoveryOptions.requiredEngineVersion, '1.3.0-alpha.2');
    assert.equal(calls.discoveryOptions.requiredEngineRevision, 'b'.repeat(40));
});

test('MIDI preview uses the MIDI build receipt, isolated profile and compiled renderer', async () => {
    const { calls } = await launch(true, false, '/app-data', true, true);
    assert.equal(calls.discoveryOptions.requiredEngineRevision, 'c'.repeat(40));
    assert.equal(calls.paths.userData, path.resolve(__dirname, '../../build/midi-132/preview-gui'));
    assert.equal(calls.loadedFile, path.resolve(__dirname, '../build/index.html'));
    assert.match(calls.name, /MIDI.*1.3.2-alpha.1/);
    assert.deepEqual([...calls.windowOptions.webPreferences.additionalArguments], []);
});

test('driver backups are complete separate JSON files in the user profile', async t => {
    const appData = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'timox-driver-backup-'));
    t.after(() => fs.promises.rm(appData, { recursive: true, force: true }));
    const { handlers } = await launch(false, true, appData);
    const save = handlers.get('api:driver-backup');
    const route = { id: 'out', sourceEndpointId: 'virtual:TimoxVasio:42:output:1',
        destinationEndpointId: 'physical:old:output:1', gainDb: -2, mute: false };
    const plan = { targetDriverId: 'new', previousConfiguration: { physicalDriverId: 'old',
        sampleRate: 48000, bufferFrames: 256, routes: [route] }, routes: [route] };
    const backups = await Promise.all([save(null, plan), save(null, plan)]);
    const directory = path.join(appData, 'timox-vsounddealer', 'driver-backups');
    assert.notEqual(backups[0], backups[1]);
    assert.deepEqual((await fs.promises.readdir(directory)).sort(), backups.map(file => path.basename(file)).sort());
    for (const file of backups) {
        assert.equal(path.dirname(file), directory);
        const { createdAt, formatVersion, ...savedPlan } = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        assert.equal(formatVersion, 1);
        assert.ok(Number.isFinite(Date.parse(createdAt)));
        assert.deepEqual(savedPlan, plan);
    }
});


test('configuration conflict codes survive Electron IPC error serialization', async () => {
    const error = Object.assign(new Error('Configuration changed'), { code: 'CONFIGURATION_CONFLICT' });
    const { handlers } = await launch(true, true, '/app-data', false, false, error);
    await assert.rejects(handlers.get('api:configuration-apply')({}, { routes: [] }),
        /CONFIGURATION_CONFLICT: Configuration changed/);
});
