const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('node:crypto');
const { launchEngine, releaseEngine, killEngine } = require('./engine-process');
const { writeSsl360Log, readJsonLog } = require('./ssl360-processes');
const { createSsl12Ownership } = require('./ssl12-ownership');
const { discoverEngine } = require('./engine-discovery');
const WebSocket = require('ws');
const { ApiClient } = require('./api-client');
const { createChangeLog, describeRouting, describeMidi, settings } = require('./change-log');
const { createRemoteAccess } = require('./remote-access');
const artifactLock = require('../artifacts.lock.json');
const isDev = !app.isPackaged;
const midiPreviewMode = isDev ? process.env.TIMOXVASIO_MIDI_PREVIEW : undefined;
const midiPreview = midiPreviewMode === '1' || midiPreviewMode === 'staged';
const midiPreviewRoot = path.resolve(__dirname, '../../build/midi-132');
const devEngineDirectory = midiPreview ? path.join(midiPreviewRoot, midiPreviewMode === 'staged' ? 'next' : 'Release')
    : path.resolve(__dirname, '../../build_codex_110/Release');

let mainWindow;
let engineProcess;
let apiPort;
let apiClient;
let engineStopping = false;
let ssl12Process;
let ssl12Port;
let ssl12ModuleInstalled = false;
// Acquire before discovery: two launchers must not both observe a refused API
// connection and start competing audio engines.
// Keep the TVSD preview profile and its process lock across the product rename.
app.setPath('userData', midiPreview ? path.join(midiPreviewRoot, 'preview-gui')
    : path.join(app.getPath('appData'), 'timox-vsounddealer'));
const logDirectory = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'TimoxVasio', 'logs');
const ssl360LogFile = path.join(logDirectory, 'ssl360.log');
const changeLogFile = path.join(logDirectory, 'changes.log');
const changeLog = createChangeLog({ file: changeLogFile,
    onEntry: entry => notifyWindow('api:event', { event: 'diagnostics.entry', payload: entry }),
    onError: error => console.error('Could not write the change log:', error.message) });
const logSsl360 = (level, message) => writeSsl360Log(ssl360LogFile, level, message)
    .catch(error => console.error('Could not write SSL 360° log:', error.message));
app.setName(midiPreview ? `TimoxVasio MIDI · ${app.getVersion()}` : 'TimoxVasio');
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

