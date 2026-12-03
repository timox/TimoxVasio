const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('node:crypto');
const { launchEngine, releaseEngine } = require('./engine-process');
const { ssl360Processes, writeSsl360Log, readSsl360Log } = require('./ssl360-processes');
const { discoverEngine } = require('./engine-discovery');
const WebSocket = require('ws');
const { ApiClient } = require('./api-client');
const artifactLock = require('../artifacts.lock.json');

let mainWindow;
let engineProcess;
let apiPort;
let apiClient;
let engineStopping = false;
let ssl12Process;
let ssl12Port;
let ssl12ModuleInstalled = false;
let ssl360Checked = false;
let ssl12ActionInProgress = false;
// Acquire before discovery: two launchers must not both observe a refused API
// connection and start competing audio engines.
// Keep the TVSD preview profile and its process lock across the product rename.
app.setPath('userData', path.join(app.getPath('appData'), 'timox-vsounddealer'));
const ssl360LogFile = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'TimoxVasio', 'logs', 'ssl360.log');
const logSsl360 = (level, message) => writeSsl360Log(ssl360LogFile, level, message)
    .catch(error => console.error('Could not write SSL 360° log:', error.message));
app.setName('TimoxVSSC');
const ownsGuiLock = app.requestSingleInstanceLock();
if (!ownsGuiLock) app.quit();
app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
});
function createApiReadiness() {
    let resolve;
    let reject;
    const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
    // Startup can fail before the renderer has attached its IPC handlers.
    promise.catch(() => {});
    return { promise, resolve, reject };
}
let apiReady = createApiReadiness();
const isDev = !app.isPackaged;

function notify(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function startEngine() {
    if (engineProcess) return apiReady.promise;
    apiReady = createApiReadiness();
    const readiness = apiReady;
    const enginePath = isDev
        ? path.resolve(__dirname, '../../build_codex_110/Release/TimoxVirtualAsioEngine.exe')
        : path.join(process.resourcesPath, 'backend/TimoxVirtualAsioEngine.exe');
    if (!fs.existsSync(enginePath)) {
        const error = new Error(`TimoxVirtualAsioEngine.exe is missing from the expected path: ${enginePath}`);
        console.error(error.message);
        readiness.reject(error);
        notify('engine-connection', { connected: false, error: error.message });
        return readiness.promise;
    }
    engineProcess = launchEngine(enginePath, [], path.dirname(enginePath));
    engineProcess.on('spawn', () => console.log(`VASIO engine started: ${enginePath} (PID ${engineProcess.pid})`));
    let stdoutBuffer = '';
    engineProcess.stdout.on('data', data => {
        stdoutBuffer += data.toString();
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop();
        for (const line of lines) {
            try {
                const message = JSON.parse(line);
                if (message.event === 'api.ready' && Number.isInteger(message.port)) {
                    apiPort = message.port;
                    readiness.resolve(apiPort);
                    notify('engine-connection', { connected: true, port: apiPort });
                }
            } catch (_) {
                if (line.trim()) console.log(`VASIO: ${line}`);
            }
        }
    });
    engineProcess.stderr.on('data', data => {
        const message = data.toString();
        console.error(`VASIO: ${message}`);
        notify('engine-diagnostic', message);
    });
    engineProcess.on('error', error => {
        readiness.reject(error);
        engineProcess = null;
        notify('engine-connection', { connected: false, error: error.message });
    });
    engineProcess.on('exit', (code, signal) => {
        console.error(`VASIO engine exited: code=${code} signal=${signal}`);
        if (apiReady === readiness && !engineStopping)
            readiness.reject(new Error('TimoxVirtualAsioEngine stopped before the API started'));
        apiPort = undefined;
        engineProcess = null;
        if (apiClient) apiClient.close();
        apiClient = null;
        notify('engine-connection', { connected: false, code, signal });
    });
    return readiness.promise;
}

function startSsl12Module() {
    const modulePath = isDev
        ? path.resolve(__dirname, '../../build_codex_110/Release/TimoxSsl12Module.exe')
        : path.join(process.resourcesPath, 'ssl12/TimoxSsl12Module.exe');
    if (!fs.existsSync(modulePath)) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
        let ready = false;
        const startupTimeout = setTimeout(() => {
            if (ready) return;
            ssl12ModuleInstalled = false;
            ssl12Process?.kill();
            reject(new Error('SSL 12 module did not report a ready API'));
        }, 10000);
        ssl12Process = launchEngine(modulePath, [], path.dirname(modulePath));
        let buffer = '';
        ssl12Process.stdout.on('data', data => {
            buffer += data.toString();
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop();
            for (const line of lines) {
                try {
                    const message = JSON.parse(line);
                    if (message.event === 'ssl12.ready' && Number.isInteger(message.port)) {
                        ready = true;
                        ssl12ModuleInstalled = true;
                        clearTimeout(startupTimeout);
                        ssl12Port = message.port;
                        resolve(true);
                    }
                } catch (_) {
                    if (line.trim()) console.log(`SSL12: ${line}`);
                }
            }
        });
        ssl12Process.stderr.on('data', data => console.error(`SSL12: ${data.toString()}`));
        ssl12Process.once('error', error => {
            clearTimeout(startupTimeout);
            ssl12ModuleInstalled = false;
            reject(error);
        });
        ssl12Process.once('exit', () => {
            clearTimeout(startupTimeout);
            if (!ready) {
                ssl12ModuleInstalled = false;
                reject(new Error('SSL 12 module stopped before its API started'));
            }
            ssl12Port = undefined;
            ssl12Process = null;
        });
    });
}

