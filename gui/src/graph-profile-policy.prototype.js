// PROTOTYPE, not production code. It is imported only by its test and imports nothing.
// It models the rules proposed in
//   docs/plans/2026-12-10-conditions-application-automatique-profils.md (one profile, revised 2026-12-10) and
//   docs/plans/2026-12-10-choix-entre-profils.md (choice between several profiles of one application),
// on the model of branch feat/profile-graphs: a client is (pid, processStart); a profile is a graph
// (include/profile_graph.h) extended with the fields proposed by the study (revision, automatic, priority,
// anchorNodeId, format, node.match, node.physicalDriverId, node.endpointId, node.required).
// Nothing here exists in the engine yet: it is a model to check the scenarios without Windows.

// Anchor level of a live client for a profile's anchor node. The executable name never anchors alone:
// it is a precondition (a different name eliminates), never a sufficient signal.
export const ANCHOR = { NONE: null, AMBIGUOUS: -1, NAME_ONLY: 0, PARTIAL: 1, STRONG: 2, EXPLICIT: 3 };

const same = (a, b) => !!a && !!b && a.toLocaleLowerCase() === b.toLocaleLowerCase();
const basename = path => (path || '').split(/[\\/]/).pop();
const identityKey = item => `${item.pid}@${item.processStart}`;

// File identity recorded at save: the Authenticode publisher when the file is signed, otherwise its SHA-256.
function fileIdentity(client, match) {
    if (match.publisher) return client.publisher ? (same(client.publisher, match.publisher) ? 'same' : 'differs') : 'unknown';
    if (match.sha256) return client.sha256 ? (same(client.sha256, match.sha256) ? 'same' : 'differs') : 'unknown';
    return 'unknown';
}

// client: { pid, processStart, processName, imagePath?, publisher?, sha256?, launchName? }
// node:   { type: 'asio-client', targetApplication, match?: { imagePath?, publisher?, sha256?, launchName?, requireExplicit? } }
// Returns { level, detail } where detail explains a level below STRONG.
export function anchorLevel(client, node, liveClients) {
    if (!same(basename(client.processName), basename(node.targetApplication))) return { level: ANCHOR.NONE, detail: 'other-executable' };
    const match = node.match || {};
    if (match.launchName) // step 2 only: needs the driver to publish the launch name (TIMOXVASIO_CLIENT)
        return same(client.launchName, match.launchName) ? { level: ANCHOR.EXPLICIT, detail: 'launch-name' }
            : { level: ANCHOR.NONE, detail: 'other-launch-name' };
    if (match.requireExplicit) return { level: ANCHOR.NAME_ONLY, detail: 'generic-executable' };
    const others = liveClients.filter(other => identityKey(other) !== identityKey(client));
    const twin = client.imagePath ? others.some(other => same(other.imagePath, client.imagePath))
        : others.some(other => same(basename(other.processName), basename(client.processName)));
    if (twin) return { level: ANCHOR.AMBIGUOUS, detail: 'several-instances' };
    const samePath = !!match.imagePath && same(client.imagePath, match.imagePath);
    const file = fileIdentity(client, match);
    if (samePath && file === 'same') return { level: ANCHOR.STRONG, detail: 'path-and-file' };
    if (samePath) return { level: ANCHOR.PARTIAL, detail: file === 'differs' ? 'file-changed' : 'file-unknown' };
    if (file === 'same') return { level: ANCHOR.PARTIAL, detail: 'path-changed' };
    return { level: ANCHOR.NAME_ONLY, detail: 'name-only' };
}

const asioNodes = profile => profile.nodes.filter(node => node.type === 'asio-client');
const anchorNode = profile => profile.nodes.find(node => node.id === profile.anchorNodeId);
const isPhysical = node => node.type === 'physical-input' || node.type === 'physical-output';
const isWasapiDevice = node => node.type === 'wasapi-capture' || node.type === 'wasapi-render' || node.type === 'wasapi-endpoint-loopback';
const required = node => node.required !== false; // hardware nodes default to required, applications to optional
const PENDABLE = new Set(['device-absent', 'application-absent']);