function notifyWindow(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// What the window learns about the engine, remote devices learn too.
function notify(channel, payload) {
    notifyWindow(channel, payload);
    if (channel === 'api:event') { if (payload.event !== 'diagnostics.entry') remoteAccess.broadcast(payload); }
    else if (['api:disconnect', 'engine-connection'].includes(channel)) remoteAccess.broadcast({ event: `remote.${channel}`, payload });
}

function startEngine() {
    if (engineProcess) return apiReady.promise;
    apiReady = createApiReadiness();
    const readiness = apiReady;
    const enginePath = isDev
        ? path.join(devEngineDirectory, 'TimoxVirtualAsioEngine.exe')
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
    const requiredApiVersion = '2.0';
    const expectedEngine = isDev
        ? JSON.parse(fs.readFileSync(path.join(devEngineDirectory, 'engine-build.json'), 'utf8'))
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

const midiRecorder = require('./midi-recorder').createRecorder();
let choosingTrace = false;
let midiEpoch = 0;
ipcMain.handle('midi:record', async (event, action, id, rows) => {
    if (!mainWindow || event.senderFrame !== mainWindow.webContents.mainFrame)
        throw new Error('MIDI recording requires the main window.');
    if (action !== 'start') return midiRecorder.command(id, action, rows);
    if (choosingTrace) throw new Error('Already choosing a MIDI file.');
    choosingTrace = true;
    const epoch = midiEpoch;
    try {
        const result = await dialog.showSaveDialog(mainWindow, {
            title: 'New MIDI conversation · choose an unused filename',
            defaultPath: 'MIDI-' + Date.now() + '.csv',
            filters: [{ name: 'CSV', extensions: ['csv'] }]
        });
        if (result.canceled || !midiStream.map || epoch !== midiEpoch) return null;
        if (path.extname(result.filePath).toLowerCase() !== '.csv') throw new Error('Choose a .csv file.');
        return await midiRecorder.start(result.filePath, rows[0]);
    } catch (error) {
        if (error.code === 'EEXIST') throw new Error('File already exists. Choose a new name.');
        throw error;
    } finally { choosingTrace = false; }
});

let midiStream = {};
let remoteMidi = false;
const engineMidiStream = () => ({ ...midiStream, map: !!midiStream.map || remoteMidi });
function setMidiStream({ map, trace, input1, tempo }) {
    midiStream = { map: !!map, trace: !!trace, input1: !!input1, tempo: !!tempo };
    if (!map) {
        ++midiEpoch;
        midiRecorder.close().catch(error => console.error(error));
    }
    apiClient?.setMidiStream(engineMidiStream());
}

async function getApiClient() {
    const port = await apiReady.promise;
    if (!apiClient) {
        apiClient = new ApiClient({
            baseUrl: `http://127.0.0.1:${port}`,
            webSocketUrl: `ws://127.0.0.1:${port}/api/v1/ws`,
            WebSocket
        });
        if (engineMidiStream().map || midiStream.trace) apiClient.setMidiStream(engineMidiStream());
        apiClient.on('event', event => notify('api:event', event));
        apiClient.on('disconnect', () => notify('api:disconnect'));
    }
    await apiClient.connect();
    return apiClient;
}

// Every change to the configuration goes through here, from this window or a remote device: it is
// logged with its author, and other screens receive the result.
const hostName = 'This PC';
async function logged(author, action, run, describe) {
    try {
        const result = await run();
        changeLog.writeAll(author, typeof describe === 'function' ? describe(result) : describe);
        return result;
    } catch (error) {
        changeLog.write('error', `${author}: ${action} failed: ${error.message}`);
        throw error;
    }
}
const accepted = response => {
    if (response.status >= 200 && response.status < 300) return response;
    throw Object.assign(new Error(response.body?.message || `HTTP ${response.status}`), { response });
};
// Answers keep their HTTP status: a refusal is logged, then returned as it came.
const answered = request => request.catch(error => { if (error.response) return error.response; throw error; });
async function changeMidi(author, section, value, describe) {
    const client = await getApiClient();
    const before = section === 'configuration' ? await client.getMidi() : null;
    const result = await logged(author, 'MIDI change', () => client.updateMidi(section, value), () => describe(before));
    if (result?.ports) notify('api:event', { event: 'midi.snapshot', payload: result });
    return result;
}
const changes = {
    applyConfiguration: async (author, configuration) => {
        const client = await getApiClient();
        const before = await client.getState().catch(() => null); // only to name the change in the log
        return logged(author, 'Configuration change', () => client.applyConfiguration(configuration), () => before ? describeRouting(before, configuration) : ['Configuration applied']);
    },
    replaceMidiConfiguration: (author, value) => changeMidi(author, 'configuration', value, before => describeMidi(before, value)),
    setMidiClock: (author, value) => changeMidi(author, 'clock', value, () => [`MIDI clock: ${settings(value)}`]),
    learnMidiClock: (author, value) => changeMidi(author, 'clock/learn', value, () => [`MIDI clock learning: ${settings(value)}`]),
    updateSsl12Controls: (author, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value) || 'enabled' in value)
            throw new TypeError('Expected SSL 12 control settings');
        return answered(logged(author, 'SSL 12 change', async () => accepted(await requestSsl12('PUT', value)),
            [`SSL 12: ${settings({ ...value, ...value.directRoute })}`]));
    },
    updateConnectionRecovery: async (_author, value) => (await getApiClient()).httpRequest('PUT', '/api/v1/connection-recovery', value),
    saveProfile: (author, profile) => answered(logged(author, 'Saving a profile', async () =>
        accepted(await (await getApiClient()).saveProfile(profile)), [`Profile saved: ${profile?.name || profile?.id}`])),
    applyProfile: (author, id, request) => answered(logged(author, 'Applying a profile', async () =>
        accepted(await (await getApiClient()).applyProfile(id, request)), [`Profile applied: ${id}`])),
    deleteProfile: (author, id) => answered(logged(author, 'Deleting a profile', async () =>
        accepted(await (await getApiClient()).deleteProfile(id)), [`Profile deleted: ${id}`])),
    // This window sends these three as plain commands, whoever holds the permission.
    resetAudio: author => logged(author, 'Restarting the engine', () => engineCommand('engine.reset'), ['Engine restarted']),
    startTestSignal: author => logged(author, 'Starting the test signal', () => engineCommand('audio.testSignal.start'), ['Test signal started']),
    stopTestSignal: author => logged(author, 'Stopping the test signal', () => engineCommand('audio.testSignal.stop'), ['Test signal stopped'])
};
const engineCommand = async command => (await getApiClient()).sendCommand({ id: `${command}-${randomUUID()}`, command });
// While a remote device edits, this window reads. Taking control back is one click away.
const hostChange = (name, ...args) => { remoteAccess.requireHost(); return changes[name](hostName, ...args); };