async function attachToExistingEngine() {
    const requiredApiVersion = '1.1';
    const expectedEngine = isDev
        ? JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../build_codex_110/Release/engine-build.json'), 'utf8'))
        : artifactLock.release.engine;
    const port = await discoverEngine(fetch, {
        requiredApiVersion,
        requiredEngineVersion: expectedEngine.version,
        requiredEngineRevision: expectedEngine.revision
    });
    if (port === null) return false;
    apiPort = port;
    apiReady.resolve(port);
    console.log(`Attached to existing TimoxVasio engine on 127.0.0.1:${port}`);
    return true;
}

async function getApiClient() {
    const port = await apiReady.promise;
    if (!apiClient) {
        apiClient = new ApiClient({
            baseUrl: `http://127.0.0.1:${port}`,
            webSocketUrl: `ws://127.0.0.1:${port}/api/v1/ws`,
            WebSocket
        });
        apiClient.on('event', event => notify('api:event', event));
        apiClient.on('disconnect', () => notify('api:disconnect'));
    }
    await apiClient.connect();
    return apiClient;
}

function createWindow() {
    const pwarArtifact = artifactLock.artifacts.find(item => item.component === 'pwar');
    const pwarModulePaths = isDev
        ? [path.resolve(__dirname, '../../build_codex_110/Release/PwarAsioClient.exe'),
            path.resolve(__dirname, '../..', pwarArtifact.sourcePath)]
        : [path.join(process.resourcesPath, 'backend/PwarAsioClient.exe')];
    const pwarModuleInstalled = pwarModulePaths.some(modulePath => {
        try { return fs.statSync(modulePath).isFile(); }
        catch { return false; }
    });
    mainWindow = new BrowserWindow({
        width: 1400, height: 900,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            additionalArguments: [
                ...(ssl12ModuleInstalled ? ['--ssl12-module-installed'] : []),
                ...(pwarModuleInstalled ? ['--pwar-module-installed'] : [])
            ],
            nodeIntegration: false,
            contextIsolation: true,
            enableRemoteModule: false
        }
    });
    mainWindow.on('page-title-updated', event => {
        event.preventDefault();
        mainWindow.setTitle(app.getName());
    });
    const startUrl = isDev
        ? (process.env.VASIO_CONTROL_URL || `http://localhost:${process.env.PORT || 4000}`)
        : `file://${path.join(__dirname, '../build/index.html')}`;
    mainWindow.loadURL(startUrl);
    if (isDev) mainWindow.webContents.openDevTools();
    mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('api:get-state', async () => (await getApiClient()).getState());
ipcMain.handle('api:get-connection-recovery', async () =>
    (await getApiClient()).httpRequest('GET', '/api/v1/connection-recovery'));
ipcMain.handle('api:update-connection-recovery', async (_event, update) =>
    (await getApiClient()).httpRequest('PUT', '/api/v1/connection-recovery', update));
