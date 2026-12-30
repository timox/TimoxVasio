const { contextBridge, ipcRenderer } = require('electron');
const ssl12ModuleInstalled = process.argv.includes('--ssl12-module-installed');
const executeCommand = request => ipcRenderer.invoke('api:execute-command', request);
const httpRequest = (method, path, body) => ipcRenderer.invoke('api:http-request', method, path, body);
const command = (name, payload) => executeCommand({
    id: `${name}-${Date.now()}`, command: name, ...(payload === undefined ? {} : { payload })
});

contextBridge.exposeInMainWorld('electronAPI', {
    onEngineConnection: callback => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('engine-connection', listener);
        return () => ipcRenderer.removeListener('engine-connection', listener);
    },
    onEngineDiagnostic: callback => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('engine-diagnostic', listener);
        return () => ipcRenderer.removeListener('engine-diagnostic', listener);
    }
});

contextBridge.exposeInMainWorld('vasio', {
    ssl12ModuleInstalled,
    pwarModuleInstalled: process.argv.includes('--pwar-module-installed'),
    getSsl12State: () => ipcRenderer.invoke('ssl12:get-state'),
    setSsl12Enabled: enabled => ipcRenderer.invoke('ssl12:set-enabled', enabled),
    updateSsl12Controls: changes => ipcRenderer.invoke('ssl12:update-controls', changes),
    getSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-processes'),
    stopSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-action', 'stop'),
    startSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-action', 'start'),
    diagnoseMidi: () => ipcRenderer.invoke('diagnostic:midi'),
    exportLogs: () => ipcRenderer.invoke('diagnostic:export-logs'),
    diagnosticShow: topic => ipcRenderer.invoke('api:diagnostic-show', topic),
    getState: () => ipcRenderer.invoke('api:get-state'),
    midiVirtualEnabled: () => ipcRenderer.invoke('midi:virtual-enabled'),
    enableMidiVirtual: enabled => ipcRenderer.invoke('midi:enable-virtual', enabled),
    recordMidi: (action, id, rows) => ipcRenderer.invoke('midi:record', action, id, rows),
    stopMidiModule: () => ipcRenderer.invoke('midi:stop-module'),
    restartMidiModule: () => ipcRenderer.invoke('midi:restart-module'),
    restartMidiService: () => ipcRenderer.invoke('midi:restart-service'),
    getMidiGroups: () => ipcRenderer.invoke('midi:groups'),
    saveMidiGroups: names => ipcRenderer.invoke('midi:save-groups', names),
    setMidiStream: settings => ipcRenderer.invoke('midi:stream', settings),
    linkAudio: command => ipcRenderer.invoke('link-audio:command', command),
    openLinkPlayer: () => ipcRenderer.invoke('link-player:open'),
    onLinkAudio: callback => {
        const listener = (_event, state) => {if(state.event==='link.audio.changed')callback(state.payload);};
        ipcRenderer.on('api:event', listener);
        return () => ipcRenderer.removeListener('api:event', listener);
    },
    getLink: () => ipcRenderer.invoke('link:get'),
    setLink: value => ipcRenderer.invoke('link:set', value),
    getMidi: () => ipcRenderer.invoke('midi:get-state'),
    clockTrace: (cursor, input1) => ipcRenderer.invoke('midi:clock-trace', cursor, input1),
    observeMidi: (ports, after) => ipcRenderer.invoke('midi:observe', ports, after),
    replaceMidiConfiguration: configuration => ipcRenderer.invoke('midi:replace-configuration', configuration),
    setMidiClock: settings => ipcRenderer.invoke('midi:set-clock', settings),
    learnMidiClock: request => ipcRenderer.invoke('midi:learn-clock', request),
    getConnectionRecovery: () => ipcRenderer.invoke('api:get-connection-recovery'),
    updateConnectionRecovery: update => ipcRenderer.invoke('api:update-connection-recovery', update),
    getDrivers: () => ipcRenderer.invoke('api:get-drivers'),
    getWasapiDevices: () => ipcRenderer.invoke('api:get-wasapi-devices'),
    getWindowsAudioApplications: () => ipcRenderer.invoke('api:get-windows-audio-applications'),
    getRemoteAccess: () => ipcRenderer.invoke('remote:get-state'),
    setRemoteAccess: enabled => ipcRenderer.invoke('remote:set-enabled', enabled),
    renewRemoteCode: () => ipcRenderer.invoke('remote:new-code'),
    grantRemoteEdit: id => ipcRenderer.invoke('remote:grant', id),
    refuseRemoteEdit: id => ipcRenderer.invoke('remote:refuse', id),
    takeRemoteEditBack: () => ipcRenderer.invoke('remote:take-back'),
    disconnectRemote: id => ipcRenderer.invoke('remote:disconnect', id),
    getNetworkAddresses: () => ipcRenderer.invoke('system:get-network-addresses'),
    listProfiles: query => ipcRenderer.invoke('api:list-profiles', query),
    saveProfile: profile => ipcRenderer.invoke('api:save-profile', profile),
    deleteProfile: id => ipcRenderer.invoke('api:delete-profile', id),
    applyProfile: (id, request) => ipcRenderer.invoke('api:apply-profile', id, request),
    getDiagnostics: limit => ipcRenderer.invoke('api:get-diagnostics', limit),
    setDiagnosticLevel: level => ipcRenderer.invoke('api:set-diagnostic-level', level),
    console: { httpRequest, executeCommand },
    getVirtualSoundCard: () => httpRequest('GET', '/api/v1/virtual-sound-card'),
    setVirtualSoundCard: settings => httpRequest('PUT', '/api/v1/virtual-sound-card', settings),
    getPwarSettings: () => httpRequest('GET', '/api/v1/pwar'),
    setPwarSettings: settings => httpRequest('PUT', '/api/v1/pwar', settings),
    getPwarClient: () => httpRequest('GET', '/api/v1/pwar/client'),
    startPwarClient: settings => command('pwar.client.start', settings),
    stopPwarClient: () => command('pwar.client.stop'),
    resetAudio: () => command('engine.reset'),
    testWasapiOutput: driverId => command('wasapi.output.test', { driverId }),
    diagnoseDriver: driverId => command('driver.diagnose', driverId ? { driverId } : undefined),
    restartEngine: () => ipcRenderer.invoke('engine:restart'),
    setAsioSync: enabled => command('asio.sync.set', { enabled }),
    setPerformanceMeasurements: enabled => command('performance.measurements.set', { enabled }),
    signalQuality: payload => command('audio.quality', payload),
    startTestSignal: () => command('audio.testSignal.start'),
    stopTestSignal: () => command('audio.testSignal.stop'),
    startRecording: selection => command('audio.recording.start', selection),
    stopRecording: () => command('audio.recording.stop'),
    chooseRecordingPath: () => ipcRenderer.invoke('audio:recording-choose-path'),
    startCorrelation: stereoPairId => ipcRenderer.invoke('api:execute-command', {
        id: `correlation-start-${Date.now()}`, command: 'audio.correlation.start', payload: { stereoPairId }
    }),
    stopCorrelation: () => ipcRenderer.invoke('api:execute-command', {
        id: `correlation-stop-${Date.now()}`, command: 'audio.correlation.stop'
    }),
    startAudio: () => ipcRenderer.invoke('api:execute-command', {
        id: `engine-start-${Date.now()}`, command: 'engine.start'
    }),
    stopAudio: () => ipcRenderer.invoke('api:execute-command', {
        id: `engine-stop-${Date.now()}`, command: 'engine.stop'
    }),
    applyConfiguration: configuration => ipcRenderer.invoke('api:configuration-apply', configuration),
    saveDriverBackup: plan => ipcRenderer.invoke('api:driver-backup', plan),
    subscribeEvents: callback => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('api:event', listener);
        return () => ipcRenderer.removeListener('api:event', listener);
    },
    startEngine: () => ipcRenderer.invoke('engine:start'),
    stopEngine: () => ipcRenderer.invoke('engine:stop'),
    onDisconnect: callback => {
        const listener = () => callback();
        ipcRenderer.on('api:disconnect', listener);
        return () => ipcRenderer.removeListener('api:disconnect', listener);
    }
});
