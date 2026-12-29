import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './App.css';
import './ProfessionalTheme.css';
import './Workspace.css';
import './RoutingPalette.css';
import './AppSurfaces.css';
import './AtelierLayout.css';
import AppThemeToggle, { useAppTheme } from './AppThemeToggle';
import AudioHelpDialog, { AudioHelpContent } from './AudioHelpDialog';
import ContextHelp from './ContextHelp';
import SectionTabs from './SectionTabs';
import Ssl12Workspace from './Ssl12Workspace';
import ClockDiagnostics from './ClockDiagnostics';
import LinkWorkspace from './LinkWorkspace';
import ChannelMeter from './ChannelMeter';
import LinkAudioWorkspace from './LinkAudioWorkspace';
import MidiWorkspace, { MidiRestart, MidiGroupsDialog, Modal } from './MidiWorkspace';
import RoutingPatchbay, { TEST_SIGNAL_SOURCE_ID } from './RoutingPatchbay';
import NativeAudioDialog from './NativeAudioDialog';
import PwarDialog from './PwarDialog';
import { SetupAssistant, useSetupAssistant, OutputTest, useOutputTest, UnavailableOutputs } from './AudioSetupAssistant';
import WasapiDeviceTree from './WasapiDeviceTree';
import WasapiProcessList, { processGroups, sessionLabel } from './WasapiProcessList';
import WasapiEndpointPicker from './WasapiEndpointPicker';
import AudioFlowIcon from './AudioFlowIcon';
import QuickRouting, { missingRoutes } from './QuickRouting';
import ProfileCatalogDialog from './ProfileCatalogDialog';
import ProfileSaveDialog, { graphProfileCandidates } from './ProfileSaveDialog';
import ProfileApplyDialog from './ProfileApplyDialog';
import ClientChannelsDialog from './ClientChannelsDialog';
import DiagnosticTerminal from './DiagnosticTerminal';
import LogTail from './LogTail';
import { useEditAccess } from './edit-access';
import RemoteAccessPanel, { RemoteBanner, useRemoteAccess } from './RemoteAccess';
import SignalQuality from './SignalQuality';
import AsioMode from './AsioMode';
import BufferTimingDiagram from './BufferTimingDiagram';
import GraphProfiler from './GraphProfiler';
import { PerformanceSessions, usePerformanceSessions, CallbackCharts } from './PerformanceSessions';
import AnalysisTimeline, { LineChart } from './AnalysisTimeline';
import { clientCounterRates } from './client-counter-rates';
import AudioRecordingPanel from './AudioRecordingPanel';
import { routesForOtherDrivers, transferRoutesToDriver } from './hardware-transfer';
import { connectionPointAvailability } from './patchbay-rules';
import { useConnectionRecovery } from './connection-recovery';
import { readRouteVisuals, routeVisualKey, saveRouteVisuals } from './route-visuals';
import releaseInfo from './release-info';
import { apiConsoleClient, engineClient, getMidiClient } from './engine-client';
import { EngineClientProvider, useEngineSession } from './EngineClientProvider';
import { navigation } from './navigation';
import { blockPeriod, callbackBlockPercent, publishedPorts, portWarning, describeEndpoint, indexAudioEndpoints,
    isPhysicalEndpoint, physicalBlockPercent, softwareClockLimits, suggestedBufferSizes } from './audio-capabilities';
const { configurationFromState } = require('./api-contract');
const openApiDocument = require('./openapi-spec.generated');
const midiModuleLabels = {
    absent: 'Non installé', starting: 'Démarrage…', running: 'Actif', stopped: 'Arrêté',
    invalid: 'Fichiers incompatibles ou incomplets', unavailable: 'Indisponible'
};
function MidiStartup({ capabilities = {}, about = false, onDiagnostic }) {
    const [ports, setPorts] = useState(false);
    const { midiModule: state, midiDetail, midiStartedAt } = capabilities;
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (state !== 'starting' || !midiStartedAt) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [state, midiStartedAt]);
    const seconds = state === 'starting' && midiStartedAt ? Math.max(0, Math.floor((now - midiStartedAt) / 1000)) : null;
    const label = about ? midiModuleLabels[state] : ({
        starting: 'Starting', absent: 'Not installed', invalid: 'Invalid files', unavailable: 'Unavailable', stopped: 'Stopped'
    })[state];
    const shuttingDown = midiDetail?.startsWith('MIDI shutdown pending');
    const status = <p role="status">{about ? 'Module MIDI' : 'MIDI'} · {shuttingDown ? (about ? 'Arrêt en attente' : 'Shutdown pending') : label || 'Unavailable'}
        {seconds !== null && <> · {seconds} s</>}
        {shuttingDown ? midiDetail.slice('MIDI shutdown pending'.length) : midiDetail && <> · {state === 'running' && 'Au démarrage · '}{midiDetail}</>}</p>;
    if (about) return status;
    return <section className="section">
        <h2>MIDI patchbay</h2>
        {status}
        {state === 'absent' || state === 'invalid'
            ? <p>Run TimoxVasio Setup with the MIDI module selected.</p>
            : state === 'starting'
                ? seconds >= 15 && <p>Still waiting for the module. Export the logs in Diagnostic before restarting the module.</p>
                : state === 'stopped' ? <p>Use Restart MIDI module to resume MIDI.</p>
                : <p>Open Diagnostic to check the module and export the logs.</p>}
        {state !== 'absent' && state !== 'invalid' && <>
            <MidiRestart />
            {engineClient.supports('midiVirtualEnabled') && <button type="button" onClick={() => setPorts(true)}>MIDI ports and groups…</button>}
            {ports && <MidiGroupsDialog api={getMidiClient()} midi={{ supportsMidiGroups: true }} onClose={() => setPorts(false)} />}
        </>}
        <button type="button" onClick={onDiagnostic}>Open Diagnostic</button>
    </section>;
}

// The help button of a view: same place, same look everywhere. ContextHelp stays next to a field.
function ViewHelp({ label, onOpen }) {
    return <button className="workspace-help" type="button" aria-label={label} title={label} aria-haspopup="dialog" onClick={onOpen}>? <span>Help</span></button>;
}

const setupTabs = { asio: 'ASIO', clock: 'Clock', wasapi: 'WASAPI', diagnostic: 'Diagnostic',
    ...(engineClient.supports('getRemoteAccess') ? { remote: 'Remote access' } : {}) };