ipcMain.handle('api:get-drivers', async () => (await getApiClient()).getDrivers());
ipcMain.handle('api:get-wasapi-devices', async () => (await getApiClient()).getWasapiDevices());
ipcMain.handle('api:get-windows-audio-applications', async () => (await getApiClient()).getWindowsAudioApplications());
ipcMain.handle('system:get-network-addresses', () => Object.entries(os.networkInterfaces())
    .flatMap(([name, entries]) => (entries || []).map(entry => ({ name, ...entry })))
    .filter(entry => (entry.family === 'IPv4' || entry.family === 4) && !entry.internal && !entry.address.startsWith('169.254.'))
    .map(({ name, address }) => ({ name, address }))
    .filter((entry, index, addresses) => addresses.findIndex(candidate => candidate.name === entry.name && candidate.address === entry.address) === index));
ipcMain.handle('api:get-application-profiles', async () => (await getApiClient()).getApplicationProfiles());
ipcMain.handle('api:replace-application-profiles', async (_event, profiles) =>
    (await getApiClient()).replaceApplicationProfiles(profiles));
ipcMain.handle('api:get-diagnostics', async (_event, limit = 200) => {
    const count = Number.isInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    const [engine, ssl360] = await Promise.allSettled([
        getApiClient().then(client => client.getDiagnostics(count)), readSsl360Log(ssl360LogFile, count)
    ]);
    if (ssl360.status === 'rejected') console.error('Could not read SSL 360° log:', ssl360.reason.message);
    const sslEntries = ssl360.status === 'fulfilled' ? ssl360.value : [];
    if (engine.status === 'rejected') {
        if (!sslEntries.length) throw engine.reason;
        return { level: 'info', entries: sslEntries, engineError: engine.reason.message };
    }
    return { ...engine.value, entries: [...engine.value.entries, ...sslEntries]
        .sort((left, right) => left.timestamp.localeCompare(right.timestamp)).slice(-count) };
});
ipcMain.handle('api:set-diagnostic-level', async (_event, level) => (await getApiClient()).setDiagnosticLevel(level));
ipcMain.handle('api:execute-command', async (_event, command) => (await getApiClient()).sendCommand(command));
ipcMain.handle('audio:recording-choose-path', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const defaultName = `TimoxVasio-${new Date().toISOString().replace(/[:.]/g, '-')}.wav`;
    const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Choose WAV recording file',
        defaultPath: path.join(app.getPath('music'), defaultName),
        filters: [{ name: 'WAV audio', extensions: ['wav'] }]
    });
    return result.canceled ? null : result.filePath;
});
ipcMain.handle('api:http-request', async (_event, method, path, body) =>
    (await getApiClient()).httpRequest(method, path, body));
