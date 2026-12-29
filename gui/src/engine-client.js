// Profile routes answer { status, body } through IPC so that engine errors keep their code and per-node details.
const profileAnswer = async request => {
    const { status, body } = await request;
    if (status >= 200 && status < 300) return body;
    throw Object.assign(new Error(body?.message || `Profile request failed: HTTP ${status}`), body, { status });
};

export const engineClient = {
    get remote() { return window.timoxRemote === true; },
    supports: method => typeof window.vasio?.[method] === 'function',
    get ssl12ModuleInstalled() { return window.vasio?.ssl12ModuleInstalled; },
    get pwarModuleInstalled() { return window.vasio?.pwarModuleInstalled; },
    diagnoseMidi: () => window.vasio.diagnoseMidi(),
    exportLogs: () => window.vasio.exportLogs(),
    diagnosticShow: topic => window.vasio.diagnosticShow(topic),
    linkAudio: command => window.vasio.linkAudio(command),
    openLinkPlayer: () => window.vasio.openLinkPlayer(),
    onLinkAudio: listener => window.vasio.onLinkAudio(listener),
    getLink: () => window.vasio.getLink(),
    setLink: value => window.vasio.setLink(value),
    getState: () => window.vasio.getState(),
    getConnectionRecovery: () => window.vasio.getConnectionRecovery(),
    updateConnectionRecovery: update => window.vasio.updateConnectionRecovery(update),
    subscribeEvents: listener => window.vasio.subscribeEvents(listener),
    onDisconnect: listener => window.vasio.onDisconnect(listener),
    onEngineConnection: listener => window.electronAPI.onEngineConnection(listener),
    onEngineDiagnostic: listener => window.electronAPI.onEngineDiagnostic(listener),
    listProfiles: query => profileAnswer(window.vasio.listProfiles(query)),
    saveProfile: profile => profileAnswer(window.vasio.saveProfile(profile)),
    deleteProfile: id => profileAnswer(window.vasio.deleteProfile(id)),
    applyProfile: (id, request) => profileAnswer(window.vasio.applyProfile(id, request)),
    applyConfiguration: configuration => window.vasio.applyConfiguration(configuration),
    saveDriverBackup: plan => window.vasio.saveDriverBackup(plan),
    getDiagnostics: limit => window.vasio.getDiagnostics(limit),
    setDiagnosticLevel: level => window.vasio.setDiagnosticLevel(level),
    getWasapiDevices: () => window.vasio.getWasapiDevices(),
    getWindowsAudioApplications: () => window.vasio.getWindowsAudioApplications(),
    getRemoteAccess: () => window.vasio.getRemoteAccess(),
    setRemoteAccess: enabled => window.vasio.setRemoteAccess(enabled),
    renewRemoteCode: () => window.vasio.renewRemoteCode(),
    grantRemoteEdit: id => window.vasio.grantRemoteEdit(id),
    refuseRemoteEdit: id => window.vasio.refuseRemoteEdit(id),
    takeRemoteEditBack: () => window.vasio.takeRemoteEditBack(),
    disconnectRemote: id => window.vasio.disconnectRemote(id),
    getNetworkAddresses: () => window.vasio.getNetworkAddresses?.(),
    startAudio: () => window.vasio.startAudio(),
    stopAudio: () => window.vasio.stopAudio(),
    resetAudio: () => window.vasio.resetAudio(),
    testWasapiOutput: driverId => window.vasio.testWasapiOutput(driverId),
    diagnoseDriver: driverId => window.vasio.diagnoseDriver(driverId),
    restartEngine: () => window.vasio.restartEngine(),
    setAsioSync: enabled => window.vasio.setAsioSync(enabled),
    setPerformanceMeasurements: enabled => window.vasio.setPerformanceMeasurements(enabled),
    startTestSignal: () => window.vasio.startTestSignal(),
    stopTestSignal: () => window.vasio.stopTestSignal(),
    startCorrelation: id => window.vasio.startCorrelation(id),
    stopCorrelation: () => window.vasio.stopCorrelation(),
    chooseRecordingPath: () => window.vasio.chooseRecordingPath(),
    signalQuality: payload => window.vasio.signalQuality(payload),
    startRecording: selection => window.vasio.startRecording(selection),
    stopRecording: () => window.vasio.stopRecording(),
    // 409: the setting is saved but Windows did not attach the card; the body is the card state with its error.
    getVirtualSoundCard: async () => {
        const { status, body } = await window.vasio.getVirtualSoundCard();
        if (status !== 200) throw new Error(body?.message || `Virtual sound card request failed: HTTP ${status}`);
        return body;
    },
    setVirtualSoundCardEnabled: async enabled => {
        const { status, body } = await window.vasio.setVirtualSoundCard({ enabled });
        if (status !== 200 && status !== 409) throw new Error(body?.message || `Virtual sound card request failed: HTTP ${status}`);
        return body;
    },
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
    updateSsl12Controls: changes => window.vasio.updateSsl12Controls(changes),
    getMidi: () => window.vasio.getMidi(),
    replaceMidiConfiguration: configuration => window.vasio.replaceMidiConfiguration(configuration),
    setMidiClock: settings => window.vasio.setMidiClock(settings)
};

