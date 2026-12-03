import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './App.css';
import './ProfessionalTheme.css';
import './Workspace.css';
import './RoutingPalette.css';
import './DarkTheme.css';
import AppThemeToggle, { useAppTheme } from './AppThemeToggle';
import AudioHelpDialog, { AudioHelpContent } from './AudioHelpDialog';
import ContextHelp from './ContextHelp';
import SectionTabs from './SectionTabs';
import Ssl12Workspace from './Ssl12Workspace';
import RoutingPatchbay, { TEST_SIGNAL_SOURCE_ID } from './RoutingPatchbay';
import NativeAudioDialog from './NativeAudioDialog';
import PwarDialog from './PwarDialog';
import WasapiDeviceTree from './WasapiDeviceTree';
import WasapiProcessList from './WasapiProcessList';
import WasapiEndpointPicker from './WasapiEndpointPicker';
import AudioFlowIcon from './AudioFlowIcon';
import QuickRouting from './QuickRouting';
import BufferTimingDiagram from './BufferTimingDiagram';
import AnalysisTimeline, { LineChart } from './AnalysisTimeline';
import { clientCounterRates } from './client-counter-rates';
import AudioRecordingPanel from './AudioRecordingPanel';
import { readHardwareTransfer, routesForOtherDrivers, saveHardwareTransfer, transferRoutesToDriver } from './hardware-transfer';
import { readRouteVisuals, routeVisualKey, saveRouteVisuals } from './route-visuals';
import { transferProcessConnections } from './process-connection-transfer';
import releaseInfo from './release-info';
const { configurationFromState, deviceTopologyKey, mergeClientObservations } = require('./api-contract');
const { mergeConfigurationDraft } = require('./configuration-merge');
const openApiDocument = require('./openapi-spec.generated');
const applicationProductName = process.env.REACT_APP_PRODUCT_NAME || 'TimoxVasio';
const migrationLogKey = 'timoxvasio.connection-migrations.v1';
const readMigrationLog = () => {
    try { return JSON.parse(window.localStorage.getItem(migrationLogKey)) || []; }
    catch { return []; }
};