const remoteSettingsFile = path.join(app.getPath('userData'), 'remote-access.json');
const remoteAccess = createRemoteAccess({
    WebSocketServer: WebSocket.Server,
    root: path.join(__dirname, '../build'),
    features: () => ({ ssl12ModuleInstalled }),
    read: {
        getState: async () => (await getApiClient()).getState(),
        getDrivers: async () => (await getApiClient()).getDrivers(),
        getMidi: async () => (await getApiClient()).getMidi(),
        getSsl12State: () => requestSsl12('GET'),
        getConnectionRecovery: async () => (await getApiClient()).httpRequest('GET', '/api/v1/connection-recovery'),
        listProfiles: async query => (await getApiClient()).listProfiles(query)
    },
    change: changes,
    log: (level, message) => changeLog.write(level, message, 'remote'),
    onChange: state => notifyWindow('api:event', { event: 'remote.access', payload: state }),
    onStream: wanted => {
        if (wanted === remoteMidi) return;
        remoteMidi = wanted;
        apiClient?.setMidiStream(engineMidiStream());
    }
});
ipcMain.handle('remote:get-state', () => remoteAccess.state());
ipcMain.handle('remote:set-enabled', async (_event, enabled) => {
    const state = await remoteAccess.setEnabled(enabled === true);
    await fs.promises.writeFile(remoteSettingsFile, JSON.stringify({ enabled: state.enabled }));
    return state;
});
ipcMain.handle('remote:new-code', () => remoteAccess.renewCode());
ipcMain.handle('remote:grant', (_event, id) => remoteAccess.grant(id));
ipcMain.handle('remote:refuse', (_event, id) => remoteAccess.refuse(id));
ipcMain.handle('remote:take-back', () => remoteAccess.takeBack());
ipcMain.handle('remote:disconnect', (_event, id) => remoteAccess.disconnect(id));

