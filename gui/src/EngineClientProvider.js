import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { engineClient } from './engine-client';
import { describeEndpoint, indexAudioEndpoints } from './audio-capabilities';
const { configurationFromState, deviceTopologyKey, mergeClientObservations } = require('./api-contract');
const { mergeConfigurationDraft } = require('./configuration-merge');

const EngineSessionContext = createContext(null);

export function EngineClientProvider({ applicationProductName, children }) {
    const [connectionError, setConnectionError] = useState('Connecting to engine…');
    const [apiState, setApiState] = useState(null);
    const connectionGeneration = useRef(0);
    const stateReadSequence = useRef(0);
    const lastStateRead = useRef(null);
    const [configuration, setConfiguration] = useState(null);
    const [pwarClient, setPwarClient] = useState(null);
    const [engine, setEngine] = useState(null);
    const [applicationProfiles, setApplicationProfiles] = useState(null);
    const [confirmedProfiles, setConfirmedProfiles] = useState([]);
    const [profilesLoading, setProfilesLoading] = useState(true);
    const [profilesError, setProfilesError] = useState('');
    const [notice, setNotice] = useState('');
    const [applying, setApplying] = useState(false);
    const [routingStatus, setRoutingStatus] = useState({ state: 'applied', message: 'Routing changes apply immediately.' });
    const routingQueue = useRef({ tail: Promise.resolve(), pending: 0 });
    const [rawMeters, setMeters] = useState({});
    const endpointIndex = useMemo(() => indexAudioEndpoints(apiState), [apiState]);
    const observedEndpoints = useRef(endpointIndex);
    useEffect(() => { observedEndpoints.current = endpointIndex; }, [endpointIndex]);
    const meters = useMemo(() => {
        const unavailable = (apiState?.virtualDrivers || []).flatMap(driver => (driver.clients || [])
            .filter(client => client.activity?.available === false || client.activity?.successfulExchangeCount === 0 ||
                ['initialized', 'buffers-ready', 'stopped', 'detached'].includes(client.activity?.state))
            .map(client => ({ driverId: driver.id, processId: client.pid })));
        return Object.fromEntries(Object.entries(rawMeters).map(([id, meter]) => {
            const port = describeEndpoint(id, endpointIndex);
            return [id, port.direction === 'output' && unavailable.some(client =>
                client.driverId === port.driverId && client.processId === port.processId)
                ? { ...meter, peakDbfs: null, shortTermLufs: null, displayPeakDbfs: null } : meter];
        }));
    }, [rawMeters, apiState?.virtualDrivers, endpointIndex]);
    const [transportHistory, setTransportHistory] = useState([]);
    const [performanceHistory, setPerformanceHistory] = useState([]);
    const [selectedStereoPairId, setSelectedStereoPairId] = useState('');
    const [correlation, setCorrelation] = useState({ state: 'stopped', correlation: null });
    const [correlationHistory, setCorrelationHistory] = useState([]);
    const [apiEvents, setApiEvents] = useState([]);
    const metersRef = useRef({});
    const apiStateRef = useRef(null);
    useEffect(() => { apiStateRef.current = apiState; }, [apiState]);
    // Histories sample the measurement streams at the cadence of the timeline, without a timer.
    const lastPerformanceSample = useRef(0);
    const lastTransportSample = useRef({});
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

    const recordPerformanceState = useCallback(state => {
        const window = state.performanceMeasurements?.enabled ? state.performanceMeasurements.window : null;
        const index = indexAudioEndpoints(state);
        const routedPids = new Set((state.routes || []).flatMap(route =>
            [route.sourceEndpointId, route.destinationEndpointId].map(id =>
                describeEndpoint(id, index).processId).filter(Boolean)));
        const clients = (state.virtualDrivers?.flatMap(driver => driver.clients || []) || [])
            .filter(client => routedPids.has(client.pid));
        const clientCounters = (state.virtualDrivers || []).flatMap(driver => (driver.clients || []).flatMap(client =>
            client.activity?.available && client.activity.stable ? [{ driverId: driver.id, pid: client.pid,
                processName: client.processName, callbackCount: client.activity.callbackCount,
                exchangedFrames: client.activity.exchangedFrames }] : []));
        if (!state.bufferHealth && !window && !clientCounters.length && !clients.some(client => typeof client.processCpuPercent === 'number')) return;
        lastPerformanceSample.current = Date.now();
        setPerformanceHistory(current => [...current, {
            time: Date.now(),
            sampleRate: state.engine?.sampleRate,
            bufferFrames: state.engine?.bufferFrames,
            bufferHealth: state.bufferHealth,
            clientCounters,
            clients: clients.map(client => ({ pid: client.pid, processName: client.processName,
                cpuPercent: client.processCpuPercent ?? null,
                hostCallback: window?.clients?.find(item => item.processId === client.pid)?.hostCallback ?? null }))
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
        const sequence = ++stateReadSequence.current;
        const state = await engineClient.getState();
        if (generation !== connectionGeneration.current) return;
        const previousRead = lastStateRead.current;
        if (previousRead?.generation === generation &&
            ((Number.isInteger(state.configurationRevision) &&
                state.configurationRevision < previousRead.state.configurationRevision) ||
            (state.configurationRevision === previousRead.state.configurationRevision && sequence < previousRead.sequence)))
            return previousRead.state;
        lastStateRead.current = { generation, sequence, state };
        updateMeterTopology(state);
        recordPerformanceState(state);
        const confirmedConfiguration = configurationFromState(state);
        const previousConfirmed = lastConfirmedConfiguration.current;
        const previousBase = draftBaseConfiguration.current || previousConfirmed;
        setApiState(current => ({
            ...state,
            windowsAudioApplications: current?.windowsAudioApplications || [],
            windowsAudioApplicationInventoryError: current?.windowsAudioApplicationInventoryError || null
        }));
        setEngine(state.engine);
        setConfiguration(current => {
            if (resetDraft || !current || !previousBase) {
                draftBaseConfiguration.current = confirmedConfiguration;
                return confirmedConfiguration;
            }
            try {
                const merged = mergeConfigurationDraft(previousBase, current, confirmedConfiguration);
                draftBaseConfiguration.current = confirmedConfiguration;
                return merged;
            } catch (error) {
                setNotice(`${error.message} Your pending changes have been kept.`);
                return current;
            }
        });
        lastConfirmedConfiguration.current = confirmedConfiguration;
        setSelectedStereoPairId(current => state.stereoPairs?.some(pair => pair.id === current) ? current : '');
        return state;
    }, [recordPerformanceState, updateMeterTopology]);

    // Events that change the state read it once; events arriving during a read cause one more read.
    const refreshing = useRef(null);
    const refreshAgain = useRef(false);
    const requestRefresh = useCallback(() => {
        if (refreshing.current) { refreshAgain.current = true; return; }
        refreshing.current = refreshState()
            .catch(error => setConnectionError(error.message))
            .finally(() => {
                refreshing.current = null;
                if (refreshAgain.current) { refreshAgain.current = false; requestRefresh(); }
            });
    }, [refreshState]);

    const refreshApplicationProfiles = useCallback(async () => {
        setProfilesLoading(true);
        setProfilesError('');
        try {
            const result = await engineClient.getApplicationProfiles();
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
        if (!engineClient.supports('subscribeEvents')) {
            setConnectionError(`Launch ${applicationProductName} to access the audio engine.`);
            return undefined;
        }
        const unsubscribeEvents = engineClient.subscribeEvents(message => {
            if (['engine.status', 'devices.changed', 'routes.changed', 'engine.error', 'audio.meter', 'audio.correlation', 'audio.testSignal.changed', 'audio.recording.changed', 'audio.stereoPairs.changed', 'supervision.observations', 'client.routing.changed', 'audio.performance'].includes(message.event))
                setApiEvents(current => [...current, { time: new Date().toISOString(), event: message.event, payload: message.payload }].slice(-500));
            if (message.event === 'engine.status') {
                setEngine(message.payload);
                if (message.payload.state !== 'running') { metersRef.current = {}; setMeters({}); }
                // A controller change (bridges, native audio, routes, errors): read the state once.
                requestRefresh();
            }
            if (message.event === 'clients.activity') {
                const merge = current => current && ({ ...current, virtualDrivers: (current.virtualDrivers || []).map(driver => ({
                    ...driver, clients: (driver.clients || []).map(client => {
                        const live = message.payload.clients.find(item => item.pid === client.pid);
                        return live ? { ...client, ...live } : client;
                    }) })) });
                const merged = merge(apiStateRef.current);
                setApiState(merge);
                if (merged && Date.now() - lastPerformanceSample.current >= 5000) recordPerformanceState(merged);
            }
            if (message.event === 'pwar.client.status') setPwarClient(message.payload);
            if (message.event === 'audio.performance')
                setApiState(current => current && ({ ...current, ...message.payload }));
            if (message.event === 'devices.changed') {
                updateMeterTopology(message.payload);
                setApiState(current => current && ({ ...current, ...message.payload }));
            }
            if (message.event === 'supervision.observations')
                setApiState(current => mergeClientObservations(current, message.payload));
            if (message.event === 'routes.changed') {
                requestRefresh();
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
                const port = describeEndpoint(message.payload.endpointId, observedEndpoints.current);
                const key = `${port.processId}:${port.direction}`;
                if (port.driverId === 'TimoxVasio' && port.processId != null &&
                        now - (lastTransportSample.current[key] || 0) >= 5000) {
                    lastTransportSample.current[key] = now;
                    setTransportHistory(current => [...current, { time: now, key, pid: port.processId,
                        direction: port.direction, underruns: meter.underruns, overruns: meter.overruns }].slice(-7200));
                }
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
                if (engineClient.pwarModuleInstalled) engineClient.getPwarClient().then(response => {
                    if (!disposed && response.status >= 200 && response.status < 300) setPwarClient(response.body.client);
                }).catch(() => {});
                setConnectionError('');
                disconnectListener = engineClient.onEngineConnection(status => {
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
                diagnosticListener = engineClient.onEngineDiagnostic(message => {
                    setNotice(message);
                    setApiEvents(current => [...current, { time: new Date().toISOString(), event: 'engine.diagnostic', payload: { message } }].slice(-500));
                });
                const unsubscribeDisconnect = engineClient.onDisconnect(() => {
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
    }, [applicationProductName, recordPerformanceState, refreshApplicationProfiles, refreshState, requestRefresh, updateMeterTopology]);

    const confirmedDraft = apiState ? configurationFromState(apiState) : null;
    const configurationDirty = !!(confirmedDraft && configuration &&
        JSON.stringify(configuration) !== JSON.stringify(confirmedDraft));
    let pendingChangeCount = 0;
    if (configurationDirty) {
        const fields = new Set([...Object.keys(configuration), ...Object.keys(confirmedDraft)]);
        fields.delete('routes');
        for (const field of fields) {
            if (JSON.stringify(configuration[field]) !== JSON.stringify(confirmedDraft[field])) pendingChangeCount++;
        }
        const routeKey = route => JSON.stringify([route.sourceEndpointId, route.destinationEndpointId]);
        const savedRoutes = new Map(confirmedDraft.routes.map(route => [routeKey(route), route]));
        for (const route of configuration.routes) {
            const key = routeKey(route);
            if (JSON.stringify(route) !== JSON.stringify(savedRoutes.get(key))) pendingChangeCount++;
            savedRoutes.delete(key);
        }
        pendingChangeCount += savedRoutes.size;
    }
    const configurationLocked = applying || engine?.state === 'reconfiguring';

    // Keep this draft and its base together while an Apply is waiting for the engine.
    const draftBase = draftBaseConfiguration.current;
    const mergeDraftWith = latest => mergeConfigurationDraft(draftBase || latest, configuration, latest);
    const resetDraft = saved => {
        draftBaseConfiguration.current = saved;
        setConfiguration(saved);
    };

    const applyRouting = update => {
        routingQueue.current.pending++;
        setApplying(true);
        setRoutingStatus({ state: 'applying', message: 'Applying routing immediately…' });
        const run = async () => {
            const time = new Date().toISOString();
            try {
                for (let attempt = 0; attempt < 2; attempt++) {
                    const latestState = await engineClient.getState();
                    const latest = configurationFromState(latestState);
                    const next = update(latest);
                    const routes = next.routes;
                    if (JSON.stringify(next) === JSON.stringify(latest)) {
                        await refreshState();
                        setRoutingStatus({ state: 'applied', message: 'Routing unchanged. Changes apply immediately.' });
                        return { time, message: 'Routing Control: command left the routing unchanged.' };
                    }
                    try {
                        // Routing uses the confirmed device settings, never a pending device edit.
                        await engineClient.applyConfiguration({ ...next,
                            ...(Number.isInteger(latestState.configurationRevision)
                                ? { expectedConfigurationRevision: latestState.configurationRevision } : {}) });
                    } catch (error) {
                        if (!attempt && (error.code === 'CONFIGURATION_CONFLICT' || error.message.includes('CONFIGURATION_CONFLICT'))) continue;
                        throw error;
                    }
                    const confirmed = await refreshState();
                    if (!confirmed) throw new Error('Engine disconnected before routing was confirmed.');
                    const before = new Map(latest.routes.map(route => [route.id, route]));
                    const after = new Map(routes.map(route => [route.id, route]));
                    // The requester checks the links it touched: requested routes present as sent, removed routes absent.
                    const applied = new Map(configurationFromState(confirmed).routes.map(route => [route.id, route]));
                    const sameRoute = (a, b) => !!a && !!b && ['sourceEndpointId', 'destinationEndpointId', 'gainDb', 'mute']
                        .every(field => a[field] === b[field]);
                    if (routes.some(route => !sameRoute(route, before.get(route.id)) && !sameRoute(route, applied.get(route.id))) ||
                        latest.routes.some(route => !after.has(route.id) && applied.has(route.id)))
                        throw new Error('the engine did not execute the requested routing change.');
                    const added = routes.filter(route => !before.has(route.id)).length;
                    const removed = latest.routes.filter(route => !after.has(route.id)).length;
                    const modified = routes.filter(route => before.has(route.id) &&
                        JSON.stringify(route) !== JSON.stringify(before.get(route.id))).length;
                    const bridgesChanged = JSON.stringify(latest.wasapiBridges) !== JSON.stringify(next.wasapiBridges);
                    const message = `Routing Control applied immediately: ${added} added, ${removed} removed, ${modified} modified.` +
                        (bridgesChanged ? ' Windows audio bridges updated.' : '') +
                        (routes.length && !confirmed.routes.length ? ' Saved; waiting for available application channels.' : '');
                    setRoutingStatus({ state: 'applied', message });
                    setNotice(message);
                    setApiEvents(current => [...current, { time, event: 'routing.applied',
                        payload: { added, removed, modified, routes } }].slice(-500));
                    return { time, message };
                }
            } catch (error) {
                const message = `Routing change failed: ${error.message}`;
                await refreshState().catch(() => {});
                setRoutingStatus({ state: 'failed', message });
                setNotice(message);
                setApiEvents(current => [...current, { time, event: 'routing.failed', payload: { message } }].slice(-500));
                return { time, message };
            } finally {
                routingQueue.current.pending--;
                setApplying(routingQueue.current.pending > 0);
            }
        };
        routingQueue.current.tail = routingQueue.current.tail.then(run, run);
        return routingQueue.current.tail;
    };

    const applyConfiguration = async ({ hardwareTransfer, invalidSoftwareFormat, incompatiblePhysicalRoutes, onApplied }) => {
        if (!configuration || configurationLocked || hardwareTransfer || invalidSoftwareFormat) return;
        if (incompatiblePhysicalRoutes.length) {
            setNotice('Use “Back up and apply driver configuration” to resolve connections to the previous driver.');
            return;
        }
        setApplying(true);
        setNotice('Applying configuration…');
        try {
            const latestState = await engineClient.getState();
            const latestConfiguration = configurationFromState(latestState);
            const merged = mergeDraftWith(latestConfiguration);
            await engineClient.applyConfiguration(Number.isInteger(latestState.configurationRevision)
                ? { ...merged, expectedConfigurationRevision: latestState.configurationRevision }
                : merged);
            const confirmed = await refreshState({ resetDraft: true });
            await onApplied();
            setNotice(confirmed.engine.state === 'running'
                ? 'Configuration applied. Audio engine running.'
                : confirmed.engine.state === 'idle' && merged.routes.length === 0
                    ? 'Configuration applied. The audio engine starts when an application uses TimoxVasio.'
                : ['idle', 'stopped'].includes(confirmed.engine.state) && !confirmed.routes.length
                    ? 'Configured routes are waiting for their application channels to open.'
                : `Configuration applied. Audio engine ${confirmed.engine.state}.`);
        } catch (error) {
            setNotice(error.message);
        } finally {
            setApplying(false);
        }
    };

    return <EngineSessionContext.Provider value={{
        connectionError, apiState, setApiState, engine, pwarClient, configuration, setConfiguration, resetDraft, mergeDraftWith,
        configurationDirty, pendingChangeCount, configurationLocked, applyConfiguration, applyRouting, routingStatus, applying, setApplying, notice, setNotice,
        applicationProfiles, setApplicationProfiles, confirmedProfiles, setConfirmedProfiles,
        profilesLoading, profilesError, setProfilesError, refreshState,
        meters, transportHistory, setTransportHistory, performanceHistory, setPerformanceHistory,
        selectedStereoPairId, setSelectedStereoPairId, correlation, correlationHistory, setCorrelationHistory, apiEvents
    }}>{children}</EngineSessionContext.Provider>;
}

export const useEngineSession = () => useContext(EngineSessionContext);