// Evaluates one automatic profile for one client in the current situation. Hard criteria eliminate;
// the others only count in the tiers compared lexicographically by choose().
export function evaluateProfile(profile, client, situation) {
    const { engine, wasapiDevices = [], clients = [] } = situation;
    const anchor = anchorLevel(client, anchorNode(profile), clients);
    const result = { profile, anchor, eliminated: null, hardware: 0, applications: 0, bindings: [], unbound: [] };
    const eliminate = reason => { result.eliminated = result.eliminated || reason; };
    if (anchor.level === ANCHOR.NONE || anchor.level < ANCHOR.STRONG) eliminate('identity');
    if (profile.format && (profile.format.sampleRate !== engine.sampleRate || profile.format.bufferFrames !== engine.bufferFrames))
        eliminate('format-differs');
    result.bindings.push({ nodeId: profile.anchorNodeId, pid: client.pid, processStart: client.processStart });
    for (const node of profile.nodes) {
        if (node.id === profile.anchorNodeId || node.type === 'test-signal') continue;
        if (isPhysical(node)) {
            // Listed in the ASIO registry is not enough (an unplugged card stays listed): the driver must be
            // the one the engine runs, with enough channels. The engine never switches driver for a profile.
            const channels = node.type === 'physical-input' ? engine.physicalInputs : engine.physicalOutputs;
            const needed = node.type === 'physical-input' ? node.inputChannels : node.outputChannels;
            const running = engine.state === 'running' && engine.clockSource === 'asio' && engine.physicalDriverId === node.physicalDriverId;
            if (running && (channels || 0) >= needed) { result.hardware += 1; result.bindings.push({ nodeId: node.id, physicalDriverId: node.physicalDriverId }); }
            else if (required(node)) eliminate(running ? 'hardware-channels' : 'hardware-absent');
            else result.unbound.push(node.id);
        } else if (isWasapiDevice(node)) {
            const present = wasapiDevices.some(device => device.active && device.id === node.endpointId);
            if (present) { result.hardware += 1; result.bindings.push({ nodeId: node.id, endpointId: node.endpointId }); }
            else if (required(node)) eliminate('device-absent');
            else result.unbound.push(node.id);
        } else if (node.type === 'asio-client') {
            // Another application of the profile: it counts only when it is itself anchored (STRONG or more)
            // and is not the client being evaluated. Its absence never blocks unless the node is required.
            const found = clients.filter(other => identityKey(other) !== identityKey(client) &&
                anchorLevel(other, node, clients).level >= ANCHOR.STRONG);
            if (found.length === 1) { result.applications += 1; result.bindings.push({ nodeId: node.id, pid: found[0].pid, processStart: found[0].processStart }); }
            else if (node.required === true) eliminate('application-absent');
            else result.unbound.push(node.id);
        }
    }
    return result;
}

// Tiers compared in this order; a weaker tier never outweighs a stronger one.
const tiers = evaluation => [evaluation.hardware, evaluation.applications];
const compare = (a, b) => { for (let i = 0; i < 2; i += 1) if (tiers(a)[i] !== tiers(b)[i]) return tiers(b)[i] - tiers(a)[i]; return 0; };

// Part of the profile connections already in the current graph: shown to the user, never decisive.
export function overlap(evaluation, routes) {
    const ids = new Map(evaluation.bindings.map(binding => [binding.nodeId, binding]));
    const endpoint = (nodeId, direction, channel) => {
        const binding = ids.get(nodeId);
        if (!binding) return null;
        if (binding.pid) return `virtual:TimoxVasio:${binding.pid}@${binding.processStart}:${direction}:${channel}`;
        if (binding.physicalDriverId) { // physical:<id>:input|output:<ch>, as src/profile_graph_apply.cpp builds it
            const node = evaluation.profile.nodes.find(item => item.id === nodeId);
            return `physical:${binding.physicalDriverId}:${node.type === 'physical-input' ? 'input' : 'output'}:${channel}`;
        }
        return null;
    };
    const present = new Set(routes.map(route => `${route.sourceEndpointId}|${route.destinationEndpointId}`.toLocaleLowerCase()));
    const placed = evaluation.profile.connections.map(connection => [endpoint(connection.sourceNodeId, 'output', connection.sourceChannel),
        endpoint(connection.destinationNodeId, 'input', connection.destinationChannel)]).filter(([s, d]) => s && d);
    if (!placed.length) return 0;
    return placed.filter(([s, d]) => present.has(`${s}|${d}`.toLocaleLowerCase())).length / placed.length;
}

// Chooses among the eligible evaluations. Returns { winner } or { tie: [...] }.
// usePriority models open question Q3 (explicit user priority as the only tie-breaker).
export function choose(eligible, { usePriority = false } = {}) {
    const sorted = [...eligible].sort(compare);
    if (sorted.length === 1 || compare(sorted[0], sorted[1]) < 0) return { winner: sorted[0] };
    const tied = sorted.filter(evaluation => compare(evaluation, sorted[0]) === 0);
    if (usePriority) {
        const ranked = [...tied].sort((a, b) => (b.profile.priority || 0) - (a.profile.priority || 0));
        if ((ranked[0].profile.priority || 0) > (ranked[1].profile.priority || 0)) return { winner: ranked[0] };
    }
    return { tie: tied };
}