function App() {
    const { darkMode, toggleTheme } = useAppTheme();
    useEffect(() => { document.title = applicationProductName; }, []);
    const [connectionError, setConnectionError] = useState('Connecting to engine…');
    const [apiState, setApiState] = useState(null);
    const connectionGeneration = useRef(0);
    const [configuration, setConfiguration] = useState(null);
    const [engine, setEngine] = useState(null);
    const softwareClock = configuration?.clockSource?.kind === 'software';
    const runningSoftwareClock = engine?.clockSource?.kind === 'software';
    const invalidSoftwareFormat = softwareClock && (!Number.isInteger(configuration.sampleRate) ||
        configuration.sampleRate < 8000 || configuration.sampleRate > 384000 ||
        !Number.isInteger(configuration.bufferFrames) || configuration.bufferFrames < 16 || configuration.bufferFrames > 8192);
    const [applicationProfiles, setApplicationProfiles] = useState(null);
    const [confirmedProfiles, setConfirmedProfiles] = useState([]);
    const [shownProfileNames, setShownProfileNames] = useState(() => new Set());
    const [profilesLoading, setProfilesLoading] = useState(true);
    const [profilesSaving, setProfilesSaving] = useState(false);
    const [profilesError, setProfilesError] = useState('');
    const [profilesNotice, setProfilesNotice] = useState('');
    const [notice, setNotice] = useState('');
    const [applying, setApplying] = useState(false);
    const [selectedRouteId, setSelectedRouteId] = useState(null);
    const [routingDialog, setRoutingDialog] = useState(null);
    const [signalGeneratorAdded, setSignalGeneratorAdded] = useState(false);
    const [profileCatalogOpen, setProfileCatalogOpen] = useState(false);
    const [bridgeDialog, setBridgeDialog] = useState(null);
    const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
    const [pwarDialogOpen, setPwarDialogOpen] = useState(false);
    const [bridgeInventoryBusy, setBridgeInventoryBusy] = useState(false);
    const [processInventoryBusy, setProcessInventoryBusy] = useState(false);
    const [processInventoryError, setProcessInventoryError] = useState('');
    const [migrationLog, setMigrationLog] = useState(readMigrationLog);
    const pendingMigrations = useRef([]);
    const [routeVisuals, setRouteVisuals] = useState(readRouteVisuals);
    const [hardwareTransfer, setHardwareTransfer] = useState(readHardwareTransfer);
    const [activeView, setActiveView] = useState('configuration');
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
    const [diagnostics, setDiagnostics] = useState({ level: 'info', entries: [] });
    const [diagnosticsError, setDiagnosticsError] = useState('');
    const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
    const [engineAction, setEngineAction] = useState('');
    const [rawMeters, setMeters] = useState({});
    const meters = useMemo(() => {
        const unavailable = (apiState?.virtualDrivers || []).flatMap(driver => (driver.clients || [])
            .filter(client => client.activity?.available === false || client.activity?.successfulExchangeCount === 0 ||
                ['initialized', 'buffers-ready', 'stopped', 'detached'].includes(client.activity?.state))
            .map(client => `virtual:${driver.id}:${client.pid}:output:`));
        return Object.fromEntries(Object.entries(rawMeters).map(([id, meter]) => [id,
            unavailable.some(prefix => id.startsWith(prefix))
                ? { ...meter, peakDbfs: null, shortTermLufs: null, displayPeakDbfs: null } : meter]));
    }, [rawMeters, apiState?.virtualDrivers]);
    const [transportHistory, setTransportHistory] = useState([]);
    const [performanceHistory, setPerformanceHistory] = useState([]);
    const [selectedStereoPairId, setSelectedStereoPairId] = useState('');
    const [correlation, setCorrelation] = useState({ state: 'stopped', correlation: null });
    const [correlationHistory, setCorrelationHistory] = useState([]);
    const [apiEvents, setApiEvents] = useState([]);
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
    const metersRef = useRef({});
    const deviceTopologyRef = useRef(null);
    const lastConfirmedConfiguration = useRef(null);
    const draftBaseConfiguration = useRef(null);

    useEffect(() => {
        if (Object.keys(rawMeters).some(id => rawMeters[id].peakDbfs !== meters[id].peakDbfs ||
            rawMeters[id].shortTermLufs !== meters[id].shortTermLufs || rawMeters[id].displayPeakDbfs !== meters[id].displayPeakDbfs)) {
            metersRef.current = { ...meters };
            setMeters(meters);
        }
    }, [rawMeters, meters]);

    useEffect(() => { saveRouteVisuals(routeVisuals); }, [routeVisuals]);
    useEffect(() => { saveHardwareTransfer(hardwareTransfer); }, [hardwareTransfer]);
    useEffect(() => {
        try { window.localStorage.setItem(migrationLogKey, JSON.stringify(migrationLog)); }
        catch { /* Local storage may be disabled. */ }
    }, [migrationLog]);
    useEffect(() => {
        if (!routingDialog) return undefined;
        const closeOnEscape = event => { if (event.key === 'Escape') setRoutingDialog(null); };
        document.addEventListener('keydown', closeOnEscape);
        return () => document.removeEventListener('keydown', closeOnEscape);
    }, [routingDialog]);
    useEffect(() => {
        if (!profileCatalogOpen) return undefined;
        const closeOnEscape = event => { if (event.key === 'Escape') setProfileCatalogOpen(false); };
        document.addEventListener('keydown', closeOnEscape);
        return () => document.removeEventListener('keydown', closeOnEscape);
    }, [profileCatalogOpen]);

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

    const refreshDiagnostics = useCallback(async () => {
        setDiagnosticsLoading(true);
        setDiagnosticsError('');
        try { setDiagnostics(await window.vasio.getDiagnostics(300)); }
        catch (error) { setDiagnosticsError(error.message); }
        finally { setDiagnosticsLoading(false); }
    }, []);

    const setDiagnosticLevel = async level => {
        try { await window.vasio.setDiagnosticLevel(level); await refreshDiagnostics(); }
        catch (error) { setDiagnosticsError(error.message); }
    };

    const manageEngine = async action => {
        setEngineAction(action);
        setDiagnosticsError('');
        try {
            if (action === 'start') await window.vasio.startAudio();
            else if (action === 'reset') await window.vasio.executeCommand({
                id: `engine-reset-${Date.now()}`, command: 'engine.reset'
            });
            else await window.vasio.stopAudio();
            await new Promise(resolve => setTimeout(resolve, 150));
            await refreshState();
            if (action === 'reset') setNotice(`${runningSoftwareClock ? 'Software clock restarted' : 'Physical driver reopened'} with the last saved connections. Pending edits were not applied.`);
        } catch (error) { setDiagnosticsError(error.message); setNotice(error.message); }
        finally { setEngineAction(''); }
    };

    const recordPerformanceState = useCallback(state => {
        const window = state.performanceMeasurements?.enabled ? state.performanceMeasurements.window : null;
        const routedPids = new Set((state.routes || []).flatMap(route =>
            [route.sourceEndpointId, route.destinationEndpointId].map(id =>
                /^virtual:TimoxVasio:(\d+):/.exec(id)?.[1]).filter(Boolean).map(Number)));
        const clients = (state.virtualDrivers?.flatMap(driver => driver.clients || []) || [])
            .filter(client => routedPids.has(client.pid));
        const clientCounters = (state.virtualDrivers || []).flatMap(driver => (driver.clients || []).flatMap(client =>
            client.activity?.available && client.activity.stable ? [{ driverId: driver.id, pid: client.pid,
                processName: client.processName, callbackCount: client.activity.callbackCount,
                exchangedFrames: client.activity.exchangedFrames }] : []));
        if (!state.bufferHealth && !window && !clientCounters.length && !clients.some(client => typeof client.processCpuPercent === 'number')) return;
        setPerformanceHistory(current => [...current, {
            time: Date.now(),
            sampleRate: state.engine?.sampleRate,
            bufferFrames: state.engine?.bufferFrames,
            bufferHealth: state.bufferHealth,
            clientCounters,
            clients: clients.map(client => ({ pid: client.pid, processName: client.processName,
                cpuPercent: client.processCpuPercent ?? null,
                callbackWorstNs: window?.clients?.find(item => item.processId === client.pid)?.hostCallback?.worstNs ?? null }))
        }].slice(-1800));
    }, []);

    const updateMeterTopology = useCallback(state => {
        const key = deviceTopologyKey(state);
        if (deviceTopologyRef.current !== key || (state.engine && state.engine.state !== 'running')) {
            metersRef.current = {};
            setMeters({});
        }
        deviceTopologyRef.current = key;
    }, []);

    const refreshState = useCallback(async ({ resetDraft = false } = {}) => {
        const generation = connectionGeneration.current;
        const state = await window.vasio.getState();
        if (generation !== connectionGeneration.current) return;
        updateMeterTopology(state);
        recordPerformanceState(state);
        const confirmedConfiguration = configurationFromState(state);
        const previousConfirmed = lastConfirmedConfiguration.current;
        setApiState(current => ({
            ...state,
            windowsAudioApplications: current?.windowsAudioApplications || [],
            windowsAudioApplicationInventoryError: current?.windowsAudioApplicationInventoryError || null
        }));
        setEngine(state.engine);
        setConfiguration(current => {
            if (resetDraft || !current || !previousConfirmed ||
                JSON.stringify(current) === JSON.stringify(previousConfirmed)) {
                draftBaseConfiguration.current = confirmedConfiguration;
                return confirmedConfiguration;
            }
            return current;
        });
        lastConfirmedConfiguration.current = confirmedConfiguration;
        setSelectedStereoPairId(current => state.stereoPairs?.some(pair => pair.id === current) ? current : '');
        return state;
    }, [recordPerformanceState, updateMeterTopology]);

    const refreshApplicationProfiles = useCallback(async () => {
        setProfilesLoading(true);
        setProfilesError('');
        try {
            const result = await window.vasio.getApplicationProfiles();
            setApplicationProfiles(result.profiles);
            setConfirmedProfiles(result.profiles);
        } catch (error) {
            setProfilesError(error.status === 404
                ? 'The running engine does not support application profiles yet. Rebuild and restart TimoxVasio Engine.'
                : error.message);
        } finally {
            setProfilesLoading(false);
        }
    }, []);

    useEffect(() => {
        let disposed = false;
        let disconnectListener;
        let diagnosticListener;
        if (!window.vasio || typeof window.vasio.subscribeEvents !== 'function') {
            setConnectionError(`Launch ${applicationProductName} to access the audio engine.`);
            return undefined;
        }
        const unsubscribeEvents = window.vasio.subscribeEvents(message => {
            if (['engine.status', 'devices.changed', 'routes.changed', 'engine.error', 'audio.meter', 'audio.correlation', 'audio.testSignal.changed', 'audio.recording.changed', 'audio.stereoPairs.changed', 'supervision.observations', 'client.routing.changed'].includes(message.event))
                setApiEvents(current => [...current, { time: new Date().toISOString(), event: message.event, payload: message.payload }].slice(-500));
            if (message.event === 'engine.status') {
                setEngine(message.payload);
                if (message.payload.state !== 'running') { metersRef.current = {}; setMeters({}); }
            }
            if (message.event === 'devices.changed') {
                updateMeterTopology(message.payload);
                setApiState(current => current && ({ ...current, ...message.payload }));
            }
            if (message.event === 'supervision.observations')
                setApiState(current => mergeClientObservations(current, message.payload));
            if (message.event === 'routes.changed') {
                refreshState().catch(error => setConnectionError(error.message));
                metersRef.current = {};
                setMeters({});
            }
            if (message.event === 'wasapi.bridges.changed')
                setApiState(current => current && ({ ...current, wasapiBridges: message.payload.wasapiBridges }));
            if (message.event === 'engine.error') setNotice(message.payload.message);
            if (message.event === 'audio.meter') {
                const now = Date.now();
                const previous = metersRef.current[message.payload.endpointId];
                const elapsedMs = previous ? now - previous.receivedAt : 0;
                const heldPeak = previous?.displayPeakDbfs ?? previous?.peakDbfs ?? -120;
                const releasedPeak = Math.max(-120, heldPeak - elapsedMs * 0.012);
                const meter = { ...message.payload, receivedAt: now,
                    displayPeakDbfs: Number.isFinite(message.payload.peakDbfs)
                        ? Math.max(message.payload.peakDbfs, releasedPeak) : null };
                metersRef.current[message.payload.endpointId] = meter;
                setMeters(current => ({ ...current, [message.payload.endpointId]: meter }));
            }
            if (message.event === 'audio.stereoPairs.changed')
                setApiState(current => current && ({ ...current, stereoPairs: message.payload.stereoPairs }));
            if (message.event === 'client.routing.changed')
                setApiState(current => current && ({ ...current, clientRoutings: message.payload.clientRoutings }));
            if (message.event === 'audio.testSignal.changed')
                setApiState(current => current && ({ ...current, testSignal: message.payload }));
            if (message.event === 'audio.recording.changed')
                setApiState(current => current && ({ ...current, recording: message.payload }));
            if (message.event === 'audio.correlation') {
                setCorrelation(message.payload);
                setCorrelationHistory(current => message.payload.state === 'stopped' ? [] :
                    message.payload.correlation == null ? current : [...current, message.payload.correlation].slice(-40));
            }
        });
        const connect = async () => {
            try {
                await Promise.all([refreshState(), refreshApplicationProfiles()]);
                if (disposed) return;
                setConnectionError('');
                disconnectListener = window.electronAPI.onEngineConnection(status => {
                    const generation = ++connectionGeneration.current;
                    if (!status.connected) {
                        metersRef.current = {}; setMeters({}); deviceTopologyRef.current = null;
                        setConnectionError(status.error || 'The VASIO engine is stopped');
                    }
                    else refreshState().then(() => {
                        if (!disposed && generation === connectionGeneration.current) setConnectionError('');
                    }).catch(error => {
                        if (!disposed && generation === connectionGeneration.current) setConnectionError(error.message);
                    });
                });
                diagnosticListener = window.electronAPI.onEngineDiagnostic(message => {
                    setNotice(message);
                    setApiEvents(current => [...current, { time: new Date().toISOString(), event: 'engine.diagnostic', payload: { message } }].slice(-500));
                });
                const unsubscribeDisconnect = window.vasio.onDisconnect(() => {
                    ++connectionGeneration.current;
                    if (!disposed) {
                        metersRef.current = {}; setMeters({}); deviceTopologyRef.current = null;
                        setConnectionError('API connection lost');
                    }
                });
                disconnectListener = (() => {
                    const removeEngineListener = disconnectListener;
                    return () => { removeEngineListener(); unsubscribeDisconnect(); };
                })();
            } catch (error) {
                if (!disposed) setConnectionError(error.message);
            }
        };
        connect();
        return () => {
            disposed = true;
            unsubscribeEvents();
            if (disconnectListener) disconnectListener();
            if (diagnosticListener) diagnosticListener();
        };
    }, [refreshApplicationProfiles, refreshState, updateMeterTopology]);

    useEffect(() => {
        if (!window.vasio?.getState) return undefined;
        const timer = window.setInterval(() => {
            const generation = connectionGeneration.current;
            window.vasio.getState().then(state => {
                if (generation !== connectionGeneration.current) return;
                updateMeterTopology(state);
                recordPerformanceState(state);
                setApiState(current => ({
                    ...state,
                    windowsAudioApplications: current?.windowsAudioApplications || [],
                    windowsAudioApplicationInventoryError: current?.windowsAudioApplicationInventoryError || null
                }));
                setEngine(state.engine);
                setConnectionError('');
            }).catch(error => { if (generation === connectionGeneration.current) setConnectionError(error.message); });
        }, 5000);
        return () => window.clearInterval(timer);
    }, [recordPerformanceState, updateMeterTopology]);

    useEffect(() => {
        const timer = window.setInterval(() => {
            const time = Date.now();
            const directions = new Map();
            Object.values(metersRef.current).forEach(meter => {
                const match = /^virtual:TimoxVasio:(\d+):(input|output):/.exec(meter.endpointId);
                if (match && !directions.has(`${match[1]}:${match[2]}`)) directions.set(`${match[1]}:${match[2]}`, {
                    time, key: `${match[1]}:${match[2]}`, pid: Number(match[1]), direction: match[2],
                    underruns: meter.underruns, overruns: meter.overruns
                });
            });
            if (directions.size) setTransportHistory(current => [...current, ...directions.values()].slice(-7200));
        }, 5000);
        return () => window.clearInterval(timer);
    }, []);

    const endpoints = useMemo(() => {
        if (!apiState) return { all: [], sourceGroups: [], destinationGroups: [] };
        const physical = softwareClock ? [] : apiState.physicalDrivers;
        const virtual = apiState.virtualDrivers;
        const physicalInputs = physical.flatMap(driver => driver.inputEndpoints);
        const physicalOutputs = physical.flatMap(driver => driver.outputEndpoints);
        const profiled = confirmedProfiles.flatMap(profile => {
            const name = profile.processName.trim().toLowerCase();
            const ports = (direction, count) => Array.from({ length: Math.max(0, Math.min(256, count)) }, (_, index) => ({
                id: `virtual:TimoxVasio:app:${name}:${direction}:${index + 1}`,
                name: `TimoxVasio ${profile.processName} ${direction === 'input' ? 'In' : 'Out'} ${index + 1} (profile)`,
                direction, channel: index + 1
            }));
            return [{ processName: profile.processName, direction: 'input', endpoints: ports('input', profile.inputChannels) },
                { processName: profile.processName, direction: 'output', endpoints: ports('output', profile.outputChannels) }];
        });
        const virtualInputs = [...virtual.flatMap(driver => driver.inputEndpoints),
            ...profiled.filter(group => group.direction === 'input').flatMap(group => group.endpoints)];
        const virtualOutputs = [...virtual.flatMap(driver => driver.outputEndpoints),
            ...profiled.filter(group => group.direction === 'output').flatMap(group => group.endpoints)];
        const nativeEnabled = apiState.nativeAudio?.enabled;
        const nativeSources = nativeEnabled ? [{ id: 'native:windows:input', label: 'Windows audio output', kind: 'native-source', alwaysVisible: true,
            endpoints: [1, 2].map(channel => ({ id: `native:windows:input:${channel}`, name: `Windows Out ${channel}`, direction: 'output', channel })) }] : [];
        const nativeDestinations = nativeEnabled ? [{ id: 'native:windows:output', label: 'Windows audio input', kind: 'native-destination', alwaysVisible: true,
            endpoints: [1, 2].map(channel => ({ id: `native:windows:output:${channel}`, name: `Windows In ${channel}`, direction: 'input', channel })) }] : [];
        return {
            all: [...physical.flatMap(driver => [...driver.inputEndpoints, ...driver.outputEndpoints]),
                ...virtualInputs, ...virtualOutputs,
                ...nativeSources.flatMap(group => group.endpoints), ...nativeDestinations.flatMap(group => group.endpoints)],
            profiled,
            sourceGroups: [
                ...nativeSources,
                { id: 'physical-input', label: 'Physical inputs', endpoints: physicalInputs, alwaysVisible: true },
                { id: 'physical-output', label: 'Physical outputs', endpoints: physicalOutputs, alwaysVisible: true },
                { id: 'virtual-input', label: 'Virtual inputs', endpoints: virtualInputs },
                { id: 'virtual-output', label: 'Virtual outputs', endpoints: virtualOutputs }
            ],
            destinationGroups: [
                { id: 'physical-input', label: 'Physical inputs', endpoints: physicalInputs, alwaysVisible: true },
                { id: 'physical-output', label: 'Physical outputs', endpoints: physicalOutputs, alwaysVisible: true },
                { id: 'virtual-input', label: 'Virtual inputs', endpoints: virtualInputs },
                { id: 'virtual-output', label: 'Virtual outputs', endpoints: virtualOutputs },
                ...nativeDestinations
            ]
        };
    }, [apiState, confirmedProfiles, softwareClock]);
    const activeProfileNames = useMemo(() => new Set((apiState?.virtualDrivers || [])
        .flatMap(driver => driver.clients || [])
        .map(client => client.processName.trim().toLocaleLowerCase())), [apiState]);
    const bridgeGroups = useMemo(() => (configuration?.wasapiBridges || []).map(bridge => {
        const runtime = apiState?.wasapiBridges?.find(item => item.id === bridge.id);
        const capture = bridge.kind !== 'render';
        const direction = capture ? 'input' : 'output';
        const prefix = `wasapi:${bridge.id}:${direction}:`;
        const ports = new Map((runtime?.[capture ? 'inputEndpoints' : 'outputEndpoints'] || []).map(port => [port.id, port]));
        for (const route of configuration.routes) {
            const id = capture ? route.sourceEndpointId : route.destinationEndpointId;
            if (id.startsWith(prefix) && !ports.has(id)) ports.set(id, { id, name: `${bridge.id} ${direction} ${id.slice(prefix.length)} (saved)`,
                direction, channel: Number(id.slice(prefix.length)) });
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
        const deviceName = (apiState?.wasapiDevices || []).find(item => item.id === endpointId)?.name;
        return { id: `wasapi:${bridge.id}`, bridgeId: bridge.id,
            badgeType: bridge.kind === 'processLoopback' ? 'wasapiApp' : 'wasapi', kind: capture ? 'wasapi-capture' : 'wasapi-render',
            label: `${appName || deviceName || bridge.id} · ${bridge.enabled === false ? 'disabled' : runtime?.state || 'pending'}`,
            bridgeKind: bridge.kind, enabled: bridge.enabled !== false,
            resolvedEndpointId: endpointId || null,
            endpoints: [...ports.values()] };
    }), [configuration, apiState]);
    const bridgeConnectionAllowed = (sourceId, destinationId) => {
        const source = bridgeGroups.find(group => group.endpoints.some(port => port.id === sourceId));
        const destination = bridgeGroups.find(group => group.endpoints.some(port => port.id === destinationId));
        return source?.enabled !== false && destination?.enabled !== false &&
            !(source?.bridgeKind === 'endpointLoopback' && destination?.bridgeKind === 'render' &&
                source.resolvedEndpointId && source.resolvedEndpointId === destination.resolvedEndpointId);
    };
    const refreshBridgeInventory = async () => {
        if (!window.vasio.getWasapiDevices) return;
        setBridgeInventoryBusy(true);
        try { const inventory = await window.vasio.getWasapiDevices();
            setApiState(current => ({ ...current, ...inventory }));
        } catch (error) { setNotice(error.message); }
        finally { setBridgeInventoryBusy(false); }
    };
    const refreshWasapiProcesses = async () => {
        if (!window.vasio.getWindowsAudioApplications) return;
        setProcessInventoryBusy(true);
        try {
            const inventory = await window.vasio.getWindowsAudioApplications();
            setApiState(current => ({ ...current, ...inventory }));
            setProcessInventoryError(inventory.windowsAudioApplicationInventoryError || '');
        } catch (error) {
            const unsupported = error.status === 404 || /HTTP 404\b/.test(error.message || '');
            setProcessInventoryError(unsupported
                ? 'The connected engine does not support Windows application discovery. Save your audio work, stop the old engine, then reopen this application to start its bundled engine.'
                : error.message);
        }
        finally { setProcessInventoryBusy(false); }
    };
    const patchbayGroups = useMemo(() => {
        if (!apiState) return { sources: [], destinations: [] };
        const physical = softwareClock ? [] : apiState.physicalDrivers || [];
        const virtual = apiState.virtualDrivers || [];
        const virtualGroups = direction => virtual.flatMap(driver => (driver.clients || []).map(client => {
            const prefix = `virtual:${driver.id}:${client.pid}:${direction}:`;
            return {
                id: `${driver.id}:${client.pid}:${direction}`,
                label: `${client.processName} · PID ${client.pid}`,
                clientPid: client.pid,
                clientDriverId: driver.id,
                activity: client.activity,
                kind: direction === 'output' ? 'virtual-output' : 'virtual-input',
                endpoints: (direction === 'output' ? driver.outputEndpoints : driver.inputEndpoints)
                    .filter(endpoint => endpoint.id.startsWith(prefix))
            };
        }));
        const profileGroups = direction => endpoints.profiled.filter(group =>
            group.direction === direction && group.endpoints.length &&
            (activeProfileNames.has(group.processName.trim().toLocaleLowerCase()) ||
                shownProfileNames.has(group.processName.trim().toLocaleLowerCase()))).map(group => ({
            id: `profile:${group.processName}:${direction}`,
            label: `${group.processName} · Saved profile (available when channels open)`,
            kind: direction === 'output' ? 'virtual-output' : 'virtual-input',
            endpoints: group.endpoints
        }));
        const savedGroups = direction => {
            const byName = new Map();
            const known = new Set(endpoints.profiled.filter(group => group.direction === direction)
                .flatMap(group => group.endpoints.map(endpoint => endpoint.id)));
            for (const route of configuration?.routes || []) {
                const id = direction === 'output' ? route.sourceEndpointId : route.destinationEndpointId;
                const match = /^virtual:TimoxVasio:app:(.+):(input|output):(\d+)$/.exec(id);
                if (!match || match[2] !== direction || known.has(id)) continue;
                if (!byName.has(match[1])) byName.set(match[1], new Map());
                byName.get(match[1]).set(id, { id, name: `${match[1]} ${direction === 'input' ? 'In' : 'Out'} ${match[3]}`,
                    direction, channel: Number(match[3]) });
            }
            return [...byName].map(([name, ports]) => ({
                id: `saved:${name}:${direction}`,
                label: `${name} · Process not open`,
                kind: direction === 'output' ? 'virtual-output' : 'virtual-input',
                endpoints: [...ports.values()]
            }));
        };
        // Saved routes use application names, while live inventory uses PIDs.
        // Resolve only an unambiguous open channel, retaining the durable ID for edits.
        const applicationGroups = direction => {
            const live = virtualGroups(direction);
            const fallback = [...profileGroups(direction), ...savedGroups(direction)];
            const clients = virtual.flatMap(driver => driver.clients || []);
            const referenced = new Set((configuration?.routes || []).flatMap(route =>
                [route.sourceEndpointId, route.destinationEndpointId]));
            for (const group of fallback) {
                group.endpoints = group.endpoints.filter(endpoint => {
                    const match = /^virtual:TimoxVasio:app:(.+):(input|output):(\d+)$/.exec(endpoint.id);
                    if (!match) return true;
                    const matches = clients.filter(client => client.processName.trim().toLowerCase() === match[1].toLowerCase());
                    if (matches.length !== 1) return true;
                    const runtimeId = `virtual:TimoxVasio:${matches[0].pid}:${direction}:${match[3]}`;
                    const owner = live.find(item => item.endpoints.some(port => port.id === runtimeId));
                    if (!owner) return true;
                    const runtime = owner.endpoints.find(port => port.id === runtimeId);
                    if (!referenced.has(runtimeId)) owner.endpoints = owner.endpoints.filter(port => port.id !== runtimeId);
                    owner.endpoints.push({ ...runtime, id: endpoint.id });
                    return false;
                });
            }
            return [...live, ...fallback.filter(group => group.endpoints.length)];
        };
        return {
            sources: [
                ...bridgeGroups.filter(group => group.kind === 'wasapi-capture'),
                ...applicationGroups('output'),
                ...physical.filter(driver => driver.inputEndpoints.length).map(driver => ({
                    id: `${driver.id}:input`, label: `${driver.name} · Inputs`, kind: 'physical-input',
                    endpoints: driver.inputEndpoints
                })),
                ...(apiState.testSignal && (signalGeneratorAdded || apiState.testSignal.active ||
                    configuration?.routes.some(route => route.sourceEndpointId === TEST_SIGNAL_SOURCE_ID))
                    ? [{ id: TEST_SIGNAL_SOURCE_ID, label: 'Signal generator', kind: 'virtual-output',
                    badgeType: 'testSignal', alwaysVisible: true,
                    endpoints: [{ id: TEST_SIGNAL_SOURCE_ID, name: 'Fixed sine · 1 kHz / −30 dBFS', direction: 'output', channel: 1 }] }] : [])
            ],
            destinations: [
                ...bridgeGroups.filter(group => group.kind === 'wasapi-render'),
                ...physical.filter(driver => driver.outputEndpoints.length).map(driver => ({
                    id: `${driver.id}:output`, label: `${driver.name} · Outputs`, kind: 'physical-output',
                    endpoints: driver.outputEndpoints
                })),
                ...applicationGroups('input')
            ]
        };
    }, [apiState, endpoints.profiled, configuration?.routes, softwareClock, bridgeGroups,
        activeProfileNames, shownProfileNames, signalGeneratorAdded]);
    const confirmedRoutes = apiState ? configurationFromState(apiState).routes : [];

    const configurationLocked = applying || engine?.state === 'reconfiguring';
    const stableEndpointId = id => {
        const match = /^virtual:TimoxVasio:(\d+):(input|output):(\d+)$/.exec(id);
        if (!match) return id;
        const client = (apiState?.virtualDrivers || []).flatMap(driver => driver.clients || [])
            .find(item => String(item.pid) === match[1]);
        return client?.processName
            ? `virtual:TimoxVasio:app:${client.processName.toLowerCase()}:${match[2]}:${match[3]}` : id;
    };
    const updateDraft = (update) => setConfiguration(current =>
        configurationLocked || !current ? current : update(current));
    const updateConfiguration = (field, value) => updateDraft(current => ({ ...current, [field]: value }));
    const toggleRoute = (sourceEndpointId, destinationEndpointId) => setConfiguration(current => {
        if (!current) return current;
        if (!bridgeConnectionAllowed(sourceEndpointId, destinationEndpointId) && !current.routes.some(route =>
            route.sourceEndpointId === sourceEndpointId && route.destinationEndpointId === destinationEndpointId)) return current;
        if (configurationLocked || !current) return current;
        sourceEndpointId = stableEndpointId(sourceEndpointId);
        destinationEndpointId = stableEndpointId(destinationEndpointId);
        const existing = current.routes.find(route => route.sourceEndpointId === sourceEndpointId &&
            route.destinationEndpointId === destinationEndpointId);
        if (existing) return { ...current, routes: current.routes.filter(route => route.id !== existing.id) };
        return { ...current, routes: [...current.routes, {
            id: `route-${Date.now()}-${current.routes.length}`,
            sourceEndpointId,
            destinationEndpointId,
            gainDb: 0,
            mute: false
        }] };
    });
    const reconnectRoute = (routeId, sourceEndpointId, destinationEndpointId) => setConfiguration(current => {
        if (!bridgeConnectionAllowed(sourceEndpointId, destinationEndpointId)) return current;
        sourceEndpointId = stableEndpointId(sourceEndpointId);
        destinationEndpointId = stableEndpointId(destinationEndpointId);
        if (configurationLocked || !current || current.routes.some(route => route.id !== routeId &&
            route.sourceEndpointId === sourceEndpointId && route.destinationEndpointId === destinationEndpointId)) return current;
        return { ...current, routes: current.routes.map(route => route.id === routeId
            ? { ...route, sourceEndpointId, destinationEndpointId } : route) };
    });
    const addRoutes = routes => updateDraft(current => ({ ...current,
        routes: [...current.routes, ...routes.filter(route => bridgeConnectionAllowed(route.sourceEndpointId, route.destinationEndpointId)).map((route, index) => ({
            id: `route-${Date.now()}-${current.routes.length + index}`,
            ...route, sourceEndpointId: stableEndpointId(route.sourceEndpointId),
            destinationEndpointId: stableEndpointId(route.destinationEndpointId),
            gainDb: 0, mute: false
        }))]
    }));
    const moveProcessConnections = (sourceName, destinationName) => {
        if (!configuration || configurationLocked) return;
        const result = transferProcessConnections(configuration.routes, sourceName, destinationName);
        if (!result.moved) return;
        const before = new Map(configuration.routes.map(route => [route.id, route]));
        pendingMigrations.current.push(...result.routes.filter(route => {
            const original = before.get(route.id);
            return original && (original.sourceEndpointId !== route.sourceEndpointId ||
                original.destinationEndpointId !== route.destinationEndpointId);
        }).map(route => ({ from: before.get(route.id), to: route })));
        updateDraft(current => ({ ...current, routes: transferProcessConnections(
            current.routes, sourceName, destinationName).routes }));
        setSelectedRouteId(null);
        setNotice(`${result.moved} connections moved from ${sourceName} to ${destinationName} in the draft` +
            `${result.duplicates ? `; ${result.duplicates} duplicates kept their existing target settings` : ''}. Review the graph, then Apply configuration.`);
    };
    const editRoute = (id, field, value) => updateDraft(current => ({
        ...current, routes: current.routes.map(route => route.id === id ? { ...route, [field]: value } : route)
    }));
    const assignProfileToProcess = async (processName, channels) => {
        if (profilesLoading || profilesSaving) throw new Error('Application profiles are busy. Try again.');
        const normalizedName = processName.toLocaleLowerCase();
        const runningPids = new Set((apiState?.virtualDrivers || []).flatMap(driver => driver.clients || [])
            .filter(client => client.processName.toLocaleLowerCase() === normalizedName).map(client => String(client.pid)));
        for (const route of configuration?.routes || []) {
            for (const id of [route.sourceEndpointId, route.destinationEndpointId]) {
                const match = /^virtual:TimoxVasio:(\d+|app:[^:]+):(input|output):(\d+)$/i.exec(id);
                if (!match || (match[1].toLocaleLowerCase() !== `app:${normalizedName}` && !runningPids.has(match[1]))) continue;
                const limit = match[2].toLocaleLowerCase() === 'input' ? channels.inputChannels : channels.outputChannels;
                if (Number(match[3]) > limit) throw new Error(`Saved connection uses ${match[2]} channel ${match[3]}. Keep at least ${match[3]} ${match[2]} channels or remove that connection first.`);
            }
        }
        setProfilesSaving(true);
        setProfilesError('');
        setProfilesNotice('');
        try {
            const next = confirmedProfiles.filter(profile =>
                profile.processName.toLocaleLowerCase() !== processName.toLocaleLowerCase());
            next.push({ processName, inputChannels: channels.inputChannels,
                outputChannels: channels.outputChannels });
            const result = await window.vasio.replaceApplicationProfiles(next);
            setApplicationProfiles(result.profiles);
            setConfirmedProfiles(result.profiles);
            const clients = result.restartRequiredClients;
            setProfilesNotice(clients.length
                ? `Profiles saved. Restart ${clients.map(client => `${client.processName} (PID ${client.pid})`).join(', ')} to apply the changes.`
                : 'Profiles saved. New ASIO instances will use these values.');
        } catch (error) {
            setProfilesError(error.message);
            throw error;
        } finally {
            setProfilesSaving(false);
        }
    };
    const removeProcessConfiguration = async ({ processName, runtimePrefix, includeProfile }) => {
        if (!apiState || !configuration || configurationDirty || configurationLocked || profilesSaving || hardwareTransfer)
            throw new Error('Apply pending changes before removing a process configuration.');
        const original = configurationFromState(apiState);
        const profilePrefix = `virtual:timoxvasio:app:${processName.toLocaleLowerCase()}:`;
        const belongs = id => (runtimePrefix && id.startsWith(runtimePrefix)) ||
            id.toLocaleLowerCase().startsWith(profilePrefix);
        const remainingRoutes = original.routes.filter(route =>
            !belongs(route.sourceEndpointId) && !belongs(route.destinationEndpointId));
        const removedRoutes = original.routes.filter(route =>
            belongs(route.sourceEndpointId) || belongs(route.destinationEndpointId));
        const remainingProfiles = includeProfile ? confirmedProfiles.filter(profile =>
            profile.processName.toLocaleLowerCase() !== processName.toLocaleLowerCase()) : confirmedProfiles;
        const profileRemoved = remainingProfiles.length !== confirmedProfiles.length;
        if (!removedRoutes.length && !profileRemoved) return;
        setApplying(true);
        setNotice(`Removing ${removedRoutes.length} saved connections for ${processName}…`);
        let routesApplied = false;
        let profileApplied = false;
        try {
            if (removedRoutes.length) {
                await window.vasio.applyConfiguration({ ...original, routes: remainingRoutes });
                routesApplied = true;
            }
            if (profileRemoved) {
                const result = await window.vasio.replaceApplicationProfiles(remainingProfiles);
                profileApplied = true;
                setApplicationProfiles(result.profiles);
                setConfirmedProfiles(result.profiles);
            }
            await refreshState({ resetDraft: true });
            setRouteVisuals(current => {
                const next = { ...current };
                removedRoutes.forEach(route => { delete next[routeVisualKey(route)]; });
                return next;
            });
            setSelectedRouteId(null);
            setNotice(`${processName}: ${removedRoutes.length} saved ${removedRoutes.length === 1 ? 'connection removed' : 'connections removed'}${profileRemoved ? ' and profile removed' : ''}. Restart the application to release its current ASIO channels.`);
        } catch (error) {
            const recoveryErrors = [];
            if (profileApplied) {
                try {
                    const restoredProfiles = await window.vasio.replaceApplicationProfiles(confirmedProfiles);
                    setApplicationProfiles(restoredProfiles.profiles);
                    setConfirmedProfiles(restoredProfiles.profiles);
                } catch (rollbackError) { recoveryErrors.push(`profile: ${rollbackError.message}`); }
            }
            if (routesApplied) {
                try { await window.vasio.applyConfiguration(original); await refreshState({ resetDraft: true }); }
                catch (rollbackError) { recoveryErrors.push(`connections: ${rollbackError.message}`); }
            }
            const message = recoveryErrors.length ? `${error.message} Recovery failed for ${recoveryErrors.join('; ')}.` : error.message;
            setNotice(message);
            throw new Error(message);
        } finally { setApplying(false); }
    };
    const restoreHardwareTransfer = async (plan, state, skipTransfer = false) => {
        const driver = state.physicalDrivers?.find(item => item.id === plan.targetDriverId);
        if (state.engine.physicalDriverId !== plan.targetDriverId || state.engine.state === 'error')
            throw new Error('The target driver is not active. The original connections remain saved.');
        if (!driver?.capabilitiesKnown && !skipTransfer) {
            setNotice('The new physical driver did not publish its ports. The original connections remain saved for recovery.');
            return;
        }
        const result = transferRoutesToDriver(plan.routes, driver);
        const confirmed = configurationFromState(state);
        const archiveOnly = skipTransfer || result.missing.length > 0;
        const obsolete = routesForOtherDrivers(confirmed.routes, plan.targetDriverId);
        const backupCoversRoutes = plan.backupPath && obsolete.every(route =>
            plan.routes.some(item => JSON.stringify(item) === JSON.stringify(route)));
        const backupPath = archiveOnly && !backupCoversRoutes
            ? await window.vasio.saveDriverBackup({ ...plan,
                previousConfiguration: plan.previousConfiguration || confirmed, routes: obsolete }) : plan.backupPath;
        const affected = new Set((archiveOnly ? obsolete : plan.routes).map(route => route.id));
        const migrated = { ...confirmed, routes: [
            ...confirmed.routes.filter(route => !affected.has(route.id)),
            ...(archiveOnly ? [] : result.routes)] };
        await window.vasio.applyConfiguration(Number.isInteger(state.configurationRevision)
            ? { ...migrated, expectedConfigurationRevision: state.configurationRevision } : migrated);
        const final = await refreshState({ resetDraft: true });
        const saved = configurationFromState(final).routes;
        if (final.engine.physicalDriverId !== plan.targetDriverId || final.engine.state === 'error' ||
            (archiveOnly && routesForOtherDrivers(saved, plan.targetDriverId).length) ||
            (!archiveOnly && !result.routes.every(route => saved.some(item => item.sourceEndpointId === route.sourceEndpointId &&
            item.destinationEndpointId === route.destinationEndpointId && item.gainDb === route.gainDb && item.mute === route.mute)))
        ) throw new Error('The new driver or its connections could not be confirmed. Their backup remains available.');
        setHardwareTransfer(null);
        saveHardwareTransfer(null);
        setNotice(archiveOnly
            ? `Driver switched. Previous hardware connections were removed. Backup: ${backupPath}`
            : `${result.routes.length} hardware ${result.routes.length === 1 ? 'connection' : 'connections'} transferred to ${driver.name}.`);
    };
    const migrateHardwareConnections = async () => {
        if (!configuration?.physicalDriverId || configurationLocked || !incompatiblePhysicalRoutes.length) return;
        setApplying(true);
        setNotice('Saving the existing audio configuration before opening the selected driver…');
        try {
            const latest = await window.vasio.getState();
            const previousConfiguration = configurationFromState(latest);
            const merged = mergeConfigurationDraft(draftBaseConfiguration.current || previousConfiguration,
                configuration, previousConfiguration);
            const plan = { targetDriverId: merged.physicalDriverId, previousConfiguration,
                routes: routesForOtherDrivers(merged.routes, merged.physicalDriverId) };
            plan.backupPath = await window.vasio.saveDriverBackup(plan);
            setHardwareTransfer(plan);
            saveHardwareTransfer(plan);
            // Keep old-card endpoints persisted while discovering the target.
            // They remain dormant, and an absent card can still be restored.
            await window.vasio.applyConfiguration(Number.isInteger(latest.configurationRevision)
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
        try { await restoreHardwareTransfer(hardwareTransfer, await window.vasio.getState(), skipTransfer); }
        catch (error) { setNotice(error.message); }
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
                await window.vasio.applyConfiguration({ ...current,
                    ...(current.clockSource || previous.clockSource ? { clockSource: previous.clockSource || { kind: 'asio' } } : {}),
                    physicalDriverId: previous.physicalDriverId,
                    sampleRate: previous.sampleRate, bufferFrames: previous.bufferFrames,
                    routes: current.routes.filter(route => ![route.sourceEndpointId, route.destinationEndpointId]
                        .some(id => id.startsWith('physical:'))) });
                await refreshState({ resetDraft: true });
            }
            await window.vasio.applyConfiguration(previous);
            const restored = await refreshState({ resetDraft: true });
            const saved = configurationFromState(restored).routes;
            if (restored.engine.physicalDriverId !== previous.physicalDriverId ||
                (restored.engine.clockSource?.kind || 'asio') !== (previous.clockSource?.kind || 'asio') ||
                (previousSoftwareClock && (restored.engine.sampleRate !== previous.sampleRate ||
                    restored.engine.bufferFrames !== previous.bufferFrames)) ||
                !previous.routes.every(route => saved.some(item => item.sourceEndpointId === route.sourceEndpointId &&
                    item.destinationEndpointId === route.destinationEndpointId && item.gainDb === route.gainDb && item.mute === route.mute)))
                throw new Error('The previous driver or its connections could not be confirmed. The backup remains available.');
            setHardwareTransfer(null);
            saveHardwareTransfer(null);
            setNotice(previousSoftwareClock ? 'Previous software clock and connections restored.' : 'Previous driver and connections restored.');
        } catch (error) { setNotice(error.message); }
        finally { setApplying(false); }
    };
    const applyConfiguration = async () => {
        if (!configuration || configurationLocked || hardwareTransfer || invalidSoftwareFormat) return;
        if (incompatiblePhysicalRoutes.length) {
            setNotice('Use “Back up and apply driver configuration” to resolve connections to the previous driver.');
            return;
        }
        setApplying(true);
        setNotice('Applying configuration…');
        try {
            const latestState = await window.vasio.getState();
            const latestConfiguration = configurationFromState(latestState);
            const merged = mergeConfigurationDraft(
                draftBaseConfiguration.current || latestConfiguration,
                configuration, latestConfiguration);
            await window.vasio.applyConfiguration(Number.isInteger(latestState.configurationRevision)
                ? { ...merged, expectedConfigurationRevision: latestState.configurationRevision }
                : merged);
            const confirmed = await refreshState({ resetDraft: true });
            if (pendingMigrations.current.length) {
                const time = new Date().toISOString();
                const migrations = pendingMigrations.current;
                setMigrationLog(current => [...migrations.map(item => ({ time,
                    message: `Migrated connection: ${item.from.sourceEndpointId} → ${item.from.destinationEndpointId}` +
                        ` became ${item.to.sourceEndpointId} → ${item.to.destinationEndpointId}` })), ...current].slice(0, 100));
                pendingMigrations.current = [];
            }
            setNotice(confirmed.engine.state === 'running'
                ? 'Configuration applied. Audio engine running.'
                : confirmed.engine.state === 'stopped' && merged.routes.length === 0
                    ? 'Configuration applied. Audio engine stopped.'
                : confirmed.engine.state === 'stopped' && !confirmed.routes.length
                    ? 'Configured routes are waiting for their application channels to open.'
                : `Configuration applied. Audio engine ${confirmed.engine.state}.`);
        } catch (error) {
            setNotice(error.message);
        } finally {
            setApplying(false);
        }
    };

    const physicalDrivers = apiState?.physicalDrivers || [];
    const selectPhysicalDriver = driverId => updateDraft(current => ({
        ...current, ...(current.clockSource ? { clockSource: { kind: 'asio' } } : {}),
        physicalDriverId: driverId || null, sampleRate: null, bufferFrames: null
    }));
    const selectClockSource = kind => updateDraft(current => ({ ...current, clockSource: { kind },
        physicalDriverId: kind === 'software' ? null : engine?.physicalDriverId || null,
        sampleRate: kind === 'software' ? 48000 : null,
        bufferFrames: kind === 'software' ? 256 : null }));
    const dormantPhysicalRoutes = softwareClock ? (configuration?.routes || []).filter(route =>
        [route.sourceEndpointId, route.destinationEndpointId].some(endpointId => endpointId.startsWith('physical:'))) : [];
    const incompatiblePhysicalRoutes = softwareClock ? []
        : routesForOtherDrivers(configuration?.routes || [], configuration?.physicalDriverId);
    const keepRunningPhysicalDriver = () => {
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
            setHardwareTransfer(null);
            saveHardwareTransfer(null);
        }
        setNotice('');
    };
    const selectedPhysical = physicalDrivers.find(driver => driver.id === configuration?.physicalDriverId);
    const runningPhysical = physicalDrivers.find(driver => driver.id === engine?.physicalDriverId);
    const transferTarget = physicalDrivers.find(driver => driver.id === hardwareTransfer?.targetDriverId);
    const transferMissingPorts = hardwareTransfer && transferTarget?.capabilitiesKnown
        ? transferRoutesToDriver(hardwareTransfer.routes, transferTarget).missing : [];
    const clockSourceChangePending = softwareClock !== runningSoftwareClock;
    const physicalDriverChangePending = configuration?.physicalDriverId !== engine?.physicalDriverId || clockSourceChangePending;
    const availableRates = selectedPhysical?.sampleRates || [];
    const bufferSizes = (() => {
        const limits = selectedPhysical?.bufferSizes;
        if (!limits) return [];
        if (limits.granularity === -1) {
            return [64, 128, 256, 512, 1024, 2048, 4096, 8192].filter(size =>
                size >= limits.minimumFrames && size <= limits.maximumFrames);
        }
        if (limits.granularity > 0) {
            const sizes = [];
            for (let size = limits.minimumFrames; size <= limits.maximumFrames && sizes.length < 256; size += limits.granularity)
                sizes.push(size);
            return sizes;
        }
        return limits.preferredFrames > 0 ? [limits.preferredFrames] : [];
    })();
    const virtualDriver = apiState?.virtualDrivers.find(driver => driver.id === 'TimoxVasio');
    const bufferHealth = apiState?.bufferHealth;
    const measurements = apiState?.performanceMeasurements;
    const measurementWindow = measurements?.enabled ? measurements.window : null;
    const hasApplicationPath = (measurementWindow?.clients.length || 0) > 0;
    const routedPids = new Set((apiState?.routes || []).flatMap(route =>
        [route.sourceEndpointId, route.destinationEndpointId].map(id =>
            /^virtual:TimoxVasio:(\d+):/.exec(id)?.[1]).filter(Boolean).map(Number)));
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
            await window.vasio.executeCommand({ id: `performance-measurements-${Date.now()}`,
                command: 'performance.measurements.set', payload: { enabled } });
            await refreshState();
        } catch (error) { setMeasurementsError(error.message); }
        finally { setMeasurementsBusy(false); }
    };
    const setTestSignal = async (command, payload) => {
        try {
            await window.vasio.executeCommand({ id: `test-signal-${Date.now()}`, command, ...(payload ? { payload } : {}) });
            await refreshState();
        } catch (error) { setNotice(error.message); }
    };
    const activeClockDriver = runningSoftwareClock ? 'Software clock' : physicalDrivers.find(driver => driver.id === engine?.physicalDriverId)?.name || 'Selected physical ASIO driver';
    const blockMs = bufferHealth ? (bufferHealth.blockPeriodNs / 1000000).toFixed(2) : null;
    const worstMs = bufferHealth ? (bufferHealth.worstProcessingNs / 1000000).toFixed(2) : null;
    const worstDisplay = bufferHealth?.worstProcessingNs < 1000000
        ? `${(bufferHealth.worstProcessingNs / 1000).toFixed(1)} µs` : `${worstMs} ms`;
    const marginMs = bufferHealth ? (Math.abs(bufferHealth.worstMarginNs) / 1000000).toFixed(2) : null;
    const stereoPairs = apiState?.stereoPairs || [];
    const selectedStereoPair = stereoPairs.find(pair => pair.id === selectedStereoPairId);
    const applicationChannelSummaries = (virtualDriver?.clients || []).map(client => {
        const prefix = `virtual:TimoxVasio:${client.pid}:`;
        const routes = configuration?.routes || [];
        const routedInputs = new Set(routes
            .filter(route => route.destinationEndpointId.startsWith(`${prefix}input:`))
            .map(route => route.destinationEndpointId));
        const routedOutputs = new Set(routes
            .filter(route => route.sourceEndpointId.startsWith(`${prefix}output:`))
            .map(route => route.sourceEndpointId));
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
        try { await window.vasio.startCorrelation(selectedStereoPairId); setCorrelationHistory([]); }
        catch (error) { setNotice(error.message); }
    };
    const configurationDirty = !!(apiState && configuration &&
        JSON.stringify(configuration) !== JSON.stringify(configurationFromState(apiState)));
    const discardDraft = () => {
        if (!apiState || configurationLocked || !configurationDirty) return;
        const saved = configurationFromState(apiState);
        draftBaseConfiguration.current = saved;
        setConfiguration(saved);
        setSelectedRouteId(null);
        pendingMigrations.current = [];
        setNotice('Pending edits discarded. Saved connections remain unchanged.');
    };
    const physicalSettingsPending = !!(configuration && engine && (
        clockSourceChangePending ||
        configuration.physicalDriverId !== engine.physicalDriverId ||
        (configuration.sampleRate && configuration.sampleRate !== engine.sampleRate) ||
        (configuration.bufferFrames && configuration.bufferFrames !== engine.bufferFrames)));
    const stopCorrelation = async () => {
        try { await window.vasio.stopCorrelation(); }
        catch (error) { setNotice(error.message); }
    };
    const runConsoleRequest = async () => {
        setConsoleBusy(true);
        try {
            const request = JSON.parse(consoleRequest);
            const result = consoleMode === 'http'
                ? await window.vasio.httpRequest(request.method, request.path, request.body)
                : await window.vasio.executeCommand(request);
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
                    <div className="status"><span className={`status-light ${engine?.state || 'disconnected'}`} />
                        {connectionError || `Engine: ${engine?.state || 'pending'}`}</div>
                </div>
            </header>
            <nav className="view-tabs" aria-label="Application sections">
                <div className="view-tabs-heading">Sections</div>
                {[['configuration', 'Audio setup'], ['channels', 'Routing'], ...(window.vasio.ssl12ModuleInstalled ? [['ssl12', 'SSL 12']] : []), ['recording', 'Recording'], ['analysis', 'Analysis'], ['performance', 'Performance'], ['api', 'API and Swagger'], ['diagnostics', 'Logs'], ['about', 'À propos']].map(([id, label]) =>
                    <button key={id} type="button" className={activeView === id ? 'selected' : ''} aria-current={activeView === id ? 'page' : undefined}
                        onClick={() => { setRoutingDialog(null); setProfileCatalogOpen(false); setActiveView(id); if (id === 'diagnostics') refreshDiagnostics(); }}>{label}</button>)}
                {activeView === 'channels' && <div className="view-tabs-actions">
                    <span className={configurationDirty ? 'draft-indicator pending' : 'draft-indicator'}>
                        {configurationDirty ? 'Changes pending' : 'Configuration applied'}</span>
                    <button type="button" className="apply-configuration" onClick={applyConfiguration}
                        disabled={!apiState || !configuration || !configurationDirty || configurationLocked || !!hardwareTransfer || invalidSoftwareFormat || incompatiblePhysicalRoutes.length > 0}>Apply configuration</button>
                    {configurationDirty && <button type="button" className="discard-draft" onClick={discardDraft}
                        disabled={configurationLocked || !!hardwareTransfer}>Discard pending edits</button>}
                </div>}
            </nav>
            {activeView === 'about' ? <main className="main-content api-console about-content">
                <div className="workspace-heading"><div><h2>À propos de {releaseInfo.product.name}</h2><p>Versions des composants de cette préversion.</p></div></div>
                <section className="section about-panel" aria-labelledby="about-components-title">
                    <div className="section-heading"><div><h3 id="about-components-title">Composants installés</h3><p className="hint">Ces versions correspondent à l’assemblage verrouillé de cette préversion.</p></div></div>
                    <div className="about-component-list">
                        {releaseInfo.components.map(component => <article className="about-component" key={component.id}>
                            <div><h4>{component.label}</h4><p>{component.description}</p></div>
                            <strong>{component.version}</strong>
                            {component.revision && <code title={component.revision}>révision {component.revision.slice(0, 8)}</code>}
                        </article>)}
                    </div>
                    <dl className="about-contracts"><div><dt>Version GUI</dt><dd>{releaseInfo.product.version}</dd></div><div><dt>API requise</dt><dd>{releaseInfo.apiVersion}</dd></div></dl>
                </section>
            </main> : activeView === 'ssl12' ? <main className="main-content"><Ssl12Workspace apiState={apiState} /></main>
                : activeView === 'recording' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>Recording</h2></div>
                <AudioRecordingPanel apiState={apiState} engine={engine} onRefresh={refreshState} />
            </main> : activeView === 'analysis' ? <main className="main-content api-console">
                <div className="workspace-heading"><h2>Analysis</h2><ContextHelp topic={analysisTab === 'help' ? 'analysis' : 'analysis-' + analysisTab} onOpen={setHelpTopic} label="Help with this analysis" /></div>
                <SectionTabs id="analysis" label="analysis topics" value={analysisTab} onChange={setAnalysisTab} tabs={[{"id":"timeline","label":"Timeline"},{"id":"transport","label":"Transport incidents"},{"id":"channels","label":"Channels"},{"id":"correlation","label":"Stereo correlation"},{"id":"help","label":"Help"}]} />
                <div className="subtopic-panel" hidden={['correlation', 'help'].includes(analysisTab)}>
                <AnalysisTimeline view={analysisTab} onHelp={setHelpTopic} performanceHistory={performanceHistory} transportHistory={transportHistory}
                    virtualClients={virtualDriver?.clients || []} routes={apiState?.routes || []}
                    configuredRoutes={confirmedRoutes}
                    engine={engine} onClear={() => { setPerformanceHistory([]); setTransportHistory([]); }} />
                </div><section className="section analysis-view" id="analysis-panel-correlation" role="tabpanel" aria-labelledby="analysis-tab-correlation" hidden={analysisTab !== 'correlation'}><h2>L/R stereo correlation</h2>
                    <ContextHelp topic="analysis-correlation" onOpen={setHelpTopic} label="How to read stereo correlation" />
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
                <div className="workspace-heading"><h2>API and Swagger</h2><ContextHelp topic={'api-' + (apiTab === 'help' ? 'console' : apiTab)} onOpen={setHelpTopic} label="Help with this API tool" /></div>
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
                        const payload = command === 'configuration.apply' ? { physicalDriverId: null, sampleRate: null, bufferFrames: null, routes: [] } :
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
                            ['PUT', '/api/v1/diagnostics', { level: 'debug' }], ['GET', '/api/v1/application-profiles'],
                            ['PUT', '/api/v1/application-profiles', { profiles: [] }]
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
                <div className="workspace-heading"><div><h2>Performance</h2><p>Live observations · {activeClockDriver}</p></div>
                    <button className="workspace-help" type="button" onClick={() => setHelpTopic('performance-' + (performanceTab === 'help' ? 'callback' : performanceTab))}>? <span>Reading these measurements</span></button></div>
                <SectionTabs id="performance" label="performance topics" value={performanceTab} onChange={setPerformanceTab} tabs={[{"id":"callback","label":"Audio callback"},{"id":"applications","label":"Applications"},{"id":"transport","label":"Transport"},{"id":"stages","label":"Stage measurements"},{"id":"help","label":"Help"}]} />
                <section className="section buffer-health" id="performance-panel-callback" role="tabpanel" aria-labelledby="performance-tab-callback" hidden={performanceTab !== 'callback'} aria-label={runningSoftwareClock ? 'Software callback performance' : 'Physical callback performance'}>
                    <h2>{runningSoftwareClock ? 'Software clock callback' : 'Physical ASIO callback'}</h2>
                    {!bufferHealth ? <p>No callback observation yet. Open an ASIO application and wait for a five-second window.</p> : <>
                        <p role="status">{bufferHealth.state === 'warning' ? 'Callback timing incidents were observed.' :
                            bufferHealth.state === 'insufficient' && bufferHealth.callbackCount === 0
                                ? 'No callbacks arrived from the selected physical ASIO clock during this window. ASIO clients cannot receive timed blocks until that clock sends callbacks.' :
                            bufferHealth.state === 'insufficient' ? 'Insufficient callback data for this window.' :
                                'No repeated timing incidents in the observed window.'}</p>
                        <div className="performance-metrics" role="group" aria-label="Callback measurements">
                            <div className="performance-metric primary"><span>Slowest callback</span><strong>{worstDisplay}</strong></div>
                            <div className="performance-metric"><span>Time available</span><strong>{blockMs} ms</strong></div>
                            <div className="performance-metric"><span>{bufferHealth.worstMarginNs >= 0 ? 'Time left' : 'Over time'}</span><strong>{marginMs} ms</strong></div>
                            <div className="performance-metric"><span>Delayed starts</span><strong>{bufferHealth.delayedStartCount}</strong></div>
                            <div className="performance-metric"><span>Processing overruns</span><strong>{bufferHealth.processingOverrunCount}</strong></div>
                            <div className="performance-metric"><span>Callbacks observed</span><strong>{bufferHealth.callbackCount}</strong></div>
                        </div>
                        <div className="buffer-timeline" role="img" aria-label={`${worstMs} ms of processing within a ${blockMs} ms block; ${bufferHealth.worstMarginNs >= 0 ? `${marginMs} ms remaining` : `${marginMs} ms over the block time`}`}>
                            <span className="buffer-timeline-work" style={{ width: `${Math.min(100, Math.max(0, bufferHealth.worstProcessingNs / bufferHealth.blockPeriodNs * 100))}%` }} />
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
                    {performanceClients.length === 0 ? <p>{performanceClientPid === null ? 'No routed ASIO application is active.' : 'This ASIO client is no longer connected.'}</p> :
                        <div className="routed-app-list">{performanceClients.map(client => {
                            const hostCallback = measurementWindow?.clients.find(item => item.processId === client.pid &&
                                item.driverId === (performanceClient?.driverId || virtualDriver?.id))?.hostCallback;
                            const activity = client.activity?.available && client.activity.stable ? client.activity : null;
                            const blockPeriodNs = bufferHealth?.blockPeriodNs ||
                                (engine?.sampleRate && engine?.bufferFrames
                                    ? engine.bufferFrames * 1000000000 / engine.sampleRate : null);
                            const callbackShare = hostCallback && blockPeriodNs
                                ? hostCallback.worstNs * 100 / blockPeriodNs : null;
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
                        <li><strong>{runningSoftwareClock ? 'Application inputs receive the routed block' : 'Physical ASIO driver receives the block'}</strong><span>{runningSoftwareClock ? 'The engine delivers the routed samples through virtual application channels.' : 'The routed output is handed to the selected card; hardware conversion adds its own delay.'}</span>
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
                <section className="section diagnostics-view"><div className="section-heading"><div><h2>Engine logs</h2><p className="hint">Persistent logs: %LOCALAPPDATA%\TimoxVasio\logs\engine.log and ssl360.log</p></div>
                    <div className="diagnostics-actions"><label className="field">Log level<select value={diagnostics.level} onChange={event => setDiagnosticLevel(event.target.value)}><option value="info">Standard</option><option value="debug">Detailed</option></select></label>
                        <button type="button" onClick={refreshDiagnostics} disabled={diagnosticsLoading}>{diagnosticsLoading ? 'Refreshing…' : 'Refresh'}</button>
                        {(connectionError || engine?.state !== 'running') && <button type="button" className="engine-start" onClick={() => manageEngine('start')} disabled={!!engineAction}>{engineAction === 'start' ? 'Starting…' : 'Start audio engine'}</button>}
                        {!connectionError && (engine?.physicalDriverId || runningSoftwareClock) && <button type="button" className="engine-stop" onClick={() => manageEngine('stop')} disabled={!!engineAction || (virtualDriver?.clients.length || 0) > 0} title={(virtualDriver?.clients.length || 0) > 0 ? 'Close connected ASIO applications before stopping the engine.' : undefined}>{engineAction === 'stop' ? 'Stopping…' : 'Stop audio engine'}</button>}</div></div>
                    {(diagnosticsError || diagnostics.engineError) && <div className="error-panel">{diagnosticsError || diagnostics.engineError}</div>}
                    {migrationLog.length > 0 && <div className="migration-log" aria-label="Connection migrations">
                        <h3>Connection migration history</h3>
                        <ul>{migrationLog.map((entry, index) => <li key={`${entry.time}-${index}`}><time>{entry.time}</time> · {entry.message}</li>)}</ul>
                    </div>}
                    <div className="log-table-wrap"><table className="log-table"><thead><tr><th>UTC time</th><th>Level</th><th>Component</th><th>Message</th></tr></thead>
                        <tbody>{diagnostics.entries.map((entry, index) => <tr key={`${entry.timestamp}-${index}`}><td>{entry.timestamp}</td><td><span className={`log-level ${entry.level}`}>{entry.level}</span></td><td>{entry.component}</td><td>{entry.message}</td></tr>)}
                            {!diagnostics.entries.length && <tr><td colSpan="4" className="empty-log">No log entries recorded.</td></tr>}</tbody></table></div>
                </section>
            </main> : <main className="main-content api-console">
                {engine?.lastError && <div className="error-panel">{engine.lastError.message}</div>}
                {notice && !(activeView === 'channels' && notice.startsWith('Configuration applied')) &&
                    <div className="notice" role="status" aria-label="Application notice">{notice}</div>}
                {!connectionError && apiState?.apiVersion === '1.0' && <div className="notice" role="status" aria-label="Engine compatibility">
                    Older engine connected (API 1.0). Windows audio bridges require the newer engine included with this application.
                    {' '}Closing this window does not stop the background engine. Save your audio work, stop audio, then exit the old engine before reopening the updated application.
                </div>}
                {['configuration', 'channels'].includes(activeView) && dormantPhysicalRoutes.length > 0 &&
                    <p className="hint" role="status">{dormantPhysicalRoutes.length} physical connections remain saved and inactive with the software clock. They resume when a compatible physical ASIO driver is selected.</p>}
                {['configuration', 'channels'].includes(activeView) && incompatiblePhysicalRoutes.length > 0 &&
                    <div className="driver-change-blocker" role="alert" aria-label="Physical driver change">
                        <strong>{physicalDriverChangePending ? 'Physical driver change not applied' : 'Connections target another physical driver'}</strong>
                        <p>Running: <b>{runningPhysical?.name || 'none'}</b> · Replacement: <b>{selectedPhysical?.name || 'choose a driver below'}</b>.</p>
                        <p>{incompatiblePhysicalRoutes.length} saved {incompatiblePhysicalRoutes.length === 1 ? 'connection still points' : 'connections still point'} to the old card. Control saves a backup and transfers these connections if the replacement has all the required channels. If a channel is missing, Control removes the old card’s connections.</p>
                        <label className="field driver-change-target">Replacement physical ASIO driver
                            <select aria-label="Replacement physical ASIO driver" disabled={configurationLocked || !!hardwareTransfer}
                                value={selectedPhysical?.id || ''} onChange={event => selectPhysicalDriver(event.target.value)}>
                                <option value="">Choose a replacement driver…</option>
                                {physicalDrivers.map(driver =>
                                    <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                            </select>
                        </label>
                        {physicalDrivers.every(driver => driver.id === engine?.physicalDriverId) &&
                            <p>No other physical ASIO driver is detected. Connect or install the replacement driver first.</p>}
                        <div className="driver-change-actions">
                            <button type="button" className="migrate-hardware-routes" disabled={configurationLocked || !!hardwareTransfer || !selectedPhysical}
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
                        {hardwareTransfer.previousConfiguration &&
                            <button type="button" disabled={configurationLocked} onClick={restorePreviousPhysicalDriver}>
                                {hardwareTransfer.previousConfiguration.clockSource?.kind === 'software'
                                    ? 'Restore previous software clock and connections' : 'Restore previous driver and connections'}
                            </button>}
                    </div>}

                {activeView === 'configuration' && <div className="workspace-heading"><div><h2>Audio setup</h2><p>Devices and master clock</p></div>
                    <button className="workspace-help" type="button" onClick={() => setHelpTopic(setupTab === 'wasapi' && wasapiTab === 'status' ? 'wasapi-status' : setupTab)} aria-label={'Help with ' + (setupTab === 'clock' ? 'Clock' : setupTab.toUpperCase())}>? <span>Help</span></button></div>}
                <div className={activeView === 'configuration' ? 'setup-workspace' : 'routing-content'}>
                {activeView === 'configuration' && <div className="setup-tabs" role="tablist" aria-label="Audio setup categories">
                    {['asio', 'clock', 'wasapi'].map(id => <button key={id} id={`setup-tab-${id}`} type="button" role="tab"
                        aria-selected={setupTab === id} aria-controls={`setup-${id}`} tabIndex={setupTab === id ? 0 : -1}
                        disabled={id === 'wasapi' && apiState?.apiVersion !== '1.1'}
                        onClick={() => setSetupTab(id)} onKeyDown={event => {
                            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                            event.preventDefault();
                            const ids = apiState?.apiVersion === '1.1' ? ['asio', 'clock', 'wasapi'] : ['asio', 'clock'];
                            const index = ids.indexOf(id);
                            const next = event.key === 'Home' ? ids[0] : event.key === 'End' ? ids[ids.length - 1]
                                : ids[(index + (event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
                            setSetupTab(next); document.getElementById(`setup-tab-${next}`)?.focus();
                        }}>{id === 'clock' ? 'Clock' : id.toUpperCase()}</button>)}
                </div>}

                {activeView === 'configuration' && <section className="section setup-physical setup-panel" id="setup-clock" role="tabpanel" aria-labelledby="setup-tab-clock" hidden={setupTab !== 'clock'}>
                    <div className="setup-heading"><div><h2>Master audio clock</h2></div>
                        <span className={`setup-state ${physicalSettingsPending ? 'pending' : 'applied'}`}>{physicalSettingsPending ? 'Changes pending' : engine?.physicalDriverId || runningSoftwareClock ? 'Configured' : 'No driver selected'}</span></div>
                    <p className="setup-description">Master audio timing · MIDI Clock is separate.</p>
                    <div className="clock-settings">
                    <label className="field">Clock source<select aria-label="Clock source" disabled={configurationLocked || !!hardwareTransfer}
                        value={softwareClock ? 'software' : 'asio'} onChange={event => selectClockSource(event.target.value)}>
                        <option value="asio">Physical ASIO driver</option><option value="software">Software clock (no audio card required)</option>
                    </select></label>
                    {clockSourceChangePending && !incompatiblePhysicalRoutes.length && <button type="button" onClick={keepRunningPhysicalDriver}>Keep running clock</button>}
                    {(engine?.physicalDriverId || runningSoftwareClock) && <div className="analysis-actions engine-reset-action"><button type="button" className="engine-reset"
                        disabled={!!engineAction || applying || configurationLocked}
                        onClick={() => manageEngine('reset')}>{engineAction === 'reset' ? 'Restarting clock…' : runningSoftwareClock ? 'Reset software clock' : 'Reset physical driver'}</button>
                        <span className="hint">Briefly interrupts audio and reopens the last saved configuration; saved connections are kept.</span></div>}
                    {softwareClock ? <>
                        <label className="field">Software sample rate (Hz)<input aria-label="Software sample rate" type="number" min="8000" max="384000" step="1"
                            disabled={configurationLocked} value={configuration.sampleRate ?? ''} onChange={event => updateConfiguration('sampleRate', Number(event.target.value))} /></label>
                        <label className="field">Software quantum (frames)<input aria-label="Software quantum" type="number" min="16" max="8192" step="1"
                            disabled={configurationLocked} value={configuration.bufferFrames ?? ''} onChange={event => updateConfiguration('bufferFrames', Number(event.target.value))} /></label>
                        <p className="hint">Routes between ASIO applications run without a physical audio card. Default: 48000 Hz / 256 frames.</p>
                        {invalidSoftwareFormat && <p role="alert">Use an integer rate from 8000 to 384000 Hz and quantum from 16 to 8192 frames.</p>}
                    </> : <p className="hint">ASIO master: {selectedPhysical?.name || 'No driver selected'}. <button type="button" onClick={() => setSetupTab('asio')}>Choose ASIO driver</button></p>}
                    {configuration?.physicalDriverId && <>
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
                    <p className="setup-description">Choose the physical interface used by the routing engine.</p>
                    {softwareClock ? <p>Software clock selected. <button type="button" onClick={() => setSetupTab('clock')}>Configure master clock</button></p> :
                        incompatiblePhysicalRoutes.length > 0 ? <p className="hint">Choose the replacement driver in the warning above, or keep the running driver.</p> :
                        <label className="field">Selected driver<select aria-label="Physical ASIO driver" disabled={configurationLocked} value={configuration?.physicalDriverId || ''}
                            onChange={event => selectPhysicalDriver(event.target.value)}><option value="">None (engine stopped)</option>
                            {physicalDrivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                        </select></label>}
                    {!softwareClock && <p className="hint">Set sample rate and block size in <button type="button" onClick={() => setSetupTab('clock')}>Clock</button>.</p>}
                    <div className="setup-heading"><div><h3>Application channel profiles</h3></div>
                        <span className="setup-state applied">{confirmedProfiles.length} saved</span></div>
                    <p className="setup-description">Channel changes take effect when the application reopens ASIO.</p>
                    {profilesError && <div className="error-panel" role="alert">{profilesError}</div>}
                    {profilesNotice && <div className="notice" role="status">{profilesNotice}</div>}
                    {profilesLoading ? <p className="hint">Loading profiles from the API…</p> : applicationProfiles && <>
                        <div className="profile-table-scroll">
                            <table className="application-profile-table">
                                <thead><tr><th>Executable</th><th>Input channels</th><th>Output channels</th></tr></thead>
                                <tbody>
                                    {applicationProfiles.map((profile, index) => <tr key={`${profile.processName}-${index}`}>
                                        <td>{profile.processName}</td>
                                        <td>{profile.inputChannels}</td>
                                        <td>{profile.outputChannels}</td>
                                    </tr>)}
                                    {!applicationProfiles.length && <tr><td colSpan="3">No application profiles configured.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" onClick={() => setActiveView('channels')}>Open Routing to configure a process</button>
                    </>}
                </section>}

                {activeView === 'channels' && <div className={`apply-bar${configurationDirty ? ' pending' : ''}`} role="status" aria-label="Routing configuration" aria-live="polite">
                    <span>{hardwareTransfer ? 'Connection transfer needs attention — use the recovery options above.' : incompatiblePhysicalRoutes.length > 0
                        ? 'Driver change blocked — resolve the old hardware connections above.' : configurationDirty
                        ? 'Pending changes — Apply configuration to activate the draft; audio routing will briefly pause.'
                        : 'Configuration applied — saved routes match the engine. Check active counts below.'}</span>
                    <button className="apply-configuration" onClick={applyConfiguration}
                        disabled={!apiState || !configuration || !configurationDirty || configurationLocked || !!hardwareTransfer || invalidSoftwareFormat || incompatiblePhysicalRoutes.length > 0}>Apply configuration</button>
                    {configurationDirty && <button type="button" className="discard-draft" onClick={discardDraft}
                        disabled={configurationLocked || !!hardwareTransfer}>Discard pending edits</button>}
                </div>}

                {activeView === 'configuration' && apiState?.apiVersion === '1.1' && <section className="section setup-panel" id="setup-wasapi" role="tabpanel" aria-labelledby="setup-tab-wasapi" hidden={setupTab !== 'wasapi'} aria-label="Windows audio bridges">
                    <h2>Windows audio</h2>
                    <p className="setup-description">Connect Windows devices or audio playing in Windows applications.</p><SectionTabs id="wasapi" label="Windows audio topics" value={wasapiTab} onChange={setWasapiTab} tabs={[{id:'devices',label:'Devices and applications'},{id:'status',label:'Live status'},{id:'help',label:'Help'}]} />
                    <div className="subtopic-panel" id="wasapi-panel-devices" role="tabpanel" aria-labelledby="wasapi-tab-devices" hidden={wasapiTab !== 'devices'}>
                    <div className="analysis-actions">
                        <button type="button" onClick={() => setActiveView('channels')}>Open Routing for Windows audio</button>
                        <button type="button" disabled={configurationLocked || !!hardwareTransfer} onClick={() => setBridgeDialog({ kind: 'add' })}>Create bridge</button>
                        <button type="button" disabled={bridgeInventoryBusy || !window.vasio.getWasapiDevices} onClick={refreshBridgeInventory}>Refresh Windows endpoints</button></div>
                    {apiState.wasapiInventoryError && <p role="alert">Windows endpoint discovery: {apiState.wasapiInventoryError}</p>}
                    {!(configuration?.wasapiBridges || []).length && <p>No Windows audio bridges configured.</p>}
                    {(configuration?.wasapiBridges || []).map(bridge => <article className="application-channel-card" key={bridge.id}>
                        <h3>{bridge.id} · {wasapiBridgeLabel(bridge.kind)}</h3><BridgeStatus compact bridge={bridge} runtime={apiState.wasapiBridges?.find(item => item.id === bridge.id)} devices={apiState.wasapiDevices || []} />
                        <div className="analysis-actions"><button type="button" disabled={configurationLocked || !!hardwareTransfer} onClick={() => setBridgeDialog({ kind: 'edit', bridge })}>Configure {bridge.id}</button>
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
                    </div>
                    <div className="subtopic-panel" id="wasapi-panel-status" role="tabpanel" aria-labelledby="wasapi-tab-status" hidden={wasapiTab !== 'status'}>
                        <div className="section-heading"><h3>Stream monitoring</h3><ContextHelp topic="wasapi-status" onOpen={setHelpTopic} label="Read the stream counters" /></div>
                        {!(configuration?.wasapiBridges || []).length && <p>No bridges configured. Add a device in Devices and bridges.</p>}
                        {(configuration?.wasapiBridges || []).map(bridge => <article className="bridge-status-card" key={bridge.id}><h3>{bridge.id}</h3><BridgeStatus bridge={bridge} runtime={apiState.wasapiBridges?.find(item => item.id === bridge.id)} devices={apiState.wasapiDevices || []} onHelp={setHelpTopic} /></article>)}
                    </div>
                    <div className="subtopic-panel topic-help" id="wasapi-panel-help" role="tabpanel" aria-labelledby="wasapi-tab-help" hidden={wasapiTab !== 'help'}><AudioHelpContent topic="wasapi" /></div>
                </section>}
                {activeView === 'channels' && <section className="section routing-workspace-section">
                    <RoutingPatchbay darkMode={darkMode} sourceGroups={patchbayGroups.sources}
                        destinationGroups={patchbayGroups.destinations} routes={configuration?.routes || []}
                        clientRoutings={apiState?.clientRoutings || []}
                        testSignal={apiState?.testSignal}
                        onAddSignalGenerator={() => setSignalGeneratorAdded(true)}
                        onStartTestSignal={() => setTestSignal('audio.testSignal.start')}
                        onStopTestSignal={() => setTestSignal('audio.testSignal.stop')}
                        confirmedRoutes={confirmedRoutes} activeRoutes={apiState?.routes || []}
                        meters={meters} onToggleRoute={toggleRoute} onReconnectRoute={reconnectRoute} selectedRouteId={selectedRouteId}
                        routeVisuals={routeVisuals} onChangeRouteVisual={updateRouteVisual}
                        onBulkChangeRouteVisuals={updateManyRouteVisuals}
                        onSelectRoute={setSelectedRouteId} onEditRoute={editRoute}
                        profiles={confirmedProfiles} onAssignProfile={assignProfileToProcess}
                        onShowProfiles={() => setProfileCatalogOpen(true)}
                        onRemoveProcessConfiguration={removeProcessConfiguration}
                        onTransferProcessConnections={moveProcessConnections}
                        onCreateConnection={processName => setRoutingDialog({ kind: 'add', processName })}
                        onShowProcessDetail={processName => setRoutingDialog({ kind: 'process', processName })}
                        onShowClientPerformance={(driverId, pid) => {
                            setPerformanceClient({ driverId, pid });
                            setPerformanceTab('applications');
                            setActiveView('performance');
                        }}
                        onCreateBridge={apiState?.apiVersion === '1.1' ? () => setBridgeDialog({ kind: 'add' }) : undefined}
                        onShowNativeAudio={() => setNativeDialogOpen(true)}
                        onConfigurePwar={window.vasio.pwarModuleInstalled ? () => setPwarDialogOpen(true) : undefined}
                        onEditBridge={id => setBridgeDialog({ kind: 'edit', bridge: configuration.wasapiBridges.find(item => item.id === id) })}
                        onRemoveBridge={id => setBridgeDialog({ kind: 'remove', bridge: configuration.wasapiBridges.find(item => item.id === id) })}
                        isConnectionAllowed={bridgeConnectionAllowed}
                        disabled={configurationLocked} />
                </section>}
                {activeView === 'channels' && routingDialog && createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget) setRoutingDialog(null);
                }}><div className="routing-dialog" role="dialog" aria-modal="true" aria-label={routingDialog.kind === 'add' ? 'Add a connection' : 'Process and channel detail'}>
                    <div className="routing-dialog-heading"><h2>{routingDialog.kind === 'add' ? 'Add a connection' : 'Process and channel detail'}</h2>
                        <button type="button" onClick={() => setRoutingDialog(null)}>Close</button></div>
                    {routingDialog.kind === 'add' ? <QuickRouting sourceGroups={patchbayGroups.sources}
                        destinationGroups={patchbayGroups.destinations} routes={configuration?.routes || []}
                        onAddRoutes={addRoutes} resolveEndpointId={stableEndpointId}
                        isConnectionAllowed={bridgeConnectionAllowed}
                        preferredProcessName={routingDialog.processName || ''}
                        disabled={configurationLocked} /> : <>
                    <p className="hint">“Open” shows channels advertised by the application. “Routed” shows channels connected in the displayed configuration. Open channels are not routed automatically.</p>
                    {applicationChannelSummaries.filter(client => !routingDialog.processName || client.processName.toLocaleLowerCase() === routingDialog.processName.toLocaleLowerCase()).length === 0 ? <p className="hint">No application channels are currently open.</p> :
                        <div className="application-channel-list">
                            {applicationChannelSummaries.filter(client => !routingDialog.processName || client.processName.toLocaleLowerCase() === routingDialog.processName.toLocaleLowerCase()).map(client => <article className="application-channel-card" key={client.pid}>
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



                {activeView === 'channels' && profileCatalogOpen && createPortal(<div className="routing-dialog-backdrop profile-catalog-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget) setProfileCatalogOpen(false);
                }}><section className="routing-dialog profile-catalog-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-catalog-title" tabIndex="-1">
                    <div className="routing-dialog-heading"><div><h2 id="profile-catalog-title">Saved profiles</h2>
                        <p className="profile-catalog-description">Add or remove saved application blocks from the routing graph. Connected applications stay visible.</p></div>
                        <button type="button" autoFocus onClick={() => setProfileCatalogOpen(false)}>Close</button></div>
                    {profilesLoading ? <p className="profile-catalog-empty">Loading profiles…</p> : confirmedProfiles.length ?
                        <ul className="profile-catalog-list">{confirmedProfiles.map(profile => {
                            const key = profile.processName.trim().toLocaleLowerCase();
                            const active = activeProfileNames.has(key);
                            const shown = shownProfileNames.has(key);
                            return <li key={key}>
                                <div className="profile-catalog-entry">
                                    <span className={`profile-catalog-state ${active ? 'connected' : 'inactive'}`} aria-hidden="true" />
                                    <span className="profile-catalog-name" title={profile.processName}>{profile.processName}</span>
                                    <span className={`profile-catalog-status ${active ? 'connected' : 'inactive'}`}>{active ? 'Connected' : 'Inactive'}</span>
                                </div>
                                <button type="button" className="profile-catalog-action" disabled={active}
                                    aria-pressed={active || shown}
                                    onClick={() => setShownProfileNames(current => {
                                        const next = new Set(current);
                                        if (next.has(key)) next.delete(key); else next.add(key);
                                        return next;
                                    })}>
                                    {active ? 'Always shown' : shown ? 'Remove from routing' : 'Add to routing'}
                                </button>
                            </li>;
                        })}</ul> : <p className="profile-catalog-empty">No saved profiles</p>}
                </section></div>, document.body)}

                {activeView === 'channels' && pwarDialogOpen && <PwarDialog
                    clients={(apiState?.virtualDrivers || []).flatMap(driver => driver.clients || [])}
                    activeRoutes={apiState?.routes || []}
                    connected={!connectionError} locked={configurationLocked || !!hardwareTransfer}
                    onClose={() => setPwarDialogOpen(false)} />}
                {activeView === 'channels' && nativeDialogOpen && <NativeAudioDialog status={apiState?.nativeAudio}
                    connected={!connectionError} onClose={() => setNativeDialogOpen(false)} />}
                {bridgeDialog && <BridgeDialog key={`${bridgeDialog.kind}:${bridgeDialog.bridge?.id || ''}`} dialog={bridgeDialog}
                    bridges={configuration?.wasapiBridges || []} routes={configuration?.routes || []}
                    devices={apiState?.wasapiDevices || []} runtime={apiState?.wasapiBridges?.find(item => item.id === bridgeDialog.bridge?.id)}
                    processes={apiState?.windowsAudioApplications || []} processInventoryBusy={processInventoryBusy}
                    processLoopbackSupported={apiState?.capabilities?.wasapiProcessLoopback === true}
                    processInventoryError={processInventoryError} onRefreshProcesses={refreshWasapiProcesses}
                    inventoryError={apiState?.wasapiInventoryError} onHelp={setHelpTopic} disabled={configurationLocked || !!hardwareTransfer}
                    onClose={() => setBridgeDialog(null)} onSave={bridge => {
                        updateDraft(current => ({ ...current, wasapiBridges: [...(current.wasapiBridges || []).filter(item => item.id !== bridge.id), bridge] }));
                        setBridgeDialog(null);
                    }} onRemove={id => {
                        updateDraft(current => ({ ...current, wasapiBridges: current.wasapiBridges.filter(item => item.id !== id),
                            routes: current.routes.filter(route => ![route.sourceEndpointId, route.destinationEndpointId].some(endpoint => endpoint.startsWith(`wasapi:${id}:`))) }));
                        setBridgeDialog(null);
                    }} />}
                {activeView === 'configuration' && <div className="analysis-actions setup-footer"><button className="apply-configuration" onClick={applyConfiguration} disabled={!apiState || !configuration || configurationLocked || !!hardwareTransfer || invalidSoftwareFormat || incompatiblePhysicalRoutes.length > 0}>
                    Apply configuration
                </button>{configurationDirty && <button type="button" className="discard-draft" onClick={discardDraft}
                    disabled={configurationLocked || !!hardwareTransfer}>Discard pending edits</button>}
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
            {runtime?.state === 'retrying' && <p role="status">Retry {runtime.retryAttempt} in {runtime.retryInMs} ms</p>}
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

function BridgeDialog({ dialog, bridges, routes, devices, runtime, processes, processInventoryBusy, processLoopbackSupported, processInventoryError, onRefreshProcesses, inventoryError, disabled, onClose, onSave, onRemove, onHelp }) {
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
    const usedRoutes = routes.filter(route => [route.sourceEndpointId, route.destinationEndpointId].some(id => id.startsWith(`wasapi:${draft.id}:`)));
    const processLoopback = draft.kind === 'processLoopback';
    const processNames = [...new Set(processes.map(process => process.displayName).filter(Boolean))];
    const modeLocked = dialog.kind !== 'add' && usedRoutes.length > 0;
    const canUseProcessLoopback = processLoopbackSupported || dialog.bridge?.kind === 'processLoopback';
    const deviceModes = [
        { id: 'capture', title: 'Windows input → Timox', description: 'Microphone or line input enters the graph.', icon: 'input' },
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
            {dialog.kind === 'remove' ? <><p>Remove {draft.id} and {usedRoutes.length} saved connection{usedRoutes.length === 1 ? '' : 's'}? This takes effect when you apply the configuration.</p>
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
                            <input type="radio" name="wasapi-bridge-scope" checked={processLoopback} onChange={() => selectKind('processLoopback')} />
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
                    <label className="field"><span className="sr-only">Executable name with active Windows audio</span><select aria-label="Executable group" disabled={disabled || processInventoryBusy}
                        value={draft.processName || ''}
                        onChange={event => setDraft(current => ({ ...current, processName: event.target.value, processId: undefined,
                            processCreationTime: undefined, processImagePath: undefined, enabled: event.target.value ? true : current.enabled }))}>
                        <option value="">Select an executable with active audio</option>
                        {draft.processName && !processNames.some(name => name.toLowerCase() === draft.processName.toLowerCase()) &&
                            <option value={draft.processName}>{draft.processName} (not detected)</option>}
                        {processNames.map(name => <option key={name.toLowerCase()} value={name}>
                            {name} · {processes.filter(process => process.displayName.toLowerCase() === name.toLowerCase()).length} live instance(s)
                        </option>)}
                    </select></label>
                    <div className="analysis-actions"><button type="button" disabled={disabled || processInventoryBusy || !onRefreshProcesses}
                        onClick={onRefreshProcesses}>{processInventoryBusy ? 'Scanning…' : 'Refresh active apps'}</button>
                        {processInventoryError && <p role="alert">{processInventoryError}</p>}</div>
                    {draft.processName && <details className="bridge-technical"><summary>Selected process group</summary><code>{draft.processName} · {processes.filter(process => process.displayName.toLowerCase() === draft.processName.toLowerCase()).map(process => process.processId).join(', ') || 'no live instances'}</code></details>}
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
                <button type="button" disabled={disabled || !valid} onClick={save}>Save bridge to draft</button>
            </>}
        </div></div>, document.body);
}

function ChannelMeter({ endpoint, meter }) {
    const peak = typeof meter?.peakDbfs === 'number' ? meter.peakDbfs : null;
    const visiblePeak = peak === null ? -60 : Math.max(-60, Math.min(0, peak));
    const width = peak === null ? 0 : ((visiblePeak + 60) / 60) * 100;
    return <div className="channel-meter" aria-label={`${endpoint.name}: ${peak === null ? 'measurement pending' : `${peak.toFixed(1)} dBFS`}`}>
        <span title={endpoint.name}>{endpoint.name}</span>
        <div className="meter-track" role="meter" aria-valuemin="-60" aria-valuemax="0"
            aria-valuenow={peak === null ? -60 : visiblePeak}
            aria-valuetext={peak === null ? 'Measurement pending' : `${peak.toFixed(1)} dBFS`}>
            <i style={{ width: `${width}%` }} />
        </div>
        <output>{peak === null ? 'Pending' : `${peak.toFixed(1)} dBFS`}</output>
    </div>;
}

export default App;