function createWindow() {
    const pwarArtifact = artifactLock.artifacts.find(item => item.component === 'pwar');
    const pwarModulePaths = isDev
        ? [path.resolve(__dirname, '../../build_codex_110/Release/PwarAsioClient.exe'),
            path.resolve(__dirname, '../..', pwarArtifact.sourcePath)]
        : [path.join(process.resourcesPath, 'backend/PwarAsioClient.exe')];
    const pwarModuleInstalled = !midiPreview && pwarModulePaths.some(modulePath => {
        try { return fs.statSync(modulePath).isFile(); }
        catch { return false; }
    });
    mainWindow = new BrowserWindow({
        width: 1400, height: 900,
        title: app.getName(),
        icon: path.join(__dirname, 'icons', 'icon.ico'),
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
    if (isDev && !midiPreview) {
        mainWindow.loadURL(process.env.VASIO_CONTROL_URL || `http://localhost:${process.env.PORT || 4000}`);
        mainWindow.webContents.openDevTools();
    } else {
        mainWindow.loadFile(path.join(__dirname, '../build/index.html'));
    }
    mainWindow.webContents.on('did-start-loading', () => setMidiStream({}));
    mainWindow.on('closed', () => { setMidiStream({}); mainWindow = null; });
}

ipcMain.handle('api:get-state', async () => (await getApiClient()).getState());
const runWindowsTool = require('node:util').promisify(require('node:child_process').execFile);
async function windowsSnapshot(action) {
    const helper = isDev ? path.join(__dirname, '../native/build/Release/TimoxWindows.exe')
        : path.join(process.resourcesPath, 'TimoxWindows.exe');
    const { stdout } = await runWindowsTool(helper, [action], { windowsHide: true, timeout: 10000 });
    return JSON.parse(stdout);
}

async function wasapiDiagnostic() {
    const { formatSessions } = require('./wasapi-diagnostic');
    return formatSessions(await windowsSnapshot('wasapi-sessions'));
}

function midiDiagnostic() {
    const backend = isDev ? devEngineDirectory : path.join(process.resourcesPath, 'backend');
    return require('./midi-diagnostic').diagnoseMidi(apiClient, path.join(backend, 'midi'));
}
ipcMain.handle('diagnostic:midi', midiDiagnostic);
ipcMain.handle('diagnostic:export-logs', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Export TimoxVasio logs',
        defaultPath: path.join(app.getPath('documents'), 'TimoxVasio-logs-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip'),
        filters: [{ name: 'ZIP archive', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const sessions = await wasapiDiagnostic().catch(error => 'WASAPI session diagnostic failed · ' + (error.code || 'Windows helper error'));
    return require('./export-logs').exportLogs(path.dirname(ssl360LogFile), result.filePath, await midiDiagnostic(), sessions);
});
ipcMain.handle('api:diagnostic-show', async (_event, topic) => {
    if (topic === 'wasapi') return wasapiDiagnostic();
    const executable = app.isPackaged ? path.join(path.dirname(process.execPath), 'bin', 'TimoxConsole.exe') : null;
    return require('./diagnostic-console').showDiagnostic(await getApiClient(), executable, topic);
});
const groups = require('./midi-groups').midiGroups(process.env.LOCALAPPDATA);
ipcMain.handle('midi:virtual-enabled', () => groups.enabled());
ipcMain.handle('midi:enable-virtual', (_event, enabled) => groups.enable(enabled));
let midiActionPending = false;
async function midiAction(event, action) {
    if (!mainWindow || event.senderFrame !== mainWindow.webContents.mainFrame)
        throw new Error('MIDI recovery requires the main window.');
    if (midiActionPending) throw new Error('MIDI recovery already in progress.');
    midiActionPending = true;
    try {
        const { recover, restartModule, confirmStopModule } = require('./midi-service');
        if (action === 'stop') return await confirmStopModule(getApiClient, options => dialog.showMessageBox(mainWindow, options));
        if (action === 'restart') return await restartModule(await getApiClient());
        const { response } = await dialog.showMessageBox(mainWindow, {
            type: 'warning', message: 'Restart Windows MIDI Services?',
            detail: 'This interrupts MIDI in all applications. Save your work first. Windows may ask for administrator approval. A forced service stop requires separate confirmation.',
            buttons: ['Cancel', 'Restart service'], defaultId: 0, cancelId: 0
        });
        if (response !== 1) return;
        let failure;
        try { await recover(await getApiClient(), await groups.enabled()); }
        catch (error) { failure = error.message; }
        // The MIDI workspace can unmount while the companion is stopped.
        if (mainWindow) await dialog.showMessageBox(mainWindow, {
            type: failure ? 'warning' : 'info',
            message: failure || 'Windows MIDI Services and the TimoxVasio MIDI module are running.',
            detail: 'You may need to reopen MIDI devices in other applications.'
        });
    } finally { midiActionPending = false; }
}
ipcMain.handle('midi:stop-module', event => midiAction(event, 'stop'));
ipcMain.handle('midi:restart-module', event => midiAction(event, 'restart'));
ipcMain.handle('midi:restart-service', event => midiAction(event, 'service'));
ipcMain.handle('midi:groups', () => groups.read());
ipcMain.handle('midi:save-groups', (_event, names) => groups.save(names));
ipcMain.handle('midi:stream', async (_event, settings) => {
    setMidiStream(settings);
    if (midiStream.map || midiStream.trace) await getApiClient();
});
const linkAudio = require('./link-audio').createLinkAudio(
    path.join(isDev ? devEngineDirectory : path.join(process.resourcesPath, 'backend'), 'TimoxLinkClient.exe'),
    state => notifyWindow('link-audio:state', state));
ipcMain.handle('link-audio:command', (_event, command) => {
    if (command.op !== 'status') remoteAccess.requireHost();
    return linkAudio.request(command);
});
ipcMain.handle('link-player:open', async () => {
    remoteAccess.requireHost();
    const selected = await dialog.showOpenDialog(mainWindow, {
        title: 'Select build.json from the shared SCMixer Link player package',
        properties: ['openFile'], filters: [{ name: 'SCMixer build receipt', extensions: ['json'] }]
    });
    if (selected.canceled) return null;
    return require('./shared-link-player').openSharedLinkPlayer(selected.filePaths[0]);
});
ipcMain.handle('link:get', async () => (await getApiClient()).getLink());
ipcMain.handle('link:set', (_event, value) => {
    remoteAccess.requireHost();
    return logged(hostName, 'Link change', async () => (await getApiClient()).setLink(value),
        () => [`Ableton Link: ${settings(value)}`]);
});
ipcMain.handle('midi:get-state', async () => (await getApiClient()).getMidi());
ipcMain.handle('midi:clock-trace', async (_event, cursor, input1) => (await getApiClient()).getMidi(true, undefined, undefined, cursor, input1));
ipcMain.handle('midi:observe', async (_event, ports, after) => (await getApiClient()).getMidi(true, ports, after));
ipcMain.handle('midi:replace-configuration', async (_event, configuration) => hostChange('replaceMidiConfiguration', configuration));
ipcMain.handle('midi:set-clock', async (_event, value) => hostChange('setMidiClock', value));
ipcMain.handle('midi:learn-clock', async (_event, request) => hostChange('learnMidiClock', request));
ipcMain.handle('api:get-connection-recovery', async () =>
    (await getApiClient()).httpRequest('GET', '/api/v1/connection-recovery'));
ipcMain.handle('api:update-connection-recovery', async (_event, update) => hostChange('updateConnectionRecovery', update));
ipcMain.handle('api:get-drivers', async () => (await getApiClient()).getDrivers());
ipcMain.handle('api:get-wasapi-devices', async () => (await getApiClient()).getWasapiDevices());
ipcMain.handle('api:get-windows-audio-applications', async () => {
    const [inventory, runningExecutableNames] = await Promise.all([
        getApiClient().then(client => client.getWindowsAudioApplications()),
        windowsSnapshot('process-names')
    ]);
    return { ...inventory, runningExecutableNames };
});
ipcMain.handle('system:get-network-addresses', () => Object.entries(os.networkInterfaces())
    .flatMap(([name, entries]) => (entries || []).map(entry => ({ name, ...entry })))
    .filter(entry => (entry.family === 'IPv4' || entry.family === 4) && !entry.internal && !entry.address.startsWith('169.254.'))
    .map(({ name, address }) => ({ name, address }))
    .filter((entry, index, addresses) => addresses.findIndex(candidate => candidate.name === entry.name && candidate.address === entry.address) === index));
ipcMain.handle('api:list-profiles', async (_event, query) => (await getApiClient()).listProfiles(query));
ipcMain.handle('api:save-profile', async (_event, profile) => hostChange('saveProfile', profile));
ipcMain.handle('api:delete-profile', async (_event, id) => hostChange('deleteProfile', id));
ipcMain.handle('api:apply-profile', async (_event, id, request) => hostChange('applyProfile', id, request));
ipcMain.handle('api:get-diagnostics', async (_event, limit = 200) => {
    const count = Number.isInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    const [engine, ssl360, changed] = await Promise.allSettled([
        getApiClient().then(client => client.getDiagnostics(count)), readJsonLog(ssl360LogFile, count), readJsonLog(changeLogFile, count)
    ]);
    if (ssl360.status === 'rejected') console.error('Could not read SSL 360° log:', ssl360.reason.message);
    if (changed.status === 'rejected') console.error('Could not read the change log:', changed.reason.message);
    const localEntries = [ssl360, changed].flatMap(log => log.status === 'fulfilled' ? log.value : [])
        .sort((left, right) => left.timestamp.localeCompare(right.timestamp)).slice(-count);
    if (engine.status === 'rejected') {
        if (!localEntries.length) throw engine.reason;
        return { level: 'info', entries: localEntries, engineError: engine.reason.message };
    }
    return { ...engine.value, entries: [...engine.value.entries, ...localEntries]
        .sort((left, right) => left.timestamp.localeCompare(right.timestamp)).slice(-count) };
});
ipcMain.handle('api:set-diagnostic-level', async (_event, level) => (await getApiClient()).setDiagnosticLevel(level));
// Measuring, recording and recovering the engine change no setting: they stay available here at all times.
const alwaysAvailable = /^(audio\.(correlation|quality|recording|testSignal)\b|performance\.|driver\.diagnose$|wasapi\.output\.test$|engine\.reset$)/;
ipcMain.handle('api:execute-command', async (_event, command) => {
    const client = await getApiClient();
    if (alwaysAvailable.test(command?.command)) return client.sendCommand(command);
    remoteAccess.requireHost();
    if (command?.command === 'configuration.apply') return changes.applyConfiguration(hostName, command.payload);
    return logged(hostName, command?.command, () => client.sendCommand(command), [`${command?.command} ${settings(command?.payload)}`.trim()]);
});
// Restart engine: stop the engine process, whoever started it, then launch a fresh one.
ipcMain.handle('engine:restart', async () => {
    // A forced kill skips the WAV finalization: stop an active recording first, through the engine.
    // Bounded: a hung engine (the very case for a restart) must not block the recovery.
    try {
        const client = await getApiClient();
        let timer;
        await Promise.race([
            client.sendCommand({ id: `restart-recording-${Date.now()}`, command: 'audio.recording.stop' }),
            new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 3000); })
        ]).finally(() => clearTimeout(timer));
    } catch { /* no active recording, or engine not answering within 3 s: the recording may be truncated */ }
    engineStopping = true;
    try {
        if (apiClient) apiClient.close();
        apiClient = null;
        await killEngine();
        for (let wait = 0; wait < 50 && engineProcess; wait++) await new Promise(resolve => setTimeout(resolve, 100));
        engineProcess = null;
        apiPort = undefined;
    } finally { engineStopping = false; }
    await startEngine();
    await getApiClient();
    return { restarted: true };
});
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
ipcMain.handle('api:http-request', async (_event, method, route, body) => {
    const client = await getApiClient();
    if (method === 'GET' || route === '/api/v1/diagnostics') return client.httpRequest(method, route, body);
    remoteAccess.requireHost();
    return answered(logged(hostName, route.split('/').pop(), async () => accepted(await client.httpRequest(method, route, body)),
        [`${route.split('/').pop()}: ${settings(body)}`]));
});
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
const ssl12Ownership = createSsl12Ownership({
    getSsl12State: () => requestSsl12('GET'),
    enableSsl12: enabled => requestSsl12('PUT', { enabled }),
    log: logSsl360,
    confirmStop: async processes => {
        const title = 'Stop SSL 360°';
        const { response } = await dialog.showMessageBox(mainWindow, {
            type: 'warning', title, message: `${title}?`,
            detail: `${processes.join(', ')}\n\nSave your SSL 360° work first. SSL 360° controllers and integrations will stop. Windows may force the listed processes to exit.`,
            buttons: ['Cancel', title], defaultId: 0, cancelId: 0
        });
        return response === 1;
    }
});
ipcMain.handle('ssl12:get-state', event => {
    requireSsl12Workspace(event);
    return requestSsl12('GET');
});
ipcMain.handle('ssl12:set-enabled', (event, enabled) => {
    requireSsl12Workspace(event);
    if (typeof enabled !== 'boolean') throw new TypeError('Expected an SSL 12 ownership state');
    remoteAccess.requireHost();
    return logged(hostName, 'SSL 12 control', () => ssl12Ownership.setEnabled(enabled), [`SSL 12 direct control ${enabled ? 'on' : 'off'}`]);
});
ipcMain.handle('ssl12:update-controls', (event, values) => {
    requireSsl12Workspace(event);
    return hostChange('updateSsl12Controls', values);
});
ipcMain.handle('ssl12:ssl360-processes', event => {
    requireSsl12Workspace(event);
    return ssl12Ownership.check();
});
ipcMain.handle('ssl12:ssl360-action', (event, action) => {
    requireSsl12Workspace(event);
    return ssl12Ownership.setSsl360Running(action);
});
ipcMain.handle('api:configuration-apply', async (_event, configuration) => {
    try { return await hostChange('applyConfiguration', configuration); }
    catch (error) {
        // Electron preserves the message, but drops custom error properties such as code.
        if (error.code) throw new Error(`${error.code}: ${error.message}`);
        throw error;
    }
});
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
    remoteAccess.requireHost();
    const port = await apiReady.promise;
    await (await getApiClient()).sendCommand({ id: `engine-start-${Date.now()}`, command: 'engine.start' });
    return { running: true, port };
});
ipcMain.handle('engine:stop', async () => {
    remoteAccess.requireHost();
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
    try { if (!midiPreview) await startSsl12Module(); }
    catch (error) { console.error(`Unable to start SSL 12 module: ${error.message}`); }
    createWindow();
    const saved = await fs.promises.readFile(remoteSettingsFile, 'utf8').then(JSON.parse).catch(() => null);
    if (saved?.enabled === true && !midiPreview) await remoteAccess.start();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (ownsGuiLock && !mainWindow) createWindow(); });
app.on('before-quit', event => {
    if (midiRecorder.pending()) {
        event.preventDefault();
        midiRecorder.close().catch(error => console.error(error)).finally(() => app.quit());
        return;
    }
    remoteAccess.stop();
    if (apiClient) apiClient.close();
    linkAudio.dispose();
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