// Decision for one client. Evaluated on events only (client attached, client channels opened, client
// ended, Windows device added/removed, physical driver started/stopped, reconfiguration ended, profile
// saved, proposal answered), never on a timer. Returns
// { action: 'apply' | 'propose' | 'wait' | 'ignore', reason, profileId?, profileIds?, bindings?, unbound?, explanation }.
export function decide({ client, profiles, situation, options = {} }) {
    const { served = [], pendingProfileApplications = [], hardwareTransfer = false, routes = [], engine } = situation;
    const named = profiles.filter(profile => anchorNode(profile) &&
        same(basename(client.processName), basename(anchorNode(profile).targetApplication)));
    if (!named.length) return { action: 'ignore', reason: 'no-profile', explanation: [] };
    const automatic = named.filter(profile => profile.automatic);
    if (!automatic.length) return { action: 'ignore', reason: 'manual-only', explanation: [] };
    const evaluations = automatic.map(profile => evaluateProfile(profile, client, situation));
    const explanation = evaluations.map(evaluation => ({ profileId: evaluation.profile.id, anchor: evaluation.anchor.detail,
        eliminated: evaluation.eliminated, hardware: evaluation.hardware, applications: evaluation.applications,
        overlap: overlap(evaluation, routes) }));
    const eligible = evaluations.filter(evaluation => !evaluation.eliminated);
    const servedEntry = served.find(entry => identityKey(entry) === identityKey(client));
    if (servedEntry) {
        // Never replaced automatically: applying only adds, so a second profile would mix with the first.
        const current = evaluations.find(evaluation => evaluation.profile.id === servedEntry.profileId);
        const best = eligible.length ? choose(eligible, options) : {};
        if (best.winner && best.winner.profile.id !== servedEntry.profileId && (!current || current.eliminated || compare(best.winner, current) < 0))
            return { action: 'propose', reason: 'better-profile-available', profileId: best.winner.profile.id, explanation };
        return { action: 'ignore', reason: 'already-applied', profileId: servedEntry.profileId, explanation };
    }
    if (engine.state === 'reconfiguring' || hardwareTransfer || pendingProfileApplications.some(item => identityKey(item) === identityKey(client)))
        return { action: 'wait', reason: 'graph-busy', explanation };
    const anchored = evaluations.filter(evaluation => evaluation.anchor.level >= ANCHOR.STRONG);
    if (!anchored.length) {
        const best = evaluations.reduce((a, b) => ((b.anchor.level ?? -2) > (a.anchor.level ?? -2) ? b : a));
        return { action: 'propose', reason: 'identity-uncertain', detail: best.anchor.detail,
            profileIds: evaluations.map(evaluation => evaluation.profile.id), explanation };
    }
    if (!eligible.length) {
        if (anchored.some(evaluation => PENDABLE.has(evaluation.eliminated)))
            return { action: 'wait', reason: 'context-incomplete', explanation };
        const format = anchored.filter(evaluation => evaluation.eliminated === 'format-differs');
        if (format.length) return { action: 'propose', reason: 'format-differs', profileIds: format.map(e => e.profile.id), explanation };
        return { action: 'ignore', reason: 'no-eligible-profile', explanation };
    }
    const chosen = choose(eligible, options);
    if (chosen.tie) return { action: 'propose', reason: 'several-profiles', profileIds: chosen.tie.map(e => e.profile.id), explanation };
    const { winner } = chosen;
    const node = anchorNode(winner.profile);
    const countsDiffer = node.inputChannels !== client.announcedInputChannels || node.outputChannels !== client.announcedOutputChannels;
    // Channels are imposed without a reset only before the host opened its buffers (choice at attachment).
    if (countsDiffer && client.buffersOpen && !options.allowAutomaticReset)
        return { action: 'propose', reason: 'adaptation-required', profileId: winner.profile.id, explanation };
    return { action: 'apply', reason: 'chosen', profileId: winner.profile.id, profileRevision: winner.profile.revision,
        bindings: winner.bindings, unbound: winner.unbound, announceChannels: countsDiffer, explanation };
}

// One journal line (EngineDiagnostics, component "profiles") per decision.
export function journalLine(client, decision) {
    const who = `${client.processName} pid ${client.pid}@${client.processStart}`;
    const why = decision.explanation.map(item => `${item.profileId}=${item.eliminated || `h${item.hardware}a${item.applications}`}`).join(', ');
    const target = decision.profileId || (decision.profileIds || []).join('|') || '-';
    return `Profile ${decision.action} ${target} for ${who}: ${decision.reason}${why ? ` [${why}]` : ''}`;
}

// Applying only adds connections. A connection the user already has keeps its gain and mute
// (the engine already does this: AudioController::AddConnectionsOnWorker adds only absent pairs).
export function mergeEdges(currentRoutes, profileEdges) {
    const key = route => `${route.sourceEndpointId}|${route.destinationEndpointId}`.toLocaleLowerCase();
    const existing = new Map(currentRoutes.map(route => [key(route), route]));
    const added = [];
    const kept = [];
    for (const edge of profileEdges) {
        const current = existing.get(key(edge));
        if (!current) { added.push(edge); existing.set(key(edge), edge); }
        else if (current.gainDb !== edge.gainDb || current.mute !== edge.mute) kept.push(edge);
    }
    return { routes: [...currentRoutes, ...added], added: added.length, keptUserSettings: kept.length };
}
