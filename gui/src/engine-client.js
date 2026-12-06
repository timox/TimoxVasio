export const engineClient = {
    supports: method => typeof window.vasio?.[method] === 'function',
    get ssl12ModuleInstalled() { return window.vasio?.ssl12ModuleInstalled; },
    get pwarModuleInstalled() { return window.vasio?.pwarModuleInstalled; },
    getState: () => window.vasio.getState(),
    getConnectionRecovery: () => window.vasio.getConnectionRecovery(),
    updateConnectionRecovery: update => window.vasio.updateConnectionRecovery(update),
    subscribeEvents: listener => window.vasio.subscribeEvents(listener),
    onDisconnect: listener => window.vasio.onDisconnect(listener),
    onEngineConnection: listener => window.electronAPI.onEngineConnection(listener),
    onEngineDiagnostic: listener => window.electronAPI.onEngineDiagnostic(listener),
    getApplicationProfiles: () => window.vasio.getApplicationProfiles(),
    replaceApplicationProfiles: profiles => window.vasio.replaceApplicationProfiles(profiles),
    applyConfiguration: configuration => window.vasio.applyConfiguration(configuration),
    saveDriverBackup: plan => window.vasio.saveDriverBackup(plan),
    getDiagnostics: limit => window.vasio.getDiagnostics(limit),
    setDiagnosticLevel: level => window.vasio.setDiagnosticLevel(level),
    getWasapiDevices: () => window.vasio.getWasapiDevices(),
    getWindowsAudioApplications: () => window.vasio.getWindowsAudioApplications(),
    getNetworkAddresses: () => window.vasio.getNetworkAddresses?.(),
    startAudio: () => window.vasio.startAudio(),
    stopAudio: () => window.vasio.stopAudio(),
    resetAudio: () => window.vasio.resetAudio(),
    setPerformanceMeasurements: enabled => window.vasio.setPerformanceMeasurements(enabled),
    startTestSignal: () => window.vasio.startTestSignal(),
    stopTestSignal: () => window.vasio.stopTestSignal(),
    startCorrelation: id => window.vasio.startCorrelation(id),
    stopCorrelation: () => window.vasio.stopCorrelation(),
    chooseRecordingPath: () => window.vasio.chooseRecordingPath(),
    startRecording: selection => window.vasio.startRecording(selection),
    stopRecording: () => window.vasio.stopRecording(),
    getPwarSettings: () => window.vasio.getPwarSettings(),
    setPwarSettings: settings => window.vasio.setPwarSettings(settings),
    getPwarClient: () => window.vasio.getPwarClient(),
    startPwarClient: settings => window.vasio.startPwarClient(settings),
    stopPwarClient: () => window.vasio.stopPwarClient(),
    getSsl360Processes: () => window.vasio.getSsl360Processes(),
    startSsl360Processes: () => window.vasio.startSsl360Processes(),
    stopSsl360Processes: () => window.vasio.stopSsl360Processes(),
    getSsl12State: () => window.vasio.getSsl12State(),
    setSsl12Enabled: enabled => window.vasio.setSsl12Enabled(enabled),
    updateSsl12Controls: changes => window.vasio.updateSsl12Controls(changes)
};

export const apiConsoleClient = {
    httpRequest: (...args) => window.vasio.console.httpRequest(...args),
    executeCommand: request => window.vasio.console.executeCommand(request)
};

const midiClient = {
    getMidi: () => window.vasio.getMidi(),
    observeMidi: ports => window.vasio.observeMidi(ports),
    replaceMidiConfiguration: configuration => window.vasio.replaceMidiConfiguration(configuration),
    setMidiClock: settings => window.vasio.setMidiClock(settings),
    learnMidiClock: request => window.vasio.learnMidiClock(request),
    subscribeEvents: engineClient.subscribeEvents
};

export const getMidiClient = () => typeof window !== 'undefined' && engineClient.supports('getMidi') ? midiClient : undefined;