export const apiConsoleClient = {
    httpRequest: (...args) => window.vasio.console.httpRequest(...args),
    executeCommand: request => window.vasio.console.executeCommand(request)
};

const midiStreams = new Set();
function updateMidiStreams() {
    const streams = [...midiStreams];
    return window.vasio.setMidiStream({
        map: streams.some(stream => stream.kind === 'map'),
        trace: streams.some(stream => stream.kind !== 'map'),
        tempo: streams.some(stream => stream.kind === 'tempo'),
        input1: streams.some(stream => stream.input1)
    });
}

const midiClient = {
    watchMidi: (kind, input1, receive, onError) => {
        if (!window.vasio.setMidiStream) return () => {};
        const stream = { kind, input1 };
        const event = kind !== 'map' ? 'midi.trace' : 'midi.snapshot';
        const off = engineClient.subscribeEvents(message => {
            if (message.event !== event) return;
            if (!message.payload?.ports) onError(new Error(message.payload?.error || 'Invalid MIDI event'));
            else receive(message.payload);
        });
        midiStreams.add(stream);
        updateMidiStreams().catch(error => { if (midiStreams.has(stream)) onError(error); });
        return () => {
            off();
            midiStreams.delete(stream);
            updateMidiStreams().catch(error => console.warn('Closing MIDI stream', error));
        };
    },
    midiVirtualEnabled: () => window.vasio.midiVirtualEnabled(),
    enableMidiVirtual: enabled => window.vasio.enableMidiVirtual(enabled),
    recordMidi: (action, id, rows) => window.vasio.recordMidi(action, id, rows),
    stopMidiModule: () => window.vasio.stopMidiModule(),
    restartMidiModule: () => window.vasio.restartMidiModule(),
    restartMidiService: () => window.vasio.restartMidiService(),
    getMidiGroups: () => window.vasio.getMidiGroups(),
    saveMidiGroups: names => window.vasio.saveMidiGroups(names),
    getMidi: () => window.vasio.getMidi(),
    clockTrace: (cursor, input1) => window.vasio.clockTrace(cursor, input1),
    observeMidi: (ports, after) => window.vasio.observeMidi(ports, after),
    replaceMidiConfiguration: configuration => window.vasio.replaceMidiConfiguration(configuration),
    setMidiClock: settings => window.vasio.setMidiClock(settings),
    learnMidiClock: request => window.vasio.learnMidiClock(request),
    subscribeEvents: engineClient.subscribeEvents
};

// A browser receives fewer methods: the workspace hides what is missing.
let remoteMidi;
function remoteMidiClient() {
    remoteMidi ||= Object.fromEntries(Object.entries(midiClient).filter(([name]) =>
        ['watchMidi', 'subscribeEvents'].includes(name) || engineClient.supports(name)));
    return remoteMidi;
}

export const getMidiClient = () => typeof window !== 'undefined' && engineClient.supports('getMidi') ? (engineClient.remote ? remoteMidiClient() : midiClient) : undefined;