async function requestSsl12(method, body) {
    if (!ssl12Port || !['GET', 'PUT'].includes(method)) throw new Error('SSL 12 module is unavailable');
    const response = await fetch(`http://127.0.0.1:${ssl12Port}/api/v1/devices/ssl12`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
}
function requireSsl12Workspace(event) {
    if (!ssl12Port || !mainWindow || mainWindow.isDestroyed() || event.senderFrame !== mainWindow.webContents.mainFrame)
        throw new Error('SSL 12 workspace is unavailable');
}
async function changeSsl12Owner(operation) {
    if (ssl12ActionInProgress) throw new Error('An SSL 12 action is already in progress');
    ssl12ActionInProgress = true;
    try { return await operation(); }
    finally { ssl12ActionInProgress = false; }
}
ipcMain.handle('ssl12:http-request', (event, method, body) => {
    if (method !== 'PUT' || typeof body?.enabled !== 'boolean') return requestSsl12(method, body);
    requireSsl12Workspace(event);
    return changeSsl12Owner(async () => {
        if (body.enabled) {
            if (!ssl360Checked) throw new Error('Check for SSL 360° processes first');
            const { processes } = await ssl360Processes();
            if (processes.length) throw new Error(`Stop SSL 360° first: ${processes.join(', ')}`);
        }
        return requestSsl12(method, body);
    });
});
ipcMain.handle('ssl12:ssl360-processes', async event => {
    requireSsl12Workspace(event);
    const { processes } = await ssl360Processes();
    ssl360Checked = true;
    return processes;
});
ipcMain.handle('ssl12:ssl360-action', (event, action) => changeSsl12Owner(async () => {
    requireSsl12Workspace(event);
    if (!ssl360Checked || !['start', 'stop'].includes(action)) throw new Error('Check for SSL 360° processes first');
    const starting = action === 'start';
    const title = starting ? 'Start SSL 360°' : 'Stop SSL 360°';
    await logSsl360('info', `${title} requested.`);
    try {
        if (starting) {
            const module = await requestSsl12('GET');
            if (module.status !== 200 || module.body.enabled !== false) throw new Error('Disable SSL 12 Direct Control before starting SSL 360°');
        }
        const { processes } = await ssl360Processes();
        if ((starting && processes.length) || (!starting && !processes.length)) {
            await logSsl360('info', `SSL 360° was already ${starting ? 'running' : 'closed'}.`);
            return { canceled: false, started: false, processes };
        }
        if (!starting) {
            const { response } = await dialog.showMessageBox(mainWindow, {
                type: 'warning', title, message: `${title}?`,
                detail: `${processes.join(', ')}\n\nSave your SSL 360° work first. SSL 360° controllers and integrations will stop. Windows may force the listed processes to exit.`,
                buttons: ['Cancel', title], defaultId: 0, cancelId: 0
            });
            if (response !== 1) {
                await logSsl360('info', `${title} cancelled.`);
                return { canceled: true, processes };
            }
        }
        const result = await ssl360Processes(action);
        for (const { level, message } of result.events) await logSsl360(level, message);
        if (result.error) throw new Error(result.error);
        const complete = starting ? result.started && result.processes.length === 2 : !result.processes.length;
        await logSsl360(complete ? 'info' : 'warning',
            `${title} ${complete ? 'completed' : 'incomplete'}. Processes detected: ${result.processes.join(', ') || 'none'}.`);
        return { canceled: false, started: result.started, processes: result.processes };
    } catch (error) {
        await logSsl360('error', `${title} failed. ${error.message}`);
        throw error;
    }
}));
ipcMain.handle('api:configuration-apply', async (_event, configuration) =>
    (await getApiClient()).applyConfiguration(configuration));
ipcMain.handle('api:driver-backup', async (_event, { targetDriverId, previousConfiguration, routes }) => {
    if (typeof targetDriverId !== 'string' || !Array.isArray(previousConfiguration?.routes) || !Array.isArray(routes))
        throw new Error('Driver backup requires the previous configuration and its connections.');
    const directory = path.join(app.getPath('userData'), 'driver-backups');
    const createdAt = new Date().toISOString();
    const backupPath = path.join(directory, `driver-${createdAt.replace(/[:.]/g, '-')}-${randomUUID()}.json`);
    const temporaryPath = `${backupPath}.tmp`;
    await fs.promises.mkdir(directory, { recursive: true });
    try {
        const file = await fs.promises.open(temporaryPath, 'wx');
        try {
            await file.writeFile(JSON.stringify({ formatVersion: 1, createdAt, targetDriverId, previousConfiguration, routes }, null, 2) + '\n');
            await file.sync();
        } finally {
            await file.close();
        }
        await fs.promises.rename(temporaryPath, backupPath);
        return backupPath;
    } catch (error) {
        await fs.promises.rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
    }
});
ipcMain.handle('engine:start', async () => {
    const port = await apiReady.promise;
    await (await getApiClient()).sendCommand({ id: `engine-start-${Date.now()}`, command: 'engine.start' });
    return { running: true, port };
});
ipcMain.handle('engine:stop', async () => {
    const client = await getApiClient();
    await client.stopEngine();
    return { running: true, audioRunning: false, port: apiPort };
});
app.whenReady().then(async () => {
    if (!ownsGuiLock) return;
    try {
        if (!await attachToExistingEngine()) await startEngine();
    } catch (error) {
        apiReady.reject(error);
        console.error(error.message);
    }
    try { await startSsl12Module(); }
    catch (error) { console.error(`Unable to start SSL 12 module: ${error.message}`); }
    createWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (ownsGuiLock && !mainWindow) createWindow(); });
app.on('before-quit', () => {
    if (apiClient) apiClient.close();
    if (engineProcess) releaseEngine(engineProcess);
    if (ssl12Process) ssl12Process.kill();
});

Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }] },
    { label: 'View', submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.reload() },
        { label: 'Developer Tools', accelerator: 'CmdOrCtrl+I', click: () => mainWindow && mainWindow.toggleDevTools() }
    ] }
]));