// A browser shows what musicians share: connections, MIDI and the SSL 12.
const remoteViews = ['channels', 'midi', 'ssl12'];
const applicationProductName = process.env.REACT_APP_PRODUCT_NAME || 'TimoxVasio';
function App() {
    const {
        connectionError, reconnect, apiState, setApiState, engine, pwarClient, configuration, setConfiguration, resetDraft, mergeDraftWith,
        configurationDirty, configurationLocked, applyConfiguration, applyRouting, applying, setApplying, notice, setNotice,
        refreshState,
        meters, transportHistory, setTransportHistory, performanceHistory, setPerformanceHistory,
        selectedStereoPairId, setSelectedStereoPairId, correlation, correlationHistory, setCorrelationHistory, apiEvents
    } = useEngineSession();
    const standaloneLink = apiState?.capabilities?.standaloneLink && engineClient.supports('getLink');
    const midiPatchbayAvailable = apiState?.capabilities?.midiPatchbay === true && engineClient.supports('getMidi');
    const { darkMode, toggleTheme } = useAppTheme();
    useEffect(() => { document.title = applicationProductName; }, []);
    const clockKind = configuration?.clockSource?.kind || 'asio';
    const softwareClock = clockKind === 'software';
    const wasapiClock = clockKind === 'wasapiShared' || clockKind === 'wasapiExclusive';
    const physicalDrivers = apiState?.physicalDrivers || [];
    const windowsOutputs = physicalDrivers.filter(driver => driver.id.startsWith('wasapi-'));
    const asioDrivers = physicalDrivers.filter(driver => !driver.id.startsWith('wasapi-'));
    const invalidWasapiOutput = wasapiClock && !windowsOutputs.some(driver => driver.id === configuration.physicalDriverId);
    const assistant = useSetupAssistant({ apiState, engine, configurationDirty });
    const outputTest = useOutputTest(wasapiClock && !invalidWasapiOutput ? configuration.physicalDriverId : null);
    const needsOutputTest = wasapiClock && configuration.physicalDriverId !== engine?.physicalDriverId &&
        outputTest.phase !== 'confirmed';
    const blockOutputApply = invalidWasapiOutput || needsOutputTest || outputTest.phase === 'playing';
    const runningSoftwareClock = engine?.clockSource?.kind === 'software';
    const runningWasapiClock = engine?.clockSource?.kind?.startsWith('wasapi');
    const routingCapabilities = apiState?.capabilities?.routing;
    const endpointIndex = useMemo(() => indexAudioEndpoints(apiState), [apiState]);
    const { sampleRate: rateLimits, bufferFrames: quantumLimits } = softwareClockLimits(routingCapabilities);
    const outsideRange = (value, range) => !Number.isInteger(value) || value < range.minimum || value > range.maximum;
    const invalidSoftwareFormat = softwareClock && (outsideRange(configuration.sampleRate, rateLimits) ||
        outsideRange(configuration.bufferFrames, quantumLimits));
    const clientChannels = configuration?.defaultClientChannels;
    const invalidClientChannels = !!clientChannels && [clientChannels.inputs, clientChannels.outputs]
        .some(value => outsideRange(value, { minimum: 1, maximum: 256 }));

    const [selectedRouteId, setSelectedRouteId] = useState(null);
    const [routingDialog, setRoutingDialog] = useState(null);
    const [signalGeneratorAdded, setSignalGeneratorAdded] = useState(false);
    const [profileDialog, setProfileDialog] = useState(null);
    const [bridgeDialog, setBridgeDialog] = useState(null);
    const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
    const [pwarDialogOpen, setPwarDialogOpen] = useState(false);
    const [bridgeInventoryBusy, setBridgeInventoryBusy] = useState(false);
    const [processInventoryBusy, setProcessInventoryBusy] = useState(false);
    const [processInventoryError, setProcessInventoryError] = useState('');
    const remoteAccess = useRemoteAccess();
    const { canEdit } = useEditAccess();
    const { hardwareTransfer, saveTransfer, recoveryError } =
        useConnectionRecovery(!!apiState && !connectionError);
    const [routeVisuals, setRouteVisuals] = useState(readRouteVisuals);
    const [linkPair, setLinkPair] = useState('');
    const [activeView, setActiveView] = useState(engineClient.remote ? 'channels' : 'configuration');
    useEffect(() => { if (activeView !== 'channels') setLinkPair(''); }, [activeView]);
    const [setupTab, setSetupTab] = useState('asio');
    const [helpTopic, setHelpTopic] = useState(null);
    const [analysisTab, setAnalysisTab] = useState('timeline');
    const [performanceTab, setPerformanceTab] = useState('callback');
    const [performanceClient, setPerformanceClient] = useState(null);
    const performanceClientPid = performanceClient?.pid ?? null;
    const applicationPerformanceHeading = useRef(null);
    useEffect(() => {
        if (activeView === 'performance' && performanceTab === 'applications' && performanceClientPid !== null) {
            applicationPerformanceHeading.current?.focus();
        }
    }, [activeView, performanceTab, performanceClientPid]);
    const [apiTab, setApiTab] = useState('swagger');
    const [wasapiTab, setWasapiTab] = useState('devices');
    const [diagnosticsError, setDiagnosticsError] = useState('');
    const [engineAction, setEngineAction] = useState('');
    const [consoleMode, setConsoleMode] = useState('websocket');
    const [consoleCommand, setConsoleCommand] = useState('engine.start');
    const [consoleRequest, setConsoleRequest] = useState(() => JSON.stringify({
        id: `engine-start-${Date.now()}`, command: 'engine.start'
    }, null, 2));
    const [consoleResult, setConsoleResult] = useState('');
    const [consoleBusy, setConsoleBusy] = useState(false);
    const [measurementsBusy, setMeasurementsBusy] = useState(false);
    const [measurementsError, setMeasurementsError] = useState('');
    const [consoleConfirmation, setConsoleConfirmation] = useState('');
    const confirmationDialog = useRef(null);

    useEffect(() => { saveRouteVisuals(routeVisuals); }, [routeVisuals]);
    useEffect(() => {
        if (!routingDialog) return undefined;
        const closeOnEscape = event => { if (event.key === 'Escape') setRoutingDialog(null); };
        document.addEventListener('keydown', closeOnEscape);
        return () => document.removeEventListener('keydown', closeOnEscape);
    }, [routingDialog]);

    const updateManyRouteVisuals = (routes, changes) => setRouteVisuals(current => {
        const next = { ...current };
        for (const route of routes) {
            const key = routeVisualKey(route);
            next[key] = { ...current[key], ...changes };
        }
        return next;
    });
    const updateRouteVisual = (route, field, value) => updateManyRouteVisuals([route], {
        [field]: field === 'label' ? value.slice(0, 60) : value
    });

    useEffect(() => {
        const dialog = confirmationDialog.current;
        if (!dialog) return;
        if (consoleConfirmation && !dialog.open) {
            dialog.showModal();
            dialog.querySelector('button')?.focus();
        } else if (!consoleConfirmation && dialog.open) dialog.close();
    }, [consoleConfirmation]);

    const manageEngine = async action => {
        setEngineAction(action);
        setDiagnosticsError('');
        try {
            if (action === 'start') await engineClient.startAudio();
            else if (action === 'reset') await engineClient.resetAudio();
            else if (action === 'restart') await engineClient.restartEngine();
            else await engineClient.stopAudio();
            // The reply comes after the engine has applied the command: the state is current.
            await refreshState();
            if (action === 'reset') setNotice(`${runningSoftwareClock ? 'Software clock restarted' : 'Physical driver reopened'} with the last saved connections. Pending edits were not applied.`);
        } catch (error) { setDiagnosticsError(error.message); setNotice(error.message); return error; }
        finally { setEngineAction(''); }
    };

    const bridgeGroups = useMemo(() => (configuration?.wasapiBridges || []).map(bridge => {
        const runtime = apiState?.wasapiBridges?.find(item => item.id === bridge.id);
        const capture = bridge.kind !== 'render';
        const direction = capture ? 'input' : 'output';
        const ports = new Map((runtime?.[capture ? 'inputEndpoints' : 'outputEndpoints'] || []).map(port => [port.id, port]));
        for (const route of configuration.routes) {
            const id = capture ? route.sourceEndpointId : route.destinationEndpointId;
            const port = describeEndpoint(id, endpointIndex);
            if (port.bridgeId === bridge.id && port.direction === direction && !ports.has(id))
                ports.set(id, { ...port, name: `${bridge.id} ${direction} ${port.channel} (saved)` });
        }
        // Process loopback is deliberately exposed as a stereo draft source so
        // it can be routed before Apply opens the Windows capture stream.
        if (bridge.kind === 'processLoopback' && ports.size === 0) {
            for (const channel of [1, 2]) {
                const id = `wasapi:${bridge.id}:input:${channel}`;
                ports.set(id, { id, name: `${bridge.id} input ${channel} (draft)`, direction: 'input', channel });
            }
        }
        const appName = bridge.kind === 'processLoopback'
            ? bridge.processName || (bridge.processImagePath || '').split(/[\\/]/).pop() : '';
        const endpointId = runtime?.effectiveInfo?.endpointId || bridge.endpointId;
        const device = (apiState?.wasapiDevices || []).find(item => item.id === endpointId);
        const deviceName = device?.name;
        // Input and output bridges of one Windows device share a block, like an ASIO interface. Copies
        // (loopback) stay apart: they read what Windows plays, they are not the device's own I/O.
        const sharedDevice = ['capture', 'render'].includes(bridge.kind) && device?.containerId;
        return { id: `wasapi:${bridge.id}`, bridgeId: bridge.id,
            badgeType: bridge.kind === 'processLoopback' ? 'wasapiApp' : 'wasapi', kind: capture ? 'wasapi-capture' : 'wasapi-render',
            label: `${appName || deviceName || bridge.id} · ${bridge.enabled === false ? 'disabled' : runtime?.state || 'pending'}`,
            bridgeKind: bridge.kind, enabled: bridge.enabled !== false,
            ...(sharedDevice ? { wasapiDeviceKey: `wasapi-device:${device.containerId}`,
                wasapiDeviceName: /\(([^()]*)\)$/.exec(deviceName || '')?.[1] || deviceName } : {}),
            // Processes this copy captures: a plug-in host's zone may sit under this block.
            processIds: runtime?.matchedProcessIds || (bridge.processId ? [bridge.processId] : []),
            resolvedEndpointId: endpointId || null,
            endpoints: [...ports.values()].map(port => appName
                ? { ...port, name: `${appName} · ${({ 1: 'L', 2: 'R' })[port.channel] || port.channel}` } : port) };
    }), [configuration, apiState, endpointIndex]);
    const bridgeConnectionAllowed = (sourceId, destinationId) => {
        const source = bridgeGroups.find(group => group.endpoints.some(port => port.id === sourceId));
        const destination = bridgeGroups.find(group => group.endpoints.some(port => port.id === destinationId));
        return source?.enabled !== false && destination?.enabled !== false &&
            !(source?.bridgeKind === 'endpointLoopback' && destination?.bridgeKind === 'render' &&
                source.resolvedEndpointId && source.resolvedEndpointId === destination.resolvedEndpointId);
    };
    const refreshBridgeInventory = async () => {
        if (!engineClient.supports('getWasapiDevices')) return;
        setBridgeInventoryBusy(true);
        try { const inventory = await engineClient.getWasapiDevices();
            setApiState(current => ({ ...current, ...inventory }));
            await refreshState();
        } catch (error) { setNotice(error.message); }
        finally { setBridgeInventoryBusy(false); }
    };
    const refreshWasapiProcesses = async () => {
        if (processInventoryBusy) return;
        if (!engineClient.supports('getWindowsAudioApplications')) {
            setProcessInventoryError('Windows application discovery is unavailable in this client.');
            return;
        }
        setProcessInventoryError('');
        setProcessInventoryBusy(true);
        try {
            const inventory = await engineClient.getWindowsAudioApplications();
            setApiState(current => ({ ...current, ...inventory }));
            setProcessInventoryError(inventory.windowsAudioApplicationInventoryError || '');
        } catch (error) {
            const unsupported = error.status === 404 || /HTTP 404\b/.test(error.message || '');
            setApiState(current => current && ({ ...current, windowsAudioApplications: [], runningExecutableNames: [] }));
            setProcessInventoryError(unsupported
                ? 'The connected engine does not support Windows application discovery. Save your audio work, stop the old engine, then reopen this application to start its bundled engine.'
                : error.message);
        }
        finally { setProcessInventoryBusy(false); }
    };
    const editBridge = bridge => {
        setBridgeDialog({ kind: 'edit', bridge });
        if (bridge?.kind === 'processLoopback') refreshWasapiProcesses();
    };
    const selectSetupTab = id => {
        setSetupTab(id);
        if (id === 'wasapi' && wasapiTab === 'devices' && apiState?.capabilities?.wasapiProcessLoopback)
            refreshWasapiProcesses();
    };
    const patchbayGroups = useMemo(() => {
        if (!apiState) return { sources: [], destinations: [] };
        const physical = softwareClock ? [] : apiState.physicalDrivers || [];
        const virtual = apiState.virtualDrivers || [];
        // One block per live process: pid and process start, never the executable name.
        const virtualGroups = direction => {
            const groups = virtual.flatMap(driver => (driver.clients || []).map(client => {
            return {
                id: `${driver.id}:${client.pid}${client.processStart ? `@${client.processStart}` : ''}:${direction}`,
                label: `${client.processName} · PID ${client.pid}`,
                clientPid: client.pid,
                clientProcessStart: client.processStart,
                canConfigureClientChannels: !!client.processStart,
                showDefinedPorts: Number.isInteger(client.announcedInputChannels) && Number.isInteger(client.announcedOutputChannels),
                clientDriverId: driver.id,
                routingInstance: client.routingInstance,
                activity: client.activity,
                kind: direction === 'output' ? 'virtual-output' : 'virtual-input',
                routingConfiguration: client.routingConfiguration,
                buffersReady: client.buffersReady,
                allocationWarning: portWarning(client),
                endpoints: publishedPorts(driver, client, direction, configuration?.routes)
            };
        }));
            for (const route of configuration?.routes || []) {
                for (const id of [route.sourceEndpointId, route.destinationEndpointId]) {
                    const port = /^virtual:([^:]+):(\d+)@(\d+):(input|output):(\d+)$/.exec(id);
                    if (!port || port[4] !== direction) continue;
                    const groupId = `${port[1]}:${port[2]}@${port[3]}:${direction}`;
                    let group = groups.find(item => item.id === groupId);
                    if (!group) {
                        group = { id: groupId, label: `PID ${port[2]} · unavailable`, clientPid: Number(port[2]),
                            clientProcessStart: port[3], clientDriverId: port[1],
                            kind: `virtual-${direction}`, endpoints: [] };
                        groups.push(group);
                    }
                    if (!group.endpoints.some(endpoint => endpoint.id === id || endpoint.channel === Number(port[5])))
                        group.endpoints.push({ id, name: `${direction} ${port[5]} · unavailable`, direction,
                            channel: Number(port[5]), kind: `virtual-${direction}`, driverId: port[1], processId: Number(port[2]) });
                }
            }
            return groups;
        };
        // The TimoxVasio virtual sound card: one "Windows" block. Its outputs carry what Windows apps play
        // into the card's speakers; its inputs feed the card's microphone. Shown while the card is on or a
        // saved connection still uses it.
        const nativeUsed = apiState.nativeAudio?.enabled || (configuration?.routes || []).some(route =>
            [route.sourceEndpointId, route.destinationEndpointId].some(id => /^native:windows:/.test(id)));
        const nativeGroup = source => ({
            id: `native:windows:${source ? 'input' : 'output'}`, nativeNodeKey: 'native:windows',
            label: 'Windows · carte son TimoxVasio', kind: source ? 'native-source' : 'native-destination',
            badgeType: 'windows', alwaysVisible: true,
            endpoints: [1, 2].map(channel => ({ id: `native:windows:${source ? 'input' : 'output'}:${channel}`,
                name: `${source ? 'Son des applis' : '→ Micro des applis'} ${channel === 1 ? 'L' : 'R'}`, nameSource: 'timox',
                direction: source ? 'output' : 'input', channel }))
        });
        return {
            sources: [
                ...(nativeUsed ? [nativeGroup(true)] : []),
                ...bridgeGroups.filter(group => group.kind === 'wasapi-capture'),
                ...virtualGroups('output'),
                ...physical.filter(driver => driver.inputEndpoints.length).map(driver => ({
                    id: `${driver.id}:input`, label: `${driver.name} · Inputs`, kind: 'physical-input',
                    physicalDriverId: driver.id, physicalDriverName: driver.name,
                    endpoints: driver.inputEndpoints
                })),
                ...(apiState.testSignal && (signalGeneratorAdded || apiState.testSignal.active ||
                    configuration?.routes.some(route => route.sourceEndpointId === TEST_SIGNAL_SOURCE_ID))
                    ? [{ id: TEST_SIGNAL_SOURCE_ID, label: 'Signal generator', kind: 'virtual-output',
                    badgeType: 'testSignal', alwaysVisible: true,
                    endpoints: [{ id: TEST_SIGNAL_SOURCE_ID, name: 'Fixed sine · 1 kHz / −30 dBFS', direction: 'output', channel: 1 }] }] : [])
            ],
            destinations: [
                ...(nativeUsed ? [nativeGroup(false)] : []),
                ...bridgeGroups.filter(group => group.kind === 'wasapi-render'),
                ...physical.filter(driver => driver.outputEndpoints.length).map(driver => ({
                    id: `${driver.id}:output`, label: `${driver.name} · Outputs`, kind: 'physical-output',
                    physicalDriverId: driver.id, physicalDriverName: driver.name,
                    endpoints: driver.outputEndpoints
                })),
                ...virtualGroups('input')
            ]
        };
    }, [apiState, configuration?.routes, softwareClock, bridgeGroups, signalGeneratorAdded]);

    // The engine saves process ports as <pid>@<processStart>; live ports carry the pid alone.
    const liveClient = (driverId, pid) => apiState?.virtualDrivers.find(driver => driver.id === driverId)?.clients
        ?.find(item => item.pid === pid);
    const savedEndpointId = id => {
        const port = /^virtual:([^:]+):(\d+):(input|output):(\d+)$/.exec(id);
        const client = port && liveClient(port[1], Number(port[2]));
        return client?.processStart ? `virtual:${port[1]}:${port[2]}@${client.processStart}:${port[3]}:${port[4]}` : id;
    };
    const liveEndpointId = id => {
        const port = /^virtual:([^:]+):(\d+)@(\d+):(input|output):(\d+)$/.exec(id);
        return port && liveClient(port[1], Number(port[2]))?.processStart === port[3]
            ? `virtual:${port[1]}:${port[2]}:${port[4]}:${port[5]}` : id;
    };
    const liveRoutes = routes => routes.map(route => ({ ...route, sourceEndpointId: liveEndpointId(route.sourceEndpointId),
        destinationEndpointId: liveEndpointId(route.destinationEndpointId) }));
    const pointAvailable = connectionPointAvailability(apiState?.connectionPoints);
    const displayedRoutes = liveRoutes(configuration?.routes || []);
    const confirmedRoutes = apiState ? liveRoutes(configurationFromState(apiState).routes) : [];
    const updateDraft = (update) => setConfiguration(current =>
        configurationLocked || !current ? current : update(current));
    const updateRouting = async update => {
        if (configurationLocked || hardwareTransfer) return;
        await applyRouting(update);
    };
    const updateConfiguration = (field, value) => updateDraft(current => ({ ...current, [field]: value }));
    const findCable = (routes, source, destination) => routes.find(route =>
        liveEndpointId(route.sourceEndpointId) === source && liveEndpointId(route.destinationEndpointId) === destination);
    const addRoutes = routes => updateRouting(current => {
        const additions = missingRoutes(liveRoutes(current.routes), routes).map(({ sourceEndpointId, destinationEndpointId }, index) => {
            if (!bridgeConnectionAllowed(sourceEndpointId, destinationEndpointId))
                throw new Error('The requested bridge connection is unavailable.');
            return { id: `route-${Date.now()}-${current.routes.length + index}`,
                sourceEndpointId: savedEndpointId(sourceEndpointId), destinationEndpointId: savedEndpointId(destinationEndpointId),
                gainDb: 0, mute: false };
        });
        return { ...current, routes: [...current.routes, ...additions] };
    });
    const toggleRoute = (source, destination) => {
        const shown = findCable(displayedRoutes, source, destination);
        if (!shown) return addRoutes([{ sourceEndpointId: source, destinationEndpointId: destination }]);
        return updateRouting(current => {
            if (findCable(current.routes, source, destination)?.id !== shown.id)
                throw new Error('The selected connection changed before removal.');
            return { ...current, routes: current.routes.filter(route => route.id !== shown.id) };
        });
    };
    const reconnectRoute = (routeId, sourceEndpointId, destinationEndpointId) => updateRouting(current => {
        if (!bridgeConnectionAllowed(sourceEndpointId, destinationEndpointId)) return current;
        sourceEndpointId = savedEndpointId(sourceEndpointId);
        destinationEndpointId = savedEndpointId(destinationEndpointId);
        if (configurationLocked || !current || current.routes.some(route => route.id !== routeId &&
            route.sourceEndpointId === sourceEndpointId && route.destinationEndpointId === destinationEndpointId)) return current;
        return { ...current, routes: current.routes.map(route => route.id === routeId
            ? { ...route, sourceEndpointId, destinationEndpointId } : route) };
    });
    const removeRoutes = routeIds => updateRouting(current => {
        if (configurationLocked || !current) return current;
        const ids = new Set(routeIds);
        return { ...current, routes: current.routes.filter(route => !ids.has(route.id)) };
    });
    const editRoute = (id, field, value) => updateRouting(current => ({
        ...current, routes: current.routes.map(route => route.id === id ? { ...route, [field]: value } : route)
    }));
    const restoreHardwareTransfer = async (plan, state, skipTransfer = false) => {
        const driver = state.physicalDrivers?.find(item => item.id === plan.targetDriverId);
        if (state.engine.physicalDriverId !== plan.targetDriverId || state.engine.state === 'error')
            throw new Error('The target driver is not active. The original connections remain saved.');
        if (!driver?.capabilitiesKnown && !skipTransfer) {
            setNotice('The new physical driver did not publish its ports. The original connections remain saved for recovery.');
            return;
        }
        const transferEndpoints = indexAudioEndpoints(state);
        const result = transferRoutesToDriver(plan.routes, driver, transferEndpoints);
        const confirmed = configurationFromState(state);
        const archiveOnly = skipTransfer || result.missing.length > 0;
        const transferred = routes => result.routes.every(route => routes.some(item =>
            item.sourceEndpointId === route.sourceEndpointId && item.destinationEndpointId === route.destinationEndpointId &&
            item.gainDb === route.gainDb && item.mute === route.mute));
        // A prior apply may have succeeded before its state read was invalidated.
        // An explicit recovery can finish without opening the driver again.
        if (!archiveOnly && transferred(confirmed.routes) &&
            !routesForOtherDrivers(confirmed.routes, plan.targetDriverId, transferEndpoints).length) {
            await saveTransfer(null, plan);
            setNotice('Connections already present. Driver transfer finished.');
            return;
        }
        const obsolete = routesForOtherDrivers(confirmed.routes, plan.targetDriverId, transferEndpoints);
        const backupCoversRoutes = plan.backupPath && obsolete.every(route =>
            plan.routes.some(item => JSON.stringify(item) === JSON.stringify(route)));
        const backupPath = archiveOnly && !backupCoversRoutes
            ? await engineClient.saveDriverBackup({ ...plan,
                previousConfiguration: plan.previousConfiguration || confirmed, routes: obsolete }) : plan.backupPath;
        const affected = new Set((archiveOnly ? obsolete : plan.routes).map(route => route.id));
        const migrated = { ...confirmed, routes: [
            ...confirmed.routes.filter(route => !affected.has(route.id)),
            ...(archiveOnly ? [] : result.routes)] };
        await engineClient.applyConfiguration(Number.isInteger(state.configurationRevision)
            ? { ...migrated, expectedConfigurationRevision: state.configurationRevision } : migrated);
        const final = await refreshState({ resetDraft: true });
        const saved = configurationFromState(final).routes;
        if (final.engine.physicalDriverId !== plan.targetDriverId || final.engine.state === 'error' ||
            (archiveOnly && routesForOtherDrivers(saved, plan.targetDriverId, indexAudioEndpoints(final)).length) ||
            (!archiveOnly && !transferred(saved))
        ) throw new Error('The new driver or its connections could not be confirmed. Their backup remains available.');
        await saveTransfer(null, plan);
        setNotice(archiveOnly
            ? `Driver switched. Previous hardware connections were removed. Backup: ${backupPath}`
            : `${result.routes.length} hardware ${result.routes.length === 1 ? 'connection' : 'connections'} transferred to ${driver.name}.`);
    };
    const migrateHardwareConnections = async () => {
        if (blockOutputApply || !configuration?.physicalDriverId || configurationLocked || !incompatiblePhysicalRoutes.length) return;
        setApplying(true);
        setNotice('Saving the existing audio configuration before opening the selected driver…');
        try {
            const latest = await engineClient.getState();
            const previousConfiguration = configurationFromState(latest);
            const merged = mergeDraftWith(previousConfiguration);
            const plan = { targetDriverId: merged.physicalDriverId, previousConfiguration,
                routes: routesForOtherDrivers(merged.routes, merged.physicalDriverId, indexAudioEndpoints(latest)) };
            plan.backupPath = await engineClient.saveDriverBackup(plan);
            await saveTransfer(plan, null);
            // Keep old-card endpoints persisted while discovering the target.
            // They remain dormant, and an absent card can still be restored.
            await engineClient.applyConfiguration(Number.isInteger(latest.configurationRevision)
                ? { ...merged, expectedConfigurationRevision: latest.configurationRevision } : merged);
            const opened = await refreshState({ resetDraft: true });
            if (opened.engine.physicalDriverId !== plan.targetDriverId)
                throw new Error('The selected driver did not open. The original connections remain saved for recovery.');
            await restoreHardwareTransfer(plan, opened);
        } catch (error) { setNotice(error.message); }
        finally { setApplying(false); }
    };
    const retryHardwareTransfer = async (skipTransfer = false) => {
        if (!hardwareTransfer || configurationLocked || !apiState) return;
        setApplying(true);
        try { await restoreHardwareTransfer(hardwareTransfer, await engineClient.getState(), skipTransfer); }
        catch (error) { setNotice(error.message); }
        finally { setApplying(false); }
    };
    const endHardwareTransfer = async (useSoftwareClock = false) => {
        if (!hardwareTransfer?.backupPath || configurationLocked) return;
        setApplying(true);
        try {
            await saveTransfer(null, hardwareTransfer);
            if (useSoftwareClock) {
                selectClockSource('software');
                setActiveView('configuration');
                setSetupTab('clock');
                setNotice('Transfer ended. Review the software clock settings and click Apply configuration. Physical routes will remain inactive.');
            } else {
                setNotice(`Transfer ended. Current routing unchanged. Backup: ${hardwareTransfer.backupPath}`);
            }
        } catch (error) { setNotice(error.message); }
        finally { setApplying(false); }
    };
    const restorePreviousPhysicalDriver = async () => {
        const previous = hardwareTransfer?.previousConfiguration;
        if (!previous || configurationLocked || !apiState) return;
        const previousSoftwareClock = previous.clockSource?.kind === 'software';
        setApplying(true);
        setNotice('Restoring the previous audio configuration and its connections…');
        try {
            if (!previousSoftwareClock && apiState.engine.physicalDriverId !== previous.physicalDriverId) {
                const current = configurationFromState(apiState);
                await engineClient.applyConfiguration({ ...current,
                    ...(current.clockSource || previous.clockSource ? { clockSource: previous.clockSource || { kind: 'asio' } } : {}),
                    physicalDriverId: previous.physicalDriverId,
                    sampleRate: previous.sampleRate, bufferFrames: previous.bufferFrames,
                    routes: current.routes.filter(route => ![route.sourceEndpointId, route.destinationEndpointId]
                        .some(id => isPhysicalEndpoint(describeEndpoint(id, endpointIndex)))) });
                await refreshState({ resetDraft: true });
            }
            await engineClient.applyConfiguration(previous);
            const restored = await refreshState({ resetDraft: true });
            const saved = configurationFromState(restored).routes;
            if (restored.engine.physicalDriverId !== previous.physicalDriverId ||
                (restored.engine.clockSource?.kind || 'asio') !== (previous.clockSource?.kind || 'asio') ||
                (previousSoftwareClock && (restored.engine.sampleRate !== previous.sampleRate ||
                    restored.engine.bufferFrames !== previous.bufferFrames)) ||
                !previous.routes.every(route => saved.some(item => item.sourceEndpointId === route.sourceEndpointId &&
                    item.destinationEndpointId === route.destinationEndpointId && item.gainDb === route.gainDb && item.mute === route.mute)))
                throw new Error('The previous driver or its connections could not be confirmed. The backup remains available.');
            await saveTransfer(null, hardwareTransfer);
            setNotice(previousSoftwareClock ? 'Previous software clock and connections restored.' : 'Previous driver and connections restored.');
        } catch (error) { setNotice(error.message); }
        finally { setApplying(false); }
    };
    const applyConfigurationDraft = () => applyConfiguration({
        hardwareTransfer, invalidSoftwareFormat: invalidSoftwareFormat || blockOutputApply || invalidClientChannels, incompatiblePhysicalRoutes, onApplied: async () => {}
    });

    const selectPhysicalDriver = driverId => updateDraft(current => ({
        ...current, ...(current.clockSource ? { clockSource: {
            kind: driverId?.startsWith('wasapi-') ? (wasapiClock ? clockKind : 'wasapiShared') : 'asio'
        } } : {}),
        physicalDriverId: driverId || null, sampleRate: null, bufferFrames: null
    }));
    const selectClockSource = kind => updateDraft(current => ({ ...current, clockSource: { kind },
        physicalDriverId: kind === 'software' ? null : kind === 'asio'
            ? asioDrivers.find(driver => driver.id === engine?.physicalDriverId)?.id || null
            : windowsOutputs.find(driver => driver.id === current.physicalDriverId)?.id || null,
        sampleRate: kind === 'software' ? 48000 : null,
        bufferFrames: kind === 'software' ? 256 : null }));
    const openPrimaryBridge = () => {
        if (assistant.stage) assistant.setStage('windows');
        if (!wasapiClock) selectClockSource('wasapiShared');
        setWasapiTab('devices');
        setSetupTab('wasapi');
    };
    const dormantPhysicalRoutes = softwareClock ? (configuration?.routes || []).filter(route =>
        [route.sourceEndpointId, route.destinationEndpointId].some(id => isPhysicalEndpoint(describeEndpoint(id, endpointIndex)))) : [];
    const incompatiblePhysicalRoutes = softwareClock ? []
        : routesForOtherDrivers(configuration?.routes || [], configuration?.physicalDriverId, endpointIndex);
    const keepRunningPhysicalDriver = async () => {
        if (!apiState) return;
        const confirmed = configurationFromState(apiState);
        updateDraft(current => {
            const restored = { ...current, physicalDriverId: confirmed.physicalDriverId,
                sampleRate: confirmed.sampleRate, bufferFrames: confirmed.bufferFrames };
            if (confirmed.clockSource) restored.clockSource = confirmed.clockSource;
            else delete restored.clockSource;
            return restored;
        });
        if (hardwareTransfer && hardwareTransfer.targetDriverId !== confirmed.physicalDriverId &&
            incompatiblePhysicalRoutes.length > 0) {
            try { await saveTransfer(null, hardwareTransfer); }
            catch (error) { setNotice(error.message); return; }
        }
        setNotice('');
    };
    const selectedPhysical = physicalDrivers.find(driver => driver.id === configuration?.physicalDriverId);
    const runningPhysical = physicalDrivers.find(driver => driver.id === engine?.physicalDriverId);
    const transferTarget = physicalDrivers.find(driver => driver.id === hardwareTransfer?.targetDriverId);
    const transferMissingPorts = hardwareTransfer && transferTarget?.capabilitiesKnown
        ? transferRoutesToDriver(hardwareTransfer.routes, transferTarget, endpointIndex).missing : [];
    const clockSourceChangePending = clockKind !== (engine?.clockSource?.kind || 'asio');
    const physicalDriverChangePending = configuration?.physicalDriverId !== engine?.physicalDriverId || clockSourceChangePending;
    const availableRates = selectedPhysical?.sampleRates || [];
    const bufferSizes = suggestedBufferSizes(selectedPhysical?.bufferSizes);
    const virtualDriver = apiState?.virtualDrivers.find(driver => driver.id === 'TimoxVasio');
    const engineControlsBusy = !!engineAction || configurationLocked;
    const bufferHealth = apiState?.bufferHealth;
    const measurements = apiState?.performanceMeasurements;
    const measurementWindow = measurements?.enabled ? measurements.window : null;
    const hasApplicationPath = (measurementWindow?.clients.length || 0) > 0;
    const routedPids = new Set((apiState?.routes || []).flatMap(route =>
        [route.sourceEndpointId, route.destinationEndpointId].map(id =>
            describeEndpoint(id, endpointIndex).processId).filter(Boolean)));
    const traktorClients = !connectionError && apiState?.virtualDrivers?.flatMap(driver =>
        (driver.clients || []).filter(client => /^Traktor(?: Pro)?(?: [0-9]+)?[.]exe$/i.test(client.processName)));
    const routedClients = (virtualDriver?.clients || []).filter(client => routedPids.has(client.pid));
    const performanceClients = performanceClient === null ? routedClients :
        (apiState?.virtualDrivers.find(driver => driver.id === performanceClient.driverId)?.clients || [])
            .filter(client => client.pid === performanceClientPid);
    const hasStageSamples = hasApplicationPath && [
        ...measurementWindow.clients.flatMap(client => [client.hostCallback, client.ringWrite, client.ringWait]),
        measurementWindow.physical.clientRead, measurementWindow.physical.routing, measurementWindow.physical.outputCopy
    ].some(duration => duration !== null);
    const formatStageNs = ns => ns < 1000000 ? `${(ns / 1000).toFixed(1)} µs` : `${(ns / 1000000).toFixed(2)} ms`;
    const stageDuration = (label, duration) => <div className="stage-measurement" key={label}>
        <span>{label}</span>
        <strong>{duration ? `Mean ${formatStageNs(duration.meanNs)} · Worst ${formatStageNs(duration.worstNs)}` : '—'}</strong>
        <small>{duration ? `${duration.samples} samples · ${measurementWindow.durationMs / 1000} s window` : 'No samples'}</small>
    </div>;
    const setStageMeasurements = async enabled => {
        setMeasurementsBusy(true);
        setMeasurementsError('');
        try {
            await engineClient.setPerformanceMeasurements(enabled);
            await refreshState();
        } catch (error) { setMeasurementsError(error.message); }
        finally { setMeasurementsBusy(false); }
    };
    const setTestSignal = async active => {
        try {
            if (active) await engineClient.startTestSignal();
            else await engineClient.stopTestSignal();
            await refreshState();
        } catch (error) { setNotice(error.message); }
    };
    const activeClockDriver = runningSoftwareClock ? 'Software clock' : runningPhysical?.name || (runningWasapiClock ? 'Windows playback' : 'Selected physical ASIO driver');
    const sessions = usePerformanceSessions(!connectionError && engine?.state === 'running',
        `${activeClockDriver} · ${engine?.sampleRate ?? '—'} Hz · ${engine?.bufferFrames ?? '—'} frames`, apiState);
    const blockMs = bufferHealth ? (bufferHealth.blockPeriodNs / 1000000).toFixed(2) : null;
    const worstMs = bufferHealth ? (bufferHealth.worstProcessingNs / 1000000).toFixed(2) : null;
    const worstDisplay = bufferHealth?.worstProcessingNs < 1000000
        ? `${(bufferHealth.worstProcessingNs / 1000).toFixed(1)} µs` : `${worstMs} ms`;
    const marginMs = bufferHealth ? (Math.abs(bufferHealth.worstMarginNs) / 1000000).toFixed(2) : null;
    const stereoPairs = apiState?.stereoPairs || [];
    const selectedStereoPair = stereoPairs.find(pair => pair.id === selectedStereoPairId);
    const applicationChannelSummaries = (virtualDriver?.clients || []).map(client => {
        const clientEndpoint = (id, direction) => {
            const port = describeEndpoint(id, endpointIndex);
            return port.driverId === 'TimoxVasio' && port.processId === client.pid && port.direction === direction &&
                (port.processStart == null || port.processStart === client.processStart);
        };
        const routes = configuration?.routes || [];
        const routedInputs = new Set(routes
            .filter(route => clientEndpoint(route.destinationEndpointId, 'input'))
            .map(route => liveEndpointId(route.destinationEndpointId)));
        const routedOutputs = new Set(routes
            .filter(route => clientEndpoint(route.sourceEndpointId, 'output'))
            .map(route => liveEndpointId(route.sourceEndpointId)));
        return {
            ...client,
            routedInputCount: routedInputs.size,
            routedOutputCount: routedOutputs.size,
            inputMeterEndpoints: virtualDriver.inputEndpoints.filter(endpoint => routedInputs.has(endpoint.id)),
            outputMeterEndpoints: virtualDriver.outputEndpoints.filter(endpoint => routedOutputs.has(endpoint.id))
        };
    });

    const routedTransportDirections = applicationChannelSummaries.flatMap(client => [
        ...(client.outputMeterEndpoints.length ? [{ label: `${client.processName} output`, endpointId: client.outputMeterEndpoints[0].id }] : []),
        ...(client.inputMeterEndpoints.length ? [{ label: `${client.processName} input`, endpointId: client.inputMeterEndpoints[0].id }] : [])
    ]);
    const startCorrelation = async () => {
        if (!selectedStereoPairId) return;
        try { await engineClient.startCorrelation(selectedStereoPairId); setCorrelationHistory([]); }
        catch (error) { setNotice(error.message); }
    };
    const discardDraft = () => {
        if (!apiState || configurationLocked || !configurationDirty) return;
        const saved = configurationFromState(apiState);
        resetDraft(saved);
        setSelectedRouteId(null);
        setNotice('Pending edits discarded. Saved connections remain unchanged.');
    };
    const physicalSettingsPending = !!(configuration && engine && (
        clockSourceChangePending ||
        configuration.physicalDriverId !== engine.physicalDriverId ||
        (configuration.sampleRate && configuration.sampleRate !== engine.sampleRate) ||
        (configuration.bufferFrames && configuration.bufferFrames !== engine.bufferFrames)));
    const stopCorrelation = async () => {
        try { await engineClient.stopCorrelation(); }
        catch (error) { setNotice(error.message); }
    };
    const runConsoleRequest = async () => {
        setConsoleBusy(true);
        try {
            const request = JSON.parse(consoleRequest);
            const result = consoleMode === 'http'
                ? await apiConsoleClient.httpRequest(request.method, request.path, request.body)
                : await apiConsoleClient.executeCommand(request);
            setConsoleResult(JSON.stringify(result, null, 2));
        } catch (error) {
            setConsoleResult(JSON.stringify({ code: error.code || 'CLIENT_ERROR', message: error.message }, null, 2));
        } finally { setConsoleBusy(false); setConsoleConfirmation(''); }
    };
    const executeConsoleRequest = () => {
        let request;
        try { request = JSON.parse(consoleRequest); }
        catch (error) { setConsoleResult(JSON.stringify({ code: 'INVALID_JSON', message: error.message }, null, 2)); return; }
        if (consoleMode === 'websocket' && ['engine.stop', 'configuration.apply'].includes(request.command)) {
            setConsoleConfirmation(request.command);
            return;
        }
        runConsoleRequest();
    };

    return (
        <div className={`App view-${activeView}`}>
            <header className="App-header">
                <div className="brand"><h1><a href="https://github.com/timox/TimoxVasio" target="_blank" rel="noopener noreferrer" title="Open the TimoxVasio GitHub repository">{applicationProductName}</a></h1></div>
                <div className="app-header-actions">
                    <AppThemeToggle darkMode={darkMode} toggleTheme={toggleTheme} />
                    <div className="status" title={engine?.lastError?.message || undefined}><span className={`status-light ${connectionError ? 'disconnected' : engine?.state || 'disconnected'}`} />
                        {connectionError || engineStateLabel(engine?.state)}</div>
                    {connectionError && connectionError !== 'Connecting to engine…' && engineClient.supports('subscribeEvents') &&
                        <button type="button" className="engine-reset" onClick={reconnect}
                            title="Read engine status again without restarting audio">Reconnect</button>}
                    {/* The engine runs on demand; a manual action is only useful to recover from an error. */}
                    {!connectionError && engine?.state === 'error' && <button type="button" className="engine-reset"
                        onClick={() => manageEngine('reset')} disabled={engineControlsBusy}
                        title={engine.lastError?.message || undefined}>{engineAction === 'reset' ? 'Restarting…' : 'Restart engine'}</button>}
                </div>
                <RemoteBanner access={remoteAccess} />
            </header>
            <nav className="section-rail" aria-label="Application sections">
                {navigation.filter(section => (!engineClient.remote || remoteViews.includes(section.id)) && section.isAvailable({ standaloneLink, linkAudio: engineClient.supports('linkAudio'), ssl12ModuleInstalled: engineClient.ssl12ModuleInstalled, midiPatchbayAvailable, midiModule: apiState?.capabilities?.midiModule })).map(({ id, label, icon }) =>
                    <button key={id} type="button" aria-label={label} aria-current={activeView === id ? 'page' : undefined}
                        onClick={() => { setRoutingDialog(null); setProfileDialog(null); setActiveView(id); }}>
                        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={icon} /></svg>
                        <span className="section-rail-tooltip" aria-hidden="true">{label}</span>
                    </button>)}
            </nav>
            {engineClient.ssl12ModuleInstalled && <main className="main-content" hidden={activeView !== 'ssl12'}>
                <div className="workspace-heading"><h2>SSL 12</h2></div>
                <Ssl12Workspace apiState={apiState} active={activeView === 'ssl12'} />
            </main>}
            {activeView === 'link-audio' && apiState && <LinkAudioWorkspace meters={meters} engine={engine} groups={patchbayGroups}
                routes={liveRoutes(apiState.routes)} canEdit={canEdit && !connectionError}
                focus={id => { setLinkPair(id); setActiveView('channels'); }} />}
            {activeView === 'link' && <LinkWorkspace traktorClients={traktorClients} canEdit={canEdit} Modal={Modal}
                moduleState={apiState?.capabilities?.midiModule}
                onOverview={midiPatchbayAvailable ? () => setActiveView('midi') : undefined} />}
            {midiPatchbayAvailable ? <MidiWorkspace traktorClients={traktorClients} onSession={standaloneLink ? () => setActiveView('link') : undefined} active={activeView === 'midi'} embedded
                onDiagnostics={engineClient.remote ? undefined : () => { setActiveView('performance'); setPerformanceTab('clocks'); }} />
                : activeView === 'midi' && <main className="main-content">
                    <MidiStartup capabilities={apiState?.capabilities} onDiagnostic={() => {
                        setActiveView('configuration');
                        setSetupTab('diagnostic');
                    }} />
                </main>}
            {activeView === 'about' ? <main className="main-content api-console about-content">
                <div className="workspace-heading"><div><h2>À propos de {releaseInfo.product.name}</h2></div></div>
                <section className="section about-panel" aria-labelledby="about-components-title">
                    <div className="section-heading"><div><h3 id="about-components-title">Versions des composants installés</h3></div></div>
                    <div className="about-component-list">
                        {releaseInfo.components.map(component => <article className="about-component" key={component.id}>
                            <div><h4>{component.label}</h4><p>{component.description}</p></div>
                            <strong>{component.version}</strong>
                            {component.revision && <code title={component.revision}>révision {component.revision.slice(0, 8)}</code>}
                        </article>)}
                    </div>
                    {apiState?.capabilities?.midiModule && <MidiStartup capabilities={apiState.capabilities} about />}
                    <dl className="about-contracts"><div><dt>Version GUI</dt><dd>{releaseInfo.product.version}</dd></div><div><dt>API requise</dt><dd>{releaseInfo.apiVersion}</dd></div></dl>
                </section>
            </main> : activeView === 'ssl12' || activeView === 'midi' || activeView === 'link' || activeView === 'link-audio' ? null
                : activeView === 'recording' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>Recording</h2></div>
                <AudioRecordingPanel apiState={apiState} engine={engine} onRefresh={refreshState} />
            </main> : activeView === 'analysis' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>Analysis</h2><ViewHelp label="Help with this analysis" onOpen={() => setHelpTopic(analysisTab === 'help' ? 'analysis' : 'analysis-' + analysisTab)} /></div>
                <SectionTabs id="analysis" label="analysis topics" value={analysisTab} onChange={setAnalysisTab} tabs={[{"id":"timeline","label":"Timeline"},{"id":"transport","label":"Transport incidents"},{"id":"channels","label":"Channels"},{"id":"correlation","label":"Stereo correlation"},{"id":"quality","label":"Signal quality"},{"id":"help","label":"Help"}]} />
                {analysisTab === 'quality' && <SignalQuality state={apiState} endpoints={endpointIndex} />}
                <div className="subtopic-panel" hidden={['correlation', 'help', 'quality'].includes(analysisTab)}>
                <AnalysisTimeline view={analysisTab} onHelp={setHelpTopic} performanceHistory={performanceHistory} transportHistory={transportHistory}
                    virtualClients={virtualDriver?.clients || []} routes={apiState?.routes || []}
                    configuredRoutes={confirmedRoutes}
                    engine={engine} endpointIndex={endpointIndex} onClear={() => { setPerformanceHistory([]); setTransportHistory([]); }} />
                </div><section className="section analysis-view" id="analysis-panel-correlation" role="tabpanel" aria-labelledby="analysis-tab-correlation" hidden={analysisTab !== 'correlation'}>
                    <div className="section-subject-heading"><h2>L/R stereo correlation</h2>
                        <ContextHelp topic="analysis-correlation" onOpen={setHelpTopic} label="How to read stereo correlation" /></div>
                    <label className="field">L/R output pair
                        <select value={selectedStereoPairId} onChange={event => setSelectedStereoPairId(event.target.value)}>
                            <option value="">Select a routed pair</option>
                            {stereoPairs.map(pair => <option key={pair.id} value={pair.id}>{pair.label}</option>)}
                        </select>
                    </label>
                    <div className="correlation-readout" aria-live="polite"><strong>{correlation.correlation == null ? '—' : correlation.correlation.toFixed(2)}</strong>
                        <span>{correlation.state === 'measuring' ? 'Measuring' : correlation.state === 'no_signal' ? 'No measurable signal' : 'Analysis stopped'}</span></div>
                    <svg className="correlation-graph" viewBox="0 0 600 160" role="img" aria-label="Correlation history from minus one to plus one">
                        <line x1="0" x2="600" y1="80" y2="80" className="correlation-zero" />
                        <text x="5" y="16">+1 in phase</text><text x="5" y="85">0</text><text x="5" y="155">−1 out of phase</text>
                        <polyline points={correlationHistory.map((value, index) => `${75 + index * (520 / 39)},${80 - value * 58}`).join(' ')} />
                    </svg>
                    <div className="analysis-actions"><button type="button" onClick={startCorrelation} disabled={!selectedStereoPair || engine?.state !== 'running'}>Start analysis</button>
                        <button type="button" onClick={stopCorrelation} disabled={correlation.state === 'stopped'}>Stop analysis</button></div>
                </section>
                <section className="section topic-help" id="analysis-panel-help" role="tabpanel" aria-labelledby="analysis-tab-help" hidden={analysisTab !== 'help'}><AudioHelpContent topic="analysis" /></section>
            </main> : activeView === 'api' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>API and Swagger</h2><ViewHelp label="Help with this API tool" onOpen={() => setHelpTopic('api-' + (apiTab === 'help' ? 'console' : apiTab))} /></div>
                <SectionTabs id="api" label="api topics" value={apiTab} onChange={setApiTab} tabs={[{"id":"swagger","label":"Swagger"},{"id":"websocket","label":"WebSocket commands and events"},{"id":"console","label":"API console"},{"id":"help","label":"Help"}]} />
                <section className="section swagger-topic" id="api-panel-swagger" role="tabpanel" aria-labelledby="api-tab-swagger" hidden={apiTab !== 'swagger'}><h2>HTTP reference</h2>
                    <p className="hint">OpenAPI specification bundled with the application. Schemas are included; no external service is loaded.</p>
                    <div className="swagger-frame"><iframe title="TimoxVasio Swagger documentation" src="swagger.html" /></div>
                </section>
                <section className="section" id="api-panel-websocket" role="tabpanel" aria-labelledby="api-tab-websocket" hidden={apiTab !== 'websocket'}><h2>WebSocket commands and events</h2>
                    <p className="hint">Local connection using the subprotocol <code>vasio.api.v1</code>.</p>
                    <dl className="websocket-reference"><dt>Commands</dt><dd>{openApiDocument.paths['/api/v1/ws'].get['x-websocket'].commands.map(name => <code key={name}>{name}</code>)}</dd>
                        <dt>Configuration</dt><dd>`configuration.apply` sets the physical driver, sample rate, buffer size, and routes.</dd>
                        <dt>Stop</dt><dd>`engine.stop` is rejected while an ASIO client is connected.</dd>
                        <dt>Events</dt><dd>{openApiDocument.paths['/api/v1/ws'].get['x-websocket'].events.map(name => <code key={name}>{name}</code>)}</dd></dl>
                    <pre className="json-example">{JSON.stringify({ id: 'request-id', command: 'configuration.apply', payload: { physicalDriverId: null, sampleRate: null, bufferFrames: null, routes: [] } }, null, 2)}</pre>
                </section>
                <section className="section api-console-panel" id="api-panel-console" role="tabpanel" aria-labelledby="api-tab-console" hidden={apiTab !== 'console'}><h2>Console API</h2>
                    <p className="hint">Send a documented WebSocket command or HTTP request to the local API.</p>
                    <label className="field">Request type<select value={consoleMode} onChange={event => setConsoleMode(event.target.value)}><option value="websocket">WebSocket command</option><option value="http">HTTP request</option></select></label>
                    {consoleMode === 'websocket' && <label className="field">Preset command<select value={consoleCommand} onChange={event => {
                        const command = event.target.value; setConsoleCommand(command);
                        // The template is the current configuration with its revision, ready to edit.
                        const payload = command === 'configuration.apply' ? (apiState ? { ...configurationFromState(apiState),
                            ...(Number.isInteger(apiState.configurationRevision) ? { expectedConfigurationRevision: apiState.configurationRevision } : {}) }
                            : { physicalDriverId: null, sampleRate: null, bufferFrames: null, routes: [] }) :
                            command === 'audio.correlation.start' ? { stereoPairId: selectedStereoPairId } : undefined;
                        const id = window.crypto?.randomUUID?.() || `api-${Date.now()}`;
                        setConsoleRequest(JSON.stringify({ id, command, ...(payload ? { payload } : {}) }, null, 2));
                    }}>
                        {['engine.start', 'engine.stop', 'configuration.apply', 'audio.correlation.start', 'audio.correlation.stop'].map(command => <option key={command}>{command}</option>)}
                    </select></label>}
                    {consoleMode === 'http' && <label className="field">Preset HTTP request<select onChange={event => setConsoleRequest(event.target.value)} defaultValue="">
                        <option value="" disabled>Select a request</option>
                        {[
                            ['GET', '/api/v1/state'], ['GET', '/api/v1/drivers'], ['GET', '/api/v1/openapi.json'],
                            ['GET', '/api/v1/schemas/api-v1.json'], ['GET', '/api/v1/diagnostics?limit=100'],
                            ['PUT', '/api/v1/diagnostics', { level: 'debug' }], ['GET', '/api/v1/profiles']
                        ].map(([method, path, body]) => <option key={`${method}-${path}`} value={JSON.stringify({ method, path, ...(body ? { body } : {}) })}>{method} {path}</option>)}
                    </select></label>}
                    <label className="field">Message JSON<textarea value={consoleRequest} onChange={event => setConsoleRequest(event.target.value)} rows={8} spellCheck="false" placeholder={'{"id":"...","command":"engine.start"}'} /></label>
                    <div className="analysis-actions"><button type="button" onClick={executeConsoleRequest} disabled={consoleBusy}>{consoleBusy ? 'Sending…' : 'Run'}</button></div>
                    <label className="field">Response or error<textarea readOnly value={consoleResult} rows={7} /></label>
                    {apiEvents.length > 0 && <details><summary>Recent events ({apiEvents.length})</summary><div className="api-event-stream">{apiEvents.slice(-12).reverse().map((event, index) => <pre key={`${event.time}-${index}`}>{event.event} · {JSON.stringify(event.payload)}</pre>)}</div></details>}
                    <dialog ref={confirmationDialog} className="confirmation-panel" role="alertdialog" aria-labelledby="api-confirmation-title"
                        onCancel={event => { event.preventDefault(); setConsoleConfirmation(''); }}>
                        <h3 id="api-confirmation-title">Confirm command</h3>
                        <p>{consoleConfirmation === 'engine.stop' ? 'Stop the audio engine?' : 'Apply this audio and routing configuration?'}</p>
                        <div className="analysis-actions"><button type="button" onClick={runConsoleRequest}>Confirm</button><button type="button" onClick={() => setConsoleConfirmation('')}>Cancel</button></div>
                    </dialog>
                </section>
                <section className="section topic-help" id="api-panel-help" role="tabpanel" aria-labelledby="api-tab-help" hidden={apiTab !== 'help'}><AudioHelpContent topic="api" /></section>
            </main> : activeView === 'performance' ? <main className="main-content api-console">
                <div className="workspace-heading"><div><h2>Performance</h2><p>Live observations · {activeClockDriver}{sessions.active && ` · Recording session ${sessions.active.id}`}</p></div>
                    <ViewHelp label="Help: Reading these measurements" onOpen={() => setHelpTopic('performance-' + (performanceTab === 'help' ? 'callback' : performanceTab))} /></div>
                <SectionTabs id="performance" label="performance topics" value={performanceTab} onChange={setPerformanceTab} tabs={[{"id":"callback","label":"Audio callback"},{"id":"applications","label":"Applications"},{"id":"transport","label":"Transport"},{"id":"stages","label":"Stage measurements"},{"id":"sessions","label":"Sessions"},...(midiPatchbayAvailable ? [{ id: 'clocks', label: 'Audio & MIDI clocks' }] : []),{"id":"help","label":"Help"}]} />
                {performanceTab === 'clocks' && (midiPatchbayAvailable ? <ClockDiagnostics /> : <p role="status">MIDI unavailable</p>)}
                {performanceTab === 'sessions' && <PerformanceSessions sessions={sessions} stagesEnabled={measurements?.enabled} />}
                <section className="section buffer-health" id="performance-panel-callback" role="tabpanel" aria-labelledby="performance-tab-callback" hidden={performanceTab !== 'callback'} aria-label={runningSoftwareClock ? 'Software callback performance' : 'Physical callback performance'}>
                    <h2>{runningSoftwareClock ? 'Software clock callback' : runningWasapiClock ? 'WASAPI playback callback' : 'Physical ASIO callback'}</h2>
                    {!bufferHealth ? <p>No callback observation yet. Open an ASIO application and wait for a five-second window.</p> : <>
                        <p role="status">{bufferHealth.state === 'warning' ? 'Callback timing incidents were observed.' :
                            bufferHealth.state === 'insufficient' && bufferHealth.callbackCount === 0
                                ? 'No callbacks arrived from the selected physical ASIO clock during this window. ASIO clients cannot receive timed blocks until that clock sends callbacks.' :
                            bufferHealth.state === 'insufficient' ? 'Insufficient callback data for this window.' :
                                'No repeated timing incidents in the observed window.'}</p>
                        {performanceTab === 'callback' && <CallbackCharts history={performanceHistory} />}
                        <div className="performance-metrics" role="group" aria-label="Callback measurements">
                            <div className="performance-metric primary"><span>Slowest callback</span><strong>{worstDisplay}</strong></div>
                            <div className="performance-metric"><span>Time available</span><strong>{blockMs} ms</strong></div>
                            <div className="performance-metric"><span>{bufferHealth.worstMarginNs >= 0 ? 'Time left' : 'Over time'}</span><strong>{marginMs} ms</strong></div>
                            <div className="performance-metric"><span>Delayed starts</span><strong>{bufferHealth.delayedStartCount}</strong></div>
                            <div className="performance-metric"><span>Processing overruns</span><strong>{bufferHealth.processingOverrunCount}</strong></div>
                            <div className="performance-metric"><span>Callbacks observed</span><strong>{bufferHealth.callbackCount}</strong></div>
                        </div>
                        <div className="buffer-timeline" role="img" aria-label={`${worstMs} ms of processing within a ${blockMs} ms block; ${bufferHealth.worstMarginNs >= 0 ? `${marginMs} ms remaining` : `${marginMs} ms over the block time`}`}>
                            <span className="buffer-timeline-work" style={{ width: `${Math.min(100, Math.max(0, physicalBlockPercent(bufferHealth) ?? 0))}%` }} />
                            <span className="buffer-timeline-remaining" />
                        </div>
                        <p className="hint">{bufferHealth.sampleRate} Hz · {bufferHealth.bufferFrames} frames · {(bufferHealth.windowDurationMs / 1000).toFixed(1)} s window. Timing incidents do not by themselves prove an audible dropout.</p>
                    </>}
                </section>
                <section className="section routed-app-cpu" id="performance-panel-applications" role="tabpanel" aria-labelledby="performance-tab-applications" hidden={performanceTab !== 'applications'} aria-label="Routed application CPU">
                    <div className="routed-app-heading application-performance-heading"><h2 ref={applicationPerformanceHeading} tabIndex={-1}>
                        {performanceClientPid === null ? 'Routed application load' :
                            `${performanceClients[0]?.processName || 'ASIO application'} · PID ${performanceClientPid}`}</h2>
                        {performanceClient && <button type="button" onClick={() => setPerformanceClient(null)}>Show all routed applications</button>}
                    </div>
                    {!performanceClient && <GraphProfiler engine={engine} bufferHealth={bufferHealth}
                        virtualDrivers={apiState?.virtualDrivers || []} measurementWindow={measurementWindow}
                        measurementsEnabled={!!measurements?.enabled} meters={meters} clockLabel={activeClockDriver} />}
                    {performanceClients.length === 0 ? <p>{performanceClientPid === null ? 'No routed ASIO application is active.' : 'This ASIO client is no longer connected.'}</p> :
                        <div className="routed-app-list">{performanceClients.map(client => {
                            const hostCallback = measurementWindow?.clients.find(item => item.processId === client.pid &&
                                item.driverId === (performanceClient?.driverId || virtualDriver?.id))?.hostCallback;
                            const activity = client.activity?.available && client.activity.stable ? client.activity : null;
                            const blockPeriodNs = blockPeriod(engine, bufferHealth);
                            const callbackShare = callbackBlockPercent(hostCallback, blockPeriodNs, true);
                            return <article className="routed-app-card" key={client.pid}>
                                {!performanceClient && <div className="routed-app-heading"><h3>{client.processName}</h3><span>PID {client.pid}</span></div>}
                                <div className="routed-app-readings">
                                    <div><span>ASIO callbacks</span><strong>{activity?.callbackCount ?? '—'}</strong></div>
                                    <div><span>Frames exchanged</span><strong>{activity?.exchangedFrames ?? '—'}</strong></div>
                                </div>
                                {performanceClient && performanceTab === 'applications' && <div className="routed-app-trends">
                                    <p className="hint">Last minute · sampled about every five seconds · thin amber line for missing readings</p>
                                    <div className="analysis-chart-grid">
                                        <LineChart title="ASIO callback rate" unit=" callbacks/s" limit={null} color="var(--accent)" gapColor="var(--warning)"
                                            emptyMessage="Waiting for two consecutive counter readings."
                                            points={clientCounterRates(performanceHistory, performanceClient.driverId, client, 'callbackCount')} />
                                        <LineChart title="Exchanged frame rate" unit=" frames/s" limit={null} color="var(--success)" gapColor="var(--warning)"
                                            emptyMessage="Waiting for two consecutive counter readings."
                                            points={clientCounterRates(performanceHistory, performanceClient.driverId, client, 'exchangedFrames')} />
                                    </div>
                                </div>}
                                <div className="routed-app-readings">
                                    <div><span>Windows process CPU</span><strong>{typeof client.processCpuPercent === 'number'
                                        ? `${client.processCpuPercent.toFixed(1)}%` : '—'}</strong>
                                        <small>{client.processCpuWindowMs ? `Average over ${(client.processCpuWindowMs / 1000).toFixed(1)} s` : 'Waiting for another reading, or process access unavailable'}</small></div>
                                    <div className={callbackShare >= 100 ? 'callback-over-budget' : ''}>
                                        <span>Slowest host callback / block</span><strong>{callbackShare === null ? '—' : `${callbackShare.toFixed(1)}%`}</strong>
                                        <small>{callbackShare === null ? 'Enable Measure stages and wait for a 5 s window' :
                                            callbackShare >= 100 ? 'Audio deadline exceeded in a sampled callback' :
                                                `${formatStageNs(hostCallback.worstNs)} of ${formatStageNs(blockPeriodNs)} available`}</small></div>
                                </div>
                            </article>;
                        })}</div>}
                </section>
                <section className="section transport-health" id="performance-panel-transport" role="tabpanel" aria-labelledby="performance-tab-transport" hidden={performanceTab !== 'transport'} aria-label="Virtual transport losses">
                    <h2>Virtual transport</h2>
                    <p className="setup-description">Cumulative incomplete or unconsumed blocks per transport.</p>
                    {routedTransportDirections.length === 0 ? <p>No routed virtual channels.</p> :
                        <div className="transport-table-wrap"><table className="transport-table"><thead><tr><th>Client transport</th><th>Underruns</th><th>Overruns</th></tr></thead>
                            <tbody>{routedTransportDirections.map(direction => <tr key={direction.endpointId}><th scope="row">{direction.label}</th>
                                <td>{meters[direction.endpointId]?.underruns ?? '—'}</td><td>{meters[direction.endpointId]?.overruns ?? '—'}</td></tr>)}</tbody>
                        </table></div>}
                    <p className="hint">Only directions used by active routes are shown. A dash means no meter event has arrived yet.</p>
                </section>
                <section className="section performance-flow" id="performance-panel-stages" role="tabpanel" aria-labelledby="performance-tab-stages" hidden={performanceTab !== 'stages'} aria-label="Audio latency path">
                    <h2>{runningSoftwareClock ? 'Between ASIO applications' : 'From the ASIO application to the audio output'}</h2>
                    <div className="stage-controls">
                        <label className="stage-toggle"><input type="checkbox" checked={!!measurements?.enabled}
                            disabled={measurementsBusy || !measurements}
                            onChange={event => setStageMeasurements(event.target.checked)} />
                            Measure stages
                        </label>
                        <span role="status">{!measurements?.enabled ? 'Measurements off' :
                            !measurementWindow ? 'Collecting first 5 s window' :
                            !hasApplicationPath ? 'No active ASIO application path' :
                            !hasStageSamples ? 'No stage samples' : 'Last complete 5 s window'}</span>
                    </div>
                    {measurementsError && <p className="error-panel" role="alert">{measurementsError}</p>}
                    <div className="stage-details">
                    <ol className="transport-steps">
                        <li><strong>Application produces a block</strong><span>Its ASIO callback writes the output samples into a shared ring in TimoxVasio.</span>
                            <div className="stage-measurements">{measurementWindow?.clients.length ? measurementWindow.clients.map(client =>
                                <div className="stage-client" key={client.processId}>
                                    <h3>{client.driverId} · PID {client.processId}</h3>
                                    {stageDuration('Host callback', client.hostCallback)}
                                    <small>The full work the application performs during its ASIO callback.</small>
                                    {stageDuration('Virtual ring write', client.ringWrite)}
                                </div>) : <span>—</span>}</div></li>
                        <li><strong>Engine reads the shared ring</strong><span>At the next {runningSoftwareClock ? 'software clock' : 'physical'} callback, the engine reads the completed block and applies the configured routes.</span>
                            <div className="stage-measurements">{measurementWindow?.clients.length ? measurementWindow.clients.map(client =>
                                <div className="stage-client" key={client.processId}>
                                    <h3>{client.driverId} · PID {client.processId}</h3>
                                    {stageDuration('Ring wait', client.ringWait)}
                                    <small>From publication to reading the same complete block; not acoustic latency.</small>
                                    <small>Discarded blocks: {client.ringWaitDiscardedBlocks}</small>
                                </div>) : <span>—</span>}</div></li>
                        <li><strong>{runningSoftwareClock ? 'Application inputs receive the routed block' : runningWasapiClock ? 'Windows output receives the block' : 'Physical ASIO driver receives the block'}</strong><span>{runningSoftwareClock ? 'The engine delivers the routed samples through virtual application channels.' : 'The routed output is handed to the selected card; hardware conversion adds its own delay.'}</span>
                            <div className="stage-measurements">
                                {stageDuration('Client read', hasApplicationPath ? measurementWindow?.physical.clientRead : null)}
                                {stageDuration('Routing', hasApplicationPath ? measurementWindow?.physical.routing : null)}
                                {!runningSoftwareClock && stageDuration('Physical output copy', hasApplicationPath ? measurementWindow?.physical.outputCopy : null)}
                            </div></li>
                    </ol></div>

                    <p className="setup-footnote">Application-to-speaker latency is not measured.</p>
                </section>
                <section className="section topic-help" id="performance-panel-help" role="tabpanel" aria-labelledby="performance-tab-help" hidden={performanceTab !== 'help'}><AudioHelpContent topic="performance" /><details className="performance-guide"><summary>Buffer timing illustration</summary><BufferTimingDiagram sampleRate={engine?.sampleRate} bufferFrames={engine?.bufferFrames} /></details></section>
            </main> : activeView === 'diagnostics' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>Logs</h2></div>
                <LogTail connected={!connectionError} error={diagnosticsError} />
            </main> : <main className="main-content api-console">
                {engine?.lastError && <div className="error-panel">{engine.lastError.message}</div>}
                {notice && !(activeView === 'channels' && notice.startsWith('Configuration applied')) &&
                    <div className="notice" role="status" aria-label="Application notice">{notice}</div>}
                {recoveryError && <div className="notice" role="status" aria-label="Connection recovery">{recoveryError}</div>}
                {['configuration', 'channels'].includes(activeView) && dormantPhysicalRoutes.length > 0 &&
                    <p className="hint" role="status">{dormantPhysicalRoutes.length} physical connections remain saved and inactive with the software clock. They resume when a compatible physical ASIO driver is selected.</p>}
                {['configuration', 'channels'].includes(activeView) && incompatiblePhysicalRoutes.length > 0 &&
                    <div className="driver-change-blocker" role="alert" aria-label="Physical driver change">
                        <strong>{physicalDriverChangePending ? 'Physical driver change not applied' : 'Connections target another physical driver'}</strong>
                        <p>Running: <b>{runningPhysical?.name || 'none'}</b> · Replacement: <b>{selectedPhysical?.name || 'choose a driver below'}</b>.</p>
                        <p>{incompatiblePhysicalRoutes.length} saved {incompatiblePhysicalRoutes.length === 1 ? 'connection still points' : 'connections still point'} to the old card. Control saves a backup and transfers these connections if the replacement has all the required channels. If a channel is missing, Control removes the old card’s connections.</p>
                        <label className="field driver-change-target">Replacement physical ASIO driver
                            <select aria-label="Replacement physical ASIO driver" disabled={configurationLocked || !!hardwareTransfer}
                                value={selectedPhysical?.id || ''} onChange={event => {
                                    if (event.target.value === 'primary-bridge') {
                                        setActiveView('configuration');
                                        openPrimaryBridge();
                                    } else selectPhysicalDriver(event.target.value);
                                }}>
                                <option value="">Choose a replacement driver…</option>
                                {asioDrivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                                {wasapiClock && selectedPhysical && <option value={selectedPhysical.id}>{selectedPhysical.name}</option>}
                                <option value="primary-bridge">TimoxVasio · WASAPI primary bridge</option>
                            </select>
                        </label>
                        {physicalDrivers.every(driver => driver.id === engine?.physicalDriverId) &&
                            <p>No other physical ASIO driver is detected. Connect or install the replacement driver first.</p>}
                        <div className="driver-change-actions">
                            <button type="button" className="migrate-hardware-routes" disabled={blockOutputApply || configurationLocked || !!hardwareTransfer || !selectedPhysical}
                                onClick={migrateHardwareConnections}>{selectedPhysical ? 'Back up and apply driver configuration' : 'Choose a replacement driver first'}</button>
                            {physicalDriverChangePending && <button type="button" onClick={keepRunningPhysicalDriver}>Keep running driver</button>}
                        </div>
                    </div>}
                {['configuration', 'channels'].includes(activeView) && hardwareTransfer &&
                    <div className="driver-change-recovery" role="alert" aria-label="Driver connection recovery">
                        <strong>{hardwareTransfer.routes.length} {hardwareTransfer.routes.length === 1 ? 'connection saved' : 'connections saved'} for transfer</strong>
                        <p>The target driver is {transferTarget?.name || hardwareTransfer.targetDriverId}.</p>
                        {hardwareTransfer.backupPath && <p>Backup: {hardwareTransfer.backupPath}</p>}
                        {transferMissingPorts.length > 0 && <p>The new driver has no {transferMissingPorts.join(', ')}.</p>}
                        {engine?.physicalDriverId === hardwareTransfer.targetDriverId ?
                            transferTarget?.capabilitiesKnown && !transferMissingPorts.length
                                ? <button type="button" disabled={configurationLocked} onClick={() => retryHardwareTransfer()}>Restore connections on the new driver</button>
                                : <button type="button" disabled={configurationLocked} onClick={() => retryHardwareTransfer(true)}>Keep this driver and archive the old connections</button> :
                            <p>Open the target driver to discover its ports, then restore these connections.</p>}
                        {hardwareTransfer.backupPath && <>
                            <button type="button" disabled={configurationLocked} onClick={() => endHardwareTransfer()}>
                                Keep current setup and end transfer
                            </button>
                            <button type="button" disabled={configurationLocked} onClick={() => endHardwareTransfer(true)}>
                                End transfer and select software clock
                            </button>
                        </>}
                        {hardwareTransfer.previousConfiguration &&
                            <button type="button" disabled={configurationLocked} onClick={restorePreviousPhysicalDriver}>
                                {hardwareTransfer.previousConfiguration.clockSource?.kind === 'software'
                                    ? 'Restore previous software clock and connections' : 'Restore previous driver and connections'}
                            </button>}
                    </div>}

                {activeView === 'configuration' && <div className="workspace-heading"><div><h2>Audio setup</h2><p>Devices and master clock</p></div>
                    {!assistant.stage && <button type="button" disabled={!apiState} ref={assistant.launcher} onClick={assistant.open}>Setup assistant</button>}
                    {setupTab !== 'remote' && <ViewHelp label={'Help with ' + setupTabs[setupTab]} onOpen={() => setHelpTopic(setupTab === 'wasapi' && wasapiTab === 'status' ? 'wasapi-status' : setupTab)} />}</div>}
                {activeView === 'configuration' && <SetupAssistant assistant={assistant} asioDrivers={asioDrivers}
                    selectedAsio={clockKind === 'asio' ? selectedPhysical : null}
                    locked={configurationLocked || !!hardwareTransfer} onWindows={openPrimaryBridge}
                    onAsio={driverId => {
                        if (clockKind !== 'asio' || configuration?.physicalDriverId !== driverId) selectPhysicalDriver(driverId);
                        assistant.setStage('asio');
                        setSetupTab('asio');
                    }}
                    onConfigure={() => assistant.stage === 'windows' ? openPrimaryBridge() : setSetupTab('asio')}
                    ready={!!runningPhysical && !physicalDriverChangePending && !configurationDirty && !hardwareTransfer &&
                        (assistant.stage === 'windows' ? runningWasapiClock && engine.state === 'running'
                            : !runningWasapiClock && ['idle', 'running'].includes(engine.state))}
                    onRouting={() => { assistant.dismiss(); setActiveView('channels'); }} />}
                <div className={activeView === 'configuration' ? 'setup-workspace' : 'routing-content'}>
                {activeView === 'configuration' && <div className="setup-tabs" role="tablist" aria-label="Audio setup categories">
                    {Object.keys(setupTabs).map(id => <button key={id} id={`setup-tab-${id}`} type="button" role="tab"
                        aria-selected={setupTab === id} aria-controls={`setup-${id}`} tabIndex={setupTab === id ? 0 : -1}
                        onClick={() => selectSetupTab(id)} onKeyDown={event => {
                            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                            event.preventDefault();
                            const ids = Object.keys(setupTabs);
                            const index = ids.indexOf(id);
                            const next = event.key === 'Home' ? ids[0] : event.key === 'End' ? ids[ids.length - 1]
                                : ids[(index + (event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
                            selectSetupTab(next); document.getElementById(`setup-tab-${next}`)?.focus();
                        }}>{setupTabs[id]}</button>)}
                </div>}

                {activeView === 'configuration' && <section className="section setup-physical setup-panel" id="setup-clock" role="tabpanel" aria-labelledby="setup-tab-clock" hidden={setupTab !== 'clock'}>
                    <div className="setup-heading"><div><h2>Master audio clock</h2></div>
                        <span className={`setup-state ${physicalSettingsPending ? 'pending' : 'applied'}`}>{physicalSettingsPending ? 'Changes pending' : engine?.physicalDriverId || runningSoftwareClock ? 'Configured' : 'No driver selected'}</span></div>
                    <p className="setup-description">The audio clock also provides the timing reference for MIDI Clock.</p>
                    <div className="clock-settings">
                    <label className="field">Clock source<select aria-label="Clock source" disabled={configurationLocked || !!hardwareTransfer}
                        value={clockKind} onChange={event => selectClockSource(event.target.value)}>
                        <option value="asio">Physical ASIO driver</option>
                        <option value="wasapiShared">Windows playback (WASAPI shared)</option>
                        <option value="wasapiExclusive">Windows playback (WASAPI exclusive)</option>
                        <option value="software">Software clock (application routing)</option>
                    </select></label>
                    {clockSourceChangePending && !incompatiblePhysicalRoutes.length && <button type="button" onClick={keepRunningPhysicalDriver}>Keep running clock</button>}
                    {softwareClock ? <>
                        <label className="field">Software sample rate (Hz)<input aria-label="Software sample rate" type="number" min={rateLimits.minimum} max={rateLimits.maximum} step="1"
                            disabled={configurationLocked} value={configuration.sampleRate ?? ''} onChange={event => updateConfiguration('sampleRate', Number(event.target.value))} /></label>
                        <label className="field">Software quantum (frames)<input aria-label="Software quantum" type="number" min={quantumLimits.minimum} max={quantumLimits.maximum} step="1"
                            disabled={configurationLocked} value={configuration.bufferFrames ?? ''} onChange={event => updateConfiguration('bufferFrames', Number(event.target.value))} /></label>
                        <p className="hint">Routes between ASIO applications run without a physical audio card. Default: 48000 Hz / 256 frames.</p>
                        {invalidSoftwareFormat && <p role="alert">Use an integer rate from {rateLimits.minimum} to {rateLimits.maximum} Hz and quantum from {quantumLimits.minimum} to {quantumLimits.maximum} frames.</p>}
                    </> : wasapiClock ? <>
                        <p className="hint">{selectedPhysical?.name || 'No primary output selected'} <button type="button" onClick={openPrimaryBridge}>Choose Windows output</button></p>
                        <p className="hint">Windows sets the sample rate and block size.
                            {!physicalDriverChangePending && engine?.sampleRate && ` ${engine.sampleRate} Hz / ${engine.bufferFrames} frames.`}
                            {clockKind === 'wasapiExclusive' && ' Exclusive access prevents other applications from playing directly on this output.'}
                        </p>
                    </> : <p className="hint">ASIO master: {selectedPhysical?.name || 'No driver selected'}. <button type="button" onClick={() => setSetupTab('asio')}>Choose ASIO driver</button></p>}
                    {!wasapiClock && configuration?.physicalDriverId && <>
                        <label className="field">Physical sample rate
                            <select disabled={configurationLocked} value={configuration.sampleRate || ''} onChange={event => updateConfiguration('sampleRate', event.target.value ? Number(event.target.value) : null)}>
                                <option value="">Current driver rate</option>
                                {availableRates.map(rate => <option key={rate} value={rate}>{rate} Hz</option>)}
                            </select>
                        </label>
                        <label className="field">Physical buffer size
                            <select disabled={configurationLocked} value={configuration.bufferFrames || ''} onChange={event => updateConfiguration('bufferFrames', event.target.value ? Number(event.target.value) : null)}>
                                <option value="">Driver preferred size</option>
                                {bufferSizes.map(frames => <option key={frames} value={frames}>{frames} frames</option>)}
                            </select>
                        </label>
                        <p className="hint">Physical ports are discovered after these settings are applied.</p>
                    </>}
                    </div>
                    <p className="setup-footnote">Applying a clock change briefly interrupts audio.</p>
                </section>}

                {activeView === 'configuration' && <section className="section setup-profiles setup-panel" id="setup-asio" role="tabpanel" aria-labelledby="setup-tab-asio" hidden={setupTab !== 'asio'}>
                    <h2>ASIO devices</h2>
                    <p className="setup-description">Installed ASIO drivers stay listed when their hardware is disconnected. For routing without a device, select Software clock under Clock.</p>
                    <label className="field">Selected driver<select aria-label="Physical ASIO driver" disabled={configurationLocked || !!hardwareTransfer}
                        value={wasapiClock ? 'primary-bridge' : softwareClock ? 'software' : configuration?.physicalDriverId || ''}
                        onChange={event => event.target.value === 'primary-bridge' ? openPrimaryBridge() : selectPhysicalDriver(event.target.value)}>
                        <option value="">None (engine stopped)</option>
                        {softwareClock && <option value="software" disabled>Software clock</option>}
                        {asioDrivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                        <option value="primary-bridge">TimoxVasio · WASAPI primary bridge</option>
                    </select></label>
                    {!asioDrivers.length && apiState && <div className="notice" role="region" aria-label="Windows audio setup">
                        <strong>No external ASIO driver detected</strong>
                        <p>Choose TimoxVasio · WASAPI primary bridge above. You need a working Windows playback device. No extra ASIO driver is required.</p>
                        <p>For a microphone or an application, right-click the Routing background and choose <strong>Add Windows audio bridge…</strong>.</p>
                        <button type="button" onClick={() => { setActiveView('channels'); refreshBridgeInventory(); }}>Open Routing for WASAPI</button>
                    </div>}
                    {wasapiClock && <p>{selectedPhysical?.name || 'Choose a playback device before applying.'} <button type="button" onClick={openPrimaryBridge}>Configure primary bridge</button></p>}
                    <p className="hint">Set timing and access mode in <button type="button" onClick={() => setSetupTab('clock')}>Clock</button>.</p>
                    <div className="setup-heading"><div><h3>ASIO client channels</h3></div></div>
                    <p className="setup-description">Channels each ASIO application opens by default. A profile applied by hand can impose others.</p>
                    {configuration?.defaultClientChannels && <div className="clock-settings channel-settings">
                        {[['inputs', 'Default ASIO client inputs'], ['outputs', 'Default ASIO client outputs']].map(([field, label]) =>
                            <label className="field" key={field}>{label}<input aria-label={label} type="number" min="1" max="256" step="1"
                                disabled={configurationLocked} value={configuration.defaultClientChannels[field]}
                                onChange={event => updateConfiguration('defaultClientChannels',
                                    { ...configuration.defaultClientChannels, [field]: Number(event.target.value) })} /></label>)}
                        {invalidClientChannels && <p role="alert">Use an integer from 1 to 256 channels.</p>}
                    </div>}
                    <AsioMode state={apiState} refreshState={refreshState} onHelp={setHelpTopic} />
                </section>}

                {activeView === 'configuration' && setupTabs.remote && <section className="section setup-panel" id="setup-remote" role="tabpanel" aria-labelledby="setup-tab-remote" hidden={setupTab !== 'remote'}>
                    <RemoteAccessPanel access={remoteAccess} active={setupTab === 'remote'} />
                </section>}
                {activeView === 'configuration' && <section className="section setup-panel" id="setup-diagnostic" role="tabpanel" aria-labelledby="setup-tab-diagnostic" hidden={setupTab !== 'diagnostic'}>
                    <h2>Driver diagnostic</h2>
                    <p className="setup-description">Current engine · {runningSoftwareClock ? 'Software clock' : runningPhysical?.name || engine?.physicalDriverId || 'No active driver'}</p>
                    {selectedPhysical && !wasapiClock ? <p>Driver to diagnose · {selectedPhysical.name}</p> :
                        <p className="hint">Select a physical driver in ASIO to run driver checks.</p>}
                    <DiagnosticTerminal driverId={wasapiClock ? null : configuration?.physicalDriverId}
                        resetLabel={!(engine?.physicalDriverId || runningSoftwareClock) ? null : runningSoftwareClock ?
                            'Reset software clock' : runningWasapiClock ? 'Reset Windows output' : 'Reset physical driver'}
                        locked={!!engineAction || applying || configurationLocked}
                        manageEngine={manageEngine} />
                </section>}

                {activeView === 'configuration' && apiState && <section className="section setup-panel" id="setup-wasapi" role="tabpanel" aria-labelledby="setup-tab-wasapi" hidden={setupTab !== 'wasapi'} aria-label="Windows audio bridges">
                    <h2>Windows audio</h2>
                    <p className="setup-description">Connect Windows devices or audio playing in Windows applications.</p><SectionTabs id="wasapi" label="Windows audio topics" value={wasapiTab} onChange={setWasapiTab} tabs={[{id:'devices',label:'Devices and applications'},{id:'status',label:'Live status'},{id:'help',label:'Help'}]} />
                    <div className="subtopic-panel" id="wasapi-panel-devices" role="tabpanel" aria-labelledby="wasapi-tab-devices" hidden={wasapiTab !== 'devices'}>
                    {wasapiClock && <section className="clock-settings primary-bridge" aria-label="Primary WASAPI bridge">
                        <h3>Primary WASAPI bridge</h3>
                        <p>Choose your speakers or headphones. The Windows multimedia default is a starting point. HDMI, Bluetooth and virtual outputs may be silent.</p>
                        <label className="field">Windows playback device
                            <select aria-label="Windows playback device" disabled={configurationLocked || !!hardwareTransfer || !windowsOutputs.length || outputTest.phase === 'playing'}
                                value={selectedPhysical?.id || ''} onChange={event => selectPhysicalDriver(event.target.value)}>
                                {!selectedPhysical && <option value="">Select an available output</option>}
                                {windowsOutputs.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                            </select>
                        </label>
                        <UnavailableOutputs devices={apiState.wasapiDevices} />
                        {!windowsOutputs.length ? <p role="alert">No usable playback output. Connect or enable a sound card, test it in Windows and refresh Windows endpoints.</p>
                            : invalidWasapiOutput && <p role="alert">{configuration.physicalDriverId ? 'The saved output is unavailable. Reconnect it or choose another output.' : 'Select an output to create the primary bridge.'}</p>}
                        <p className="hint">{clockKind === 'wasapiExclusive' ? 'Exclusive mode reserves this output. If it is busy, switch to shared mode in Clock.' : 'Shared mode lets other applications use this output.'}</p>
                        {!invalidWasapiOutput && <OutputTest name={selectedPhysical.name} test={outputTest}
                            disabled={configurationLocked || !!hardwareTransfer} />}
                        {!blockOutputApply && (engine?.state === 'running' && !physicalDriverChangePending
                            ? <p role="status">Primary bridge running. Select TimoxVasio in your ASIO app and connect its outputs to this device in Routing.</p>
                            : incompatiblePhysicalRoutes.length ? <p>Choose the output, then use Back up and apply driver configuration above to transfer existing connections.</p>
                            : configurationDirty ? <p>Click Apply configuration to open this output as the master clock. Then connect the application channels in Routing.</p>
                            : <p>Playback is stopped. Use Diagnostic to reset this output.</p>)}
                    </section>}
                    <div className="analysis-actions">
                        <button type="button" disabled={bridgeInventoryBusy || outputTest.phase === 'playing' || !engineClient.supports('getWasapiDevices')} onClick={refreshBridgeInventory}>Refresh Windows endpoints</button>
                    </div>
                    {apiState.wasapiInventoryError && <p role="alert">Windows endpoint discovery: {apiState.wasapiInventoryError}</p>}
                    {assistant.stage === 'windows' && wasapiClock ? <p className="hint">Close the guide to configure additional bridges for microphones and applications.</p> : <>
                    {wasapiClock && <>
                        <h3>Additional bridges</h3>
                        <p className="hint">Use these for microphones, other outputs or application audio. The primary output needs no additional bridge.</p>
                    </>}
                    <div className="analysis-actions">
                        <button type="button" onClick={() => setActiveView('channels')}>Open Routing for Windows audio</button>
                        <button type="button" disabled={configurationLocked || !!hardwareTransfer} onClick={() => setBridgeDialog({ kind: 'add' })}>Create bridge</button>
                    </div>
                    {!(configuration?.wasapiBridges || []).length && <p>{wasapiClock ? 'No additional bridges configured.' : 'No Windows audio bridges configured.'}</p>}
                    {(configuration?.wasapiBridges || []).map(bridge => <article className="application-channel-card" key={bridge.id}>
                        <h3>{bridge.id} · {wasapiBridgeLabel(bridge.kind)}</h3><BridgeStatus compact bridge={bridge} runtime={apiState.wasapiBridges?.find(item => item.id === bridge.id)} devices={apiState.wasapiDevices || []} />
                        <div className="analysis-actions"><button type="button" disabled={configurationLocked || !!hardwareTransfer} onClick={() => editBridge(bridge)}>Configure {bridge.id}</button>
                            <button type="button" disabled={configurationLocked || !!hardwareTransfer} onClick={() => setBridgeDialog({ kind: 'remove', bridge })}>Remove {bridge.id}</button></div>
                    </article>)}
                    <h3 className="inventory-heading">Available devices</h3>
                    <WasapiDeviceTree devices={apiState.wasapiDevices || []} bridges={configuration?.wasapiBridges || []} disabled={configurationLocked || !!hardwareTransfer}
                        onAdd={(device, kind) => {
                            let number = 1;
                            const ids = new Set((configuration?.wasapiBridges || []).map(bridge => bridge.id));
                            while (ids.has(`${kind}_${number}`)) number++;
                            setBridgeDialog({ kind: 'add', bridge: { id: `${kind}_${number}`, kind, endpointId: device.id,
                                enabled: device.state === 1, bufferDuration100ns: 0 } });
                        }} />
                    {apiState.capabilities?.wasapiProcessLoopback === true
                        ? <WasapiProcessList processes={apiState.windowsAudioApplications || []} bridges={configuration?.wasapiBridges || []}
                            busy={processInventoryBusy} disabled={configurationLocked || !!hardwareTransfer} error={processInventoryError}
                            onRefresh={refreshWasapiProcesses} onAdd={process => {
                                let number = 1;
                                const ids = new Set((configuration?.wasapiBridges || []).map(bridge => bridge.id));
                                while (ids.has(`app_${number}`)) number++;
                                setBridgeDialog({ kind: 'add', bridge: { id: `app_${number}`, kind: 'processLoopback', enabled: true,
                                    processName: process.processName, bufferDuration100ns: 0 } });
                            }} />
                        : <div className="notice" role="status"><strong>Process copies are unavailable in the connected engine.</strong> This engine does not advertise Windows process-copy support. Save audio work, stop the older engine, then reopen this application to start its bundled engine.</div>}
                    </>}
                    </div>
                    <div className="subtopic-panel" id="wasapi-panel-status" role="tabpanel" aria-labelledby="wasapi-tab-status" hidden={wasapiTab !== 'status'}>
                        <div className="section-heading"><h3>Stream monitoring</h3><ContextHelp topic="wasapi-status" onOpen={setHelpTopic} label="Read the stream counters" /></div>
                        {!(configuration?.wasapiBridges || []).length && <p>{wasapiClock ? 'No additional bridges configured. Check the primary output in Devices and applications.' : 'No bridges configured. Add a device in Devices and applications.'}</p>}
                        {(configuration?.wasapiBridges || []).map(bridge => <article className="bridge-status-card" key={bridge.id}><h3>{bridge.id}</h3><BridgeStatus bridge={bridge} runtime={apiState.wasapiBridges?.find(item => item.id === bridge.id)} devices={apiState.wasapiDevices || []} onHelp={setHelpTopic} /></article>)}
                    </div>
                    <div className="subtopic-panel topic-help" id="wasapi-panel-help" role="tabpanel" aria-labelledby="wasapi-tab-help" hidden={wasapiTab !== 'help'}><AudioHelpContent topic="wasapi" /></div>
                </section>}
                {activeView === 'channels' && (apiState?.pendingProfileApplications || []).map(pending =>
                    <p className="notice" role="status" key={pending.profileId}>Profile {pending.profileId}: waiting for reset by the application · {pending.nodes.map(node =>
                        `${node.nodeId} (PID ${node.pid}: ${node.inputChannels} in / ${node.outputChannels} out)`).join(', ')} · {pending.connectionCount} connections</p>)}
                {activeView === 'channels' && <section className="section routing-workspace-section">
                    <RoutingPatchbay initialPair={linkPair} pwarClient={pwarClient} routingCapabilities={routingCapabilities} endpointIndex={endpointIndex} sourceGroups={patchbayGroups.sources}
                        destinationGroups={patchbayGroups.destinations} routes={displayedRoutes}
                        connectionPoints={apiState?.connectionPoints} routeHealth={apiState?.routeHealth || []}
                        nodeHealth={apiState?.nodeHealth || []} graphLoops={apiState?.graphLoops || []}
                        contestedConnections={apiState?.contestedConnections || []}
                        onSaveProfile={() => setProfileDialog({ kind: 'save' })}
                        onLoadProfile={() => setProfileDialog({ kind: 'catalog' })}
                        clientRoutings={apiState?.clientRoutings || []}
                        testSignal={apiState?.testSignal}
                        onAddSignalGenerator={() => setSignalGeneratorAdded(true)}
                        onStartTestSignal={() => setTestSignal(true)}
                        onStopTestSignal={() => setTestSignal(false)}
                        confirmedRoutes={confirmedRoutes} activeRoutes={apiState?.routes || []}
                        meters={meters} onAddRoutes={addRoutes} onToggleRoute={toggleRoute} onRemoveRoutes={removeRoutes} onReconnectRoute={reconnectRoute} selectedRouteId={selectedRouteId}
                        routeVisuals={routeVisuals} onChangeRouteVisual={updateRouteVisual}
                        onBulkChangeRouteVisuals={updateManyRouteVisuals}
                        onSelectRoute={setSelectedRouteId} onEditRoute={editRoute}
                        onCreateConnection={groupIds => setRoutingDialog({ kind: 'add', groupIds })}
                        onShowProcessDetail={pid => setRoutingDialog({ kind: 'process', pid })}
                        onConfigureClientChannels={(pid, processStart) => setProfileDialog({ kind: 'channels',
                            client: virtualDriver.clients.find(client => client.pid === pid && client.processStart === processStart) })}
                        onShowClientPerformance={engineClient.remote ? undefined : (driverId, pid) => {
                            setPerformanceClient({ driverId, pid });
                            setPerformanceTab('applications');
                            setActiveView('performance');
                        }}
                        onCreateBridge={() => setBridgeDialog({ kind: 'add' })}
                        onShowNativeAudio={() => setNativeDialogOpen(true)}
                        onConfigurePwar={engineClient.pwarModuleInstalled ? () => setPwarDialogOpen(true) : undefined}
                        onEditBridge={id => editBridge(configuration.wasapiBridges.find(item => item.id === id))}
                        onRemoveBridge={id => setBridgeDialog({ kind: 'remove', bridge: configuration.wasapiBridges.find(item => item.id === id) })}
                        isConnectionAllowed={bridgeConnectionAllowed}
                        disabled={configurationLocked}
                        configurationNotice={!canEdit ? 'Read only' : hardwareTransfer ? 'Connection transfer needs attention — use the recovery options above.' :
                            incompatiblePhysicalRoutes.length ? 'Driver change blocked — resolve the old hardware connections above.' : undefined}
                        />
                </section>}
                {activeView === 'channels' && routingDialog && createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget) setRoutingDialog(null);
                }}><div className="routing-dialog" role="dialog" aria-modal="true" aria-label={routingDialog.kind === 'add' ? 'Add a connection' : 'Process and channel detail'}>
                    <div className="routing-dialog-heading"><h2>{routingDialog.kind === 'add' ? 'Add a connection' : 'Process and channel detail'}</h2>
                        <button type="button" onClick={() => setRoutingDialog(null)}>Close</button></div>
                    {routingDialog.kind === 'add' ? <QuickRouting routingCapabilities={routingCapabilities} sourceGroups={patchbayGroups.sources}
                        destinationGroups={patchbayGroups.destinations} routes={displayedRoutes}
                        onAddRoutes={addRoutes}
                        isConnectionAllowed={(sourceId, destinationId) => pointAvailable(sourceId) && pointAvailable(destinationId) &&
                            bridgeConnectionAllowed(sourceId, destinationId)}
                        preferredGroupIds={routingDialog.groupIds || []}
                        disabled={configurationLocked} /> : <>
                    <p className="hint">“Open” shows channels advertised by the application. “Routed” shows channels connected in the displayed configuration. Open channels are not routed automatically.</p>
                    {applicationChannelSummaries.filter(client => routingDialog.pid == null || client.pid === routingDialog.pid).length === 0 ? <p className="hint">No application channels are currently open.</p> :
                        <div className="application-channel-list">
                            {applicationChannelSummaries.filter(client => routingDialog.pid == null || client.pid === routingDialog.pid).map(client => <article className="application-channel-card" key={client.pid}>
                                <h3>{client.processName}</h3>
                                <div className="application-channel-directions">
                                    <div><strong>Inputs</strong><span>{client.inputChannels.length} open</span><span>{client.routedInputCount} routed</span></div>
                                    <div><strong>Outputs</strong><span>{client.outputChannels.length} open</span><span>{client.routedOutputCount} routed</span></div>
                                </div>
                                {(client.inputMeterEndpoints.length + client.outputMeterEndpoints.length) > 0 && <div className="active-channel-meters" role="region" tabIndex="0" aria-label={`Active levels for ${client.processName}`}>
                                    {[...client.inputMeterEndpoints, ...client.outputMeterEndpoints].map(endpoint => <ChannelMeter key={endpoint.id} endpoint={endpoint} meter={meters[endpoint.id]} />)}
                                </div>}
                            </article>)}
                        </div>}
                    </>}
                </div></div>, document.body)}

                {activeView === 'channels' && profileDialog?.kind === 'channels' && profileDialog.client && <ClientChannelsDialog
                    client={profileDialog.client} revision={apiState?.configurationRevision}
                    saveProfile={engineClient.saveProfile} applyProfile={engineClient.applyProfile}
                    onClose={() => setProfileDialog(null)} />}
                {activeView === 'channels' && profileDialog?.kind === 'catalog' && <ProfileCatalogDialog
                    listProfiles={engineClient.listProfiles} deleteProfile={engineClient.deleteProfile}
                    onLoad={profile => setProfileDialog({ kind: 'apply', profile })} onClose={() => setProfileDialog(null)} />}
                {activeView === 'channels' && profileDialog?.kind === 'save' && <ProfileSaveDialog
                    candidates={graphProfileCandidates({ clients: virtualDriver?.clients || [],
                        physicalDriver: softwareClock ? null : physicalDrivers.find(driver => driver.id === engine?.physicalDriverId),
                        routes: apiState ? configurationFromState(apiState).routes : [] })}
                    saveProfile={engineClient.saveProfile} onClose={() => setProfileDialog(null)} />}
                {activeView === 'channels' && profileDialog?.kind === 'apply' && <ProfileApplyDialog profile={profileDialog.profile}
                    clients={virtualDriver?.clients || []} physicalDrivers={physicalDrivers} revision={apiState?.configurationRevision}
                    applyProfile={request => engineClient.applyProfile(profileDialog.profile.id, request)}
                    onClose={() => setProfileDialog(null)} />}

                {activeView === 'channels' && pwarDialogOpen && <PwarDialog
                    connected={!connectionError} locked={configurationLocked || !!hardwareTransfer}
                    onClose={() => setPwarDialogOpen(false)} />}
                {activeView === 'channels' && nativeDialogOpen && <NativeAudioDialog status={apiState?.nativeAudio}
                    connected={!connectionError} onClose={() => setNativeDialogOpen(false)}
                    cardClient={engineClient.supports('getVirtualSoundCard') ? virtualSoundCardClient : undefined} />}
                {bridgeDialog && <BridgeDialog key={`${bridgeDialog.kind}:${bridgeDialog.bridge?.id || ''}`} dialog={bridgeDialog}
                    bridges={configuration?.wasapiBridges || []} routes={configuration?.routes || []}
                    devices={apiState?.wasapiDevices || []} endpointIndex={endpointIndex} runtime={apiState?.wasapiBridges?.find(item => item.id === bridgeDialog.bridge?.id)}
                    processes={apiState?.windowsAudioApplications || []} runningNames={apiState?.runningExecutableNames} processInventoryBusy={processInventoryBusy}
                    processLoopbackSupported={apiState?.capabilities?.wasapiProcessLoopback === true}
                    processInventoryError={processInventoryError} onRefreshProcesses={refreshWasapiProcesses}
                    inventoryError={apiState?.wasapiInventoryError} onHelp={setHelpTopic} disabled={configurationLocked || !!hardwareTransfer}
                    onClose={() => setBridgeDialog(null)} onSave={bridge => {
                        updateRouting(current => ({ ...current, wasapiBridges: [...(current.wasapiBridges || []).filter(item => item.id !== bridge.id), bridge] }));
                        setBridgeDialog(null);
                    }} onRemove={id => {
                        updateRouting(current => ({ ...current, wasapiBridges: current.wasapiBridges.filter(item => item.id !== id),
                            routes: current.routes.filter(route => ![route.sourceEndpointId, route.destinationEndpointId].some(endpoint => describeEndpoint(endpoint, endpointIndex).bridgeId === id)) }));
                        setBridgeDialog(null);
                    }} />}
                {activeView === 'configuration' && <div className="analysis-actions setup-footer">{configurationDirty && <>
                    <button className="apply-configuration" onClick={applyConfigurationDraft}
                        disabled={!apiState || !configuration || configurationLocked || !!hardwareTransfer || invalidSoftwareFormat || blockOutputApply || invalidClientChannels || incompatiblePhysicalRoutes.length > 0}>Apply configuration</button>
                    <button type="button" className="discard-draft" onClick={discardDraft}
                        disabled={configurationLocked || !!hardwareTransfer}>Discard pending edits</button>
                </>}
                    <span role="status">{configurationDirty ? 'Changes pending' : 'Configuration applied'}</span></div>}
                </div>
            </main>}
            {helpTopic && <AudioHelpDialog topic={helpTopic} onClose={() => setHelpTopic(null)} />}
        </div>
    );
}

function wasapiBridgeLabel(kind) {
    return ({ capture: 'Windows input', render: 'Timox to Windows output', endpointLoopback: 'Output mix copy', processLoopback: 'Process copy' })[kind] || kind;
}

function BridgeStatus({ bridge, runtime, devices, compact = false, onHelp }) {
    const processLoopback = bridge.kind === 'processLoopback';
    const processName = processLoopback ? bridge.processName || (bridge.processImagePath || '').split(/[\\/]/).pop() : '';
    const matchedPids = runtime?.matchedProcessIds || (bridge.processId ? [bridge.processId] : []);
    const device = devices.find(item => item.id === (runtime?.effectiveInfo?.endpointId || bridge.endpointId));
    const format = runtime?.effectiveInfo?.format;
    const health = runtime?.health;
    return <div className={compact ? 'bridge-summary' : 'bridge-live-status'}>
        <p>{processLoopback ? `Process group · ${processName} · ${matchedPids.length} captured process tree${matchedPids.length === 1 ? '' : 's'}` : device?.name || bridge.endpointId || ('Windows default: ' + bridge.defaultRole)}</p>
        <div className="bridge-state-line"><span>Requested audio: {bridge.enabled === false ? 'disabled' : 'enabled'}</span><span>Stream: {runtime?.state || 'status unavailable'}</span></div>
        {device?.error && <p role="alert">{device.error}</p>}
        {!compact && <>
            <div className="section-heading"><h4>Live measurements</h4>{onHelp && <ContextHelp topic="wasapi-status" onOpen={onHelp} label="What do these stream counters mean?" />}</div>
            {format && <p className="setup-description">{format.sampleRate} Hz · {format.channels} channels · {format.encoding} {format.validBits}/{format.containerBits} bits</p>}
            {health ? <dl className="bridge-metrics">
                <div><dt>Frames currently queued</dt><dd>{health.bufferedFrames ?? '—'} <small>graph frames</small></dd></div>
                <div><dt>Frames rejected</dt><dd>{health.rejectedFrames ?? '—'} <small>graph frames</small></dd></div>
                <div><dt>Frames replaced with silence</dt><dd>{health.silencedFrames ?? '—'} <small>graph frames</small></dd></div>
                {health.controlBacklogUpdates != null && <div><dt>Control backlog observations</dt><dd>{health.controlBacklogUpdates}</dd></div>}
            </dl> : <p className="hint">No stream measurements available.</p>}
            {health?.error ? <p role="alert">Stream error: {health.error}</p> : null}
            {health?.mmcssError ? <p role="alert">Scheduling error: {health.mmcssError}</p> : null}
            {health?.primingTimedOut && <p role="status">Priming timed out</p>}
            {processLoopback && <details className="bridge-technical"><summary>Process group</summary><code>{processName} · PIDs: {matchedPids.join(', ') || 'no live matching process'}</code></details>}
            {!processLoopback && runtime?.effectiveInfo?.endpointId && <details className="bridge-technical"><summary>Device identifier</summary><code>{runtime.effectiveInfo.endpointId}</code></details>}
        </>}
    </div>;
}

function BridgeDialog({ dialog, bridges, routes, devices, endpointIndex, runtime, processes, runningNames, processInventoryBusy, processLoopbackSupported, processInventoryError, onRefreshProcesses, inventoryError, disabled, onClose, onSave, onRemove, onHelp }) {
    const [draft, setDraft] = useState(() => {
        const bridge = dialog.bridge || {};
        return { id: '', kind: 'capture', enabled: true, bufferDuration100ns: 0, endpointId: '', ...bridge,
            processName: bridge.processName || (bridge.processImagePath || '').split(/[\\/]/).pop() };
    });
    const [selection, setSelection] = useState(dialog.bridge?.defaultRole ? 'default' : 'endpoint');
    const dialogRef = useRef(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    useEffect(() => {
        const previous = document.activeElement;
        dialogRef.current?.querySelector('input,button')?.focus();
        const keydown = event => {
            if (event.key === 'Escape') closeRef.current();
            if (event.key !== 'Tab') return;
            const controls = [...dialogRef.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        };
        document.addEventListener('keydown', keydown);
        return () => { document.removeEventListener('keydown', keydown); previous?.focus(); };
    }, []);
    const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
    const choices = devices.filter(item => item.flow === (draft.kind === 'capture' ? 'capture' : 'render'));
    const selected = choices.find(item => item.id === draft.endpointId);
    const usedRoutes = routes.filter(route => [route.sourceEndpointId, route.destinationEndpointId].some(id => describeEndpoint(id, endpointIndex).bridgeId === draft.id));
    const processLoopback = draft.kind === 'processLoopback';
    const groups = processInventoryBusy ? [] : processGroups(processInventoryError ? [] : processes, runningNames);
    const selectedGroup = groups.find(group => group.processName.toLowerCase() === draft.processName?.toLowerCase());
    const modeLocked = dialog.kind !== 'add' && usedRoutes.length > 0;
    const canUseProcessLoopback = processLoopbackSupported || dialog.bridge?.kind === 'processLoopback';
    const deviceModes = [
        { id: 'capture', title: 'Windows input → Timox', description: 'Microphone or line input enters the graph. Shared: other apps keep using it, so this is already a copy.', icon: 'input' },
        { id: 'endpointLoopback', title: 'Copy Windows output → Timox', description: 'Duplicate all shared playback from one output.', icon: 'copy' },
        { id: 'render', title: 'Timox → Windows output', description: 'Send graph audio to a Windows playback device.', icon: 'output' }
    ];
    const selectKind = kind => setDraft(current => ({ ...current, kind, endpointId: '',
        ...(kind === 'processLoopback' ? {} : { processId: undefined, processCreationTime: undefined, processImagePath: undefined, processName: undefined }) }));
    const valid = /^[A-Za-z0-9_-]{1,128}$/.test(draft.id) &&
        (dialog.kind !== 'add' || (bridges.length < 32 && !bridges.some(item => item.id === draft.id))) &&
        Number.isInteger(draft.bufferDuration100ns) && draft.bufferDuration100ns >= 0 && draft.bufferDuration100ns <= 10000000 &&
        (processLoopback ? typeof draft.processName === 'string' && /^[^\\/]{1,260}$/.test(draft.processName)
            : selection === 'default' || (!!draft.endpointId && (!draft.enabled || selected?.state === 1)));
    const save = () => {
        if (!valid || disabled) return;
        const { endpointId, defaultRole, processId, processCreationTime, processImagePath, processName, ...common } = draft;
        onSave({ ...common, ...(processLoopback ? { processName } : selection === 'default' ? { defaultRole: defaultRole || 'console' } : { endpointId }) });
    };
    return createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
        <div className="routing-dialog" role="dialog" aria-modal="true" aria-label={dialog.kind === 'remove' ? 'Remove Windows audio bridge' : 'Configure Windows audio bridge'} ref={dialogRef}>
            <div className="routing-dialog-heading"><h2>{dialog.kind === 'remove' ? 'Remove Windows audio bridge' : 'Windows audio bridge'}</h2><button type="button" onClick={onClose}>Close</button></div>
            {dialog.kind === 'remove' ? <><p>Remove {draft.id} and {usedRoutes.length} saved connection{usedRoutes.length === 1 ? '' : 's'}?</p>
                <p>Keep the bridge and its connections to switch it back on later in Audio setup → WASAPI.</p>
                <button type="button" disabled={disabled || (!draft.enabled && !valid)}
                    onClick={() => onSave({ ...dialog.bridge, enabled: !draft.enabled })}>
                    {draft.enabled ? 'Disable and keep connections' : 'Enable and keep connections'}
                </button>
                <button type="button" disabled={disabled} onClick={() => onRemove(draft.id)}>Remove bridge and its connections</button></> : <>
                <label className="field">Bridge ID<input aria-label="Bridge ID" maxLength="128" disabled={disabled || dialog.kind !== 'add'} value={draft.id} onChange={event => set('id', event.target.value)} /></label>
                <p className="hint">Use letters, digits, underscores or hyphens. The ID stays fixed so saved channel connections remain stable.</p>
                <div className="field-help-heading"><span>Choose a scope</span><ContextHelp topic="wasapi-mode" onOpen={onHelp} label="How do the bridge scopes differ?" /></div>
                <fieldset className="wasapi-mode-picker" disabled={disabled || modeLocked} aria-label="Bridge scope">
                    <legend className="sr-only">Select a device scope or process copy</legend>
                    <div className="wasapi-scope-options">
                        <label className={`wasapi-scope-option${!processLoopback ? ' selected' : ''}`}>
                            <input type="radio" name="wasapi-bridge-scope" checked={!processLoopback} onChange={() => selectKind('capture')} />
                            <AudioFlowIcon kind="device" /><span><strong>Windows device</strong><small>Choose an input, copy an output, or send Timox audio to it.</small></span>
                        </label>
                        {canUseProcessLoopback && <label className={`wasapi-scope-option${processLoopback ? ' selected' : ''}`}>
                            <input type="radio" name="wasapi-bridge-scope" checked={processLoopback} onChange={() => { selectKind('processLoopback'); onRefreshProcesses(); }} />
                            <AudioFlowIcon kind="copy" /><span><strong>Process copy → Timox</strong><small>Duplicate rendered audio from one process and its children. Microphone input is not copied.</small></span>
                        </label>}
                    </div>
                </fieldset>
                {!processLoopback && <fieldset className="wasapi-mode-picker wasapi-device-mode-picker" disabled={disabled || modeLocked} aria-label="Windows device operation">
                    <legend>What should Timox do with this device?</legend>
                    <div className="wasapi-mode-options">{deviceModes.map(mode =>
                        <label key={mode.id} className={`wasapi-mode-option${draft.kind === mode.id ? ' selected' : ''}`}>
                            <input type="radio" name="wasapi-device-mode" value={mode.id} checked={draft.kind === mode.id}
                                onChange={() => selectKind(mode.id)} />
                            <AudioFlowIcon kind={mode.icon} /><span><strong>{mode.title}</strong><small>{mode.description}</small></span>
                        </label>
                    )}</div>
                </fieldset>}
                {!canUseProcessLoopback && !processLoopback && <p className="hint">Process copies are unavailable in the connected engine version.</p>}
                {usedRoutes.length > 0 && <p className="hint">Scope and device operation are fixed while this bridge has saved connections. Disabling the bridge keeps those connections.</p>}
                {processLoopback ? <div className="wasapi-process-identity">
                    <div className="field-help-heading"><span>Executable group</span><ContextHelp topic="wasapi-process" onOpen={onHelp} label="What audio does this copy include?" /></div>
                    <label className="field"><span className="sr-only">Executable group</span><select aria-label="Executable group" disabled={disabled || processInventoryBusy}
                        value={selectedGroup?.processName || draft.processName || ''}
                        onChange={event => setDraft(current => ({ ...current, processName: event.target.value, processId: undefined,
                            processCreationTime: undefined, processImagePath: undefined, enabled: event.target.value ? true : current.enabled }))}>
                        <option value="">{processInventoryBusy ? 'Scanning…' : 'Select a running application'}</option>
                        {draft.processName && !selectedGroup && <option value={draft.processName}>{draft.processName} (saved selection)</option>}
                        {['Active', 'Inactive', 'Running'].map(label => {
                            const entries = groups.filter(group => sessionLabel(group).startsWith(label));
                            return entries.length > 0 && <optgroup key={label} label={label === 'Running' ? 'Other running applications' : label + ' audio sessions'}>
                                {entries.map(group => <option key={group.processName} value={group.processName}>
                                    {group.processName} · {sessionLabel(group)}
                                </option>)}
                            </optgroup>;
                        })}
                    </select></label>
                    <div className="analysis-actions"><button type="button" disabled={disabled || processInventoryBusy || !onRefreshProcesses}
                        onClick={onRefreshProcesses}>{processInventoryBusy ? 'Scanning…' : 'Refresh applications'}</button>
                        {processInventoryError && <p role="alert">{processInventoryError}</p>}</div>
                    {selectedGroup && <p>{sessionLabel(selectedGroup)} · {selectedGroup.instances.length} session process(es) {selectedGroup.renderEndpoints.join(', ')}</p>}
                    <p className="hint">A running application can be selected before playback. Windows only reports audio sessions it has already opened.</p>
                    <p className="hint">Timox keeps one graph source for this executable name, captures every matching live process-tree root and follows later restarts. Original playback continues independently. ASIO and WASAPI-exclusive output cannot be copied.</p>
                    <p className="hint">Save this bridge to the draft, then apply the audio configuration. The new source appears in Routing. Sending it to the same output as the original may play the audio twice.</p></div> : <>
                <div className="field-help-heading"><span>Device selection</span><ContextHelp topic="wasapi-endpoint" onOpen={onHelp} label="Fixed device or Windows default?" /></div>
                <label className="field"><span className="sr-only">Endpoint selection</span><select aria-label="Bridge selection" disabled={disabled} value={selection} onChange={event => setSelection(event.target.value)}>
                    <option value="endpoint">Always use this device</option><option value="default">Follow the Windows default</option></select></label>
                {selection === 'default' ? <label className="field">Role<select aria-label="Default endpoint role" disabled={disabled} value={draft.defaultRole || 'console'} onChange={event => set('defaultRole', event.target.value)}>
                    <option value="console">Console</option><option value="multimedia">Multimedia</option><option value="communications">Communications</option></select></label> :
                    <div className="field"><span>{draft.kind === 'endpointLoopback' ? 'Windows output to copy' : draft.kind === 'capture' ? 'Windows input device' : 'Windows output device'}</span><span className="hint">Choose an endpoint under its physical device.</span>
                        <WasapiEndpointPicker devices={devices} selectableFlow={draft.kind === 'capture' ? 'capture' : 'render'} selectedId={draft.endpointId} disabled={disabled} onSelect={endpointId => {
                            const endpoint = choices.find(item => item.id === endpointId);
                            setDraft(current => ({ ...current, endpointId, enabled: endpoint?.state === 1 ? current.enabled : false }));
                        }} />
                    </div>}
                {selected?.error && <p role="alert">{selected.error}</p>}
                {inventoryError && <p role="alert">Windows endpoint discovery: {inventoryError}</p>}
                <label className="bridge-enabled-field"><input type="checkbox" aria-label="Bridge enabled" disabled={disabled} checked={draft.enabled} onChange={event => set('enabled', event.target.checked)} /> Enabled</label>
                {selection === 'endpoint' && draft.endpointId && selected?.state !== 1 && <p role={draft.enabled ? 'alert' : 'status'}>
                    {draft.enabled ? 'This endpoint is unavailable. Turn off Enabled to save it offline.' : 'Unavailable — audio disabled. You can save this endpoint offline and enable it when it becomes available.'}
                </p>}
                </>}
                <div className="field-help-heading"><span>Requested buffer duration</span><ContextHelp topic="wasapi-buffer" onOpen={onHelp} label="How to choose the buffer duration" /></div>
                <label className="field"><span>Milliseconds · 0 uses the Windows default</span><input aria-label="Bridge buffer duration (ms)" type="number" min="0" max="1000" step="0.0001" disabled={disabled} value={draft.bufferDuration100ns / 10000} onChange={event => set('bufferDuration100ns', Math.round(Number(event.target.value) * 10000))} /></label>
                {runtime && <details className="bridge-runtime-disclosure"><summary>View current stream status (read-only)</summary><BridgeStatus bridge={dialog.bridge} runtime={runtime} devices={devices} onHelp={onHelp} /></details>}

                {!valid && <p role="status">Choose a valid audio source, a unique ID, and a duration between 0 and 1000 ms.</p>}
                <button type="button" disabled={disabled || !valid} onClick={save}>Save bridge</button>
            </>}
        </div></div>, document.body);
}



const engineStateLabels = {
    idle: 'Engine idle · starts when an application or PWAR uses TimoxVasio',
    running: 'Engine running',
    reconfiguring: 'Engine reconfiguring',
    stopped: 'Engine stopped (engine.stop)',
    error: 'Engine error'
};
const engineStateLabel = state => engineStateLabels[state] || `Engine: ${state || 'pending'}`;

const virtualSoundCardClient = {
    get: () => engineClient.getVirtualSoundCard(),
    subscribe: listener => engineClient.supports('subscribeEvents')
        ? engineClient.subscribeEvents(message => { if (message.event === 'virtualSoundCard.changed') listener(message.payload); })
        : () => {},
    setEnabled: enabled => engineClient.setVirtualSoundCardEnabled(enabled)
};

export default function AppWithEngine() {
    return <EngineClientProvider applicationProductName={applicationProductName}><App /></EngineClientProvider>;
}
