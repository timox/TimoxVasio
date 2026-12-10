// PROTOTYPE, not production code. It is imported only by its test.
// It models the automatic application rule proposed in
// docs/plans/2026-12-10-conditions-application-automatique-profils.md
// so that the edge cases of that study can be checked without Windows.

export const IDENTITY = { NONE: null, AMBIGUOUS: 0, NAME: 1, PATH: 2, EXPLICIT: 3 };

const same = (a, b) => !!a && !!b && a.toLocaleLowerCase() === b.toLocaleLowerCase();

// Confidence that a live client is the node described by a profile matcher.
// client:  { pid, creationTime, exeName, imagePath, launchName?, slot? }
// matcher: { exeName, imagePath?, launchName?, slot?, requireExplicit? }
export function identityLevel(client, matcher, liveClients) {
    if (!same(client.exeName, matcher.exeName)) return IDENTITY.NONE;
    if (matcher.launchName) return same(client.launchName, matcher.launchName) ? IDENTITY.EXPLICIT : IDENTITY.NONE;
    if (matcher.slot) return client.slot === matcher.slot ? IDENTITY.EXPLICIT : IDENTITY.NONE;
    if (matcher.requireExplicit) return IDENTITY.AMBIGUOUS;
    const others = liveClients.filter(other => other !== client && !(other.pid === client.pid &&
        other.creationTime === client.creationTime));
    if (matcher.imagePath && same(client.imagePath, matcher.imagePath))
        return others.some(other => same(other.imagePath, client.imagePath)) ? IDENTITY.AMBIGUOUS : IDENTITY.PATH;
    if (others.some(other => same(other.exeName, client.exeName))) return IDENTITY.AMBIGUOUS;
    return IDENTITY.NAME;
}

// Decision for one client, evaluated when it attaches and again when the graph or the
// live clients change. Returns { action: 'apply' | 'propose' | 'wait' | 'ignore', reason, ... }.
export function decide({ client, liveClients, profiles, engine, graph, applied = [], minimumLevel = IDENTITY.NAME }) {
    const matches = profiles.map(profile => ({ profile, level: identityLevel(client, profile.anchor, liveClients) }))
        .filter(match => match.level !== IDENTITY.NONE);
    if (!matches.length) return { action: 'ignore', reason: 'no-profile' };
    const automatic = matches.filter(match => match.profile.automatic);
    if (!automatic.length) return { action: 'ignore', reason: 'manual-only' };
    const best = Math.max(...automatic.map(match => match.level));
    if (best < minimumLevel) return { action: 'propose', reason: 'identity-uncertain' };
    const candidates = automatic.filter(match => match.level === best);
    if (candidates.length > 1) return { action: 'propose', reason: 'several-profiles',
        profileIds: candidates.map(match => match.profile.id) };
    const { profile } = candidates[0];
    if (applied.some(entry => entry.profileId === profile.id && entry.profileRevision === profile.revision &&
        entry.pid === client.pid && entry.creationTime === client.creationTime))
        return { action: 'ignore', reason: 'already-applied', profileId: profile.id };
    // Only states the engine can see. An unsaved interface draft does not block: the interface
    // already rebases its draft on the latest configuration (mergeConfigurationDraft).
    if (graph.locked || graph.hardwareTransfer) return { action: 'wait', reason: 'graph-busy', profileId: profile.id };
    if (profile.format && (profile.format.sampleRate !== engine.sampleRate || profile.format.bufferFrames !== engine.bufferFrames))
        return { action: 'propose', reason: 'format-differs', profileId: profile.id };
    return { action: 'apply', reason: best === IDENTITY.NAME && profile.anchor.imagePath &&
        !same(profile.anchor.imagePath, client.imagePath) ? 'path-changed' : 'ok', profileId: profile.id, level: best };
}

// Applying only adds connections. A connection the user already has keeps its gain and mute.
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
