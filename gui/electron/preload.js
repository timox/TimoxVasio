const { contextBridge, ipcRenderer } = require('electron');
const ssl12ModuleInstalled = process.argv.includes('--ssl12-module-installed');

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
    ssl12Request: (method, body) => ipcRenderer.invoke('ssl12:http-request', method, body),
    getSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-processes'),
    stopSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-action', 'stop'),
    startSsl360Processes: () => ipcRenderer.invoke('ssl12:ssl360-action', 'start'),
    getState: () => ipcRenderer.invoke('api:get-state'),
    getConnectionRecovery: () => ipcRenderer.invoke('api:get-connection-recovery'),
    updateConnectionRecovery: update => ipcRenderer.invoke('api:update-connection-recovery', update),
    getDrivers: () => ipcRenderer.invoke('api:get-drivers'),
    getWasapiDevices: () => ipcRenderer.invoke('api:get-wasapi-devices'),
    getWindowsAudioApplications: () => ipcRenderer.invoke('api:get-windows-audio-applications'),
    getNetworkAddresses: () => ipcRenderer.invoke('system:get-network-addresses'),
    getApplicationProfiles: () => ipcRenderer.invoke('api:get-application-profiles'),
    replaceApplicationProfiles: profiles => ipcRenderer.invoke('api:replace-application-profiles', profiles),
    getDiagnostics: limit => ipcRenderer.invoke('api:get-diagnostics', limit),
    setDiagnosticLevel: level => ipcRenderer.invoke('api:set-diagnostic-level', level),
    httpRequest: (method, path, body) => ipcRenderer.invoke('api:http-request', method, path, body),
    executeCommand: command => ipcRenderer.invoke('api:execute-command', command),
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
