import React, { useState } from 'react';

import { routeAllowed } from './audio-capabilities';

const startsFor = (group, stereo) => {
    const endpoints = group?.endpoints || [];
    if (!stereo) return endpoints;
    const channels = new Set(endpoints.map(endpoint => endpoint.channel));
    return endpoints.filter(endpoint => channels.has(endpoint.channel + 1));
};

const pair = (group, start, stereo) => !start ? [] : stereo
    ? [start, group.endpoints.find(endpoint => endpoint.channel === start.channel + 1)].filter(Boolean)
    : [start];

const pickStart = (starts, selected, used, group, stereo, preferredChannel, resolveEndpointId) => starts.find(endpoint => endpoint.id === selected)
    || starts.find(endpoint => endpoint.channel === preferredChannel &&
        pair(group, endpoint, stereo).every(channel => !used.has(resolveEndpointId(channel.id))))
    || starts.find(endpoint => pair(group, endpoint, stereo).every(channel => !used.has(resolveEndpointId(channel.id))))
    || starts[0];

export default function QuickRouting({ sourceGroups = [], destinationGroups = [], routes = [], onAddRoutes,
    resolveEndpointId = id => id, disabled = false, preferredGroupIds = [], isConnectionAllowed = () => true, routingCapabilities }) {
    const usableSources = sourceGroups.filter(group => group.endpoints.length > 0);
    const usableDestinations = destinationGroups.filter(group => group.endpoints.length > 0);
    // The node the connection was asked from, by its group ids: never by executable name.
    const preferredSource = usableSources.find(group => preferredGroupIds.includes(group.id));
    const preferredDestination = usableDestinations.find(group => preferredGroupIds.includes(group.id));
    const [sourceGroupId, setSourceGroupId] = useState(preferredSource?.id || '');
    const [destinationGroupId, setDestinationGroupId] = useState(preferredSource ? '' : preferredDestination?.id || '');
    const [sourceStartId, setSourceStartId] = useState('');
    const [destinationStartId, setDestinationStartId] = useState('');
    const [stereo, setStereo] = useState(true);
    const sourceGroup = usableSources.find(group => group.id === sourceGroupId) || preferredSource || usableSources[0];
    const destinations = usableDestinations.filter(group => sourceGroup && sourceGroup.kind !== 'native-source' &&
        group.kind !== 'native-destination' && routeAllowed(sourceGroup.kind, group.kind, routingCapabilities) &&
        sourceGroup.endpoints.some(source => group.endpoints.some(destination => isConnectionAllowed(source.id, destination.id))));
    const destinationGroup = destinations.find(group => group.id === destinationGroupId) || destinations[0];
    const usedSources = new Set(routes.map(route => route.sourceEndpointId));
    const usedDestinations = new Set(routes.map(route => route.destinationEndpointId));
    const sourceStarts = startsFor(sourceGroup, stereo);
    const destinationStarts = startsFor(destinationGroup, stereo);
    const sourceStart = pickStart(sourceStarts, sourceStartId, usedSources, sourceGroup, stereo,
        undefined, resolveEndpointId);
    const destinationStart = pickStart(destinationStarts, destinationStartId, usedDestinations,
        destinationGroup, stereo, sourceStart?.channel, resolveEndpointId);
    const sources = pair(sourceGroup, sourceStart, stereo);
    const targets = pair(destinationGroup, destinationStart, stereo);
    const closed = (ports, group, side) => {
        const channels = ports.filter(port => port.isOpen === false).map(port => port.channel);
        return channels.length ? `${group.label} has not opened ASIO ${side} ${channels.join(', ')}.` : '';
    };
    const unavailable = closed(sources, sourceGroup, 'output channels') || closed(targets, destinationGroup, 'input channels');
    // Keep stereo atomic even while an ASIO client is changing its buffers.
    const complete = !unavailable && sources.length === (stereo ? 2 : 1) &&
        sources.every((source, i) => targets[i] && isConnectionAllowed(source.id, targets[i].id));
    const proposed = complete ? sources.map((source, index) => ({ sourceEndpointId: source.id,
        destinationEndpointId: targets[index].id })) : [];
    const missing = proposed.filter(route => !routes.some(existing =>
        existing.sourceEndpointId === resolveEndpointId(route.sourceEndpointId) &&
        existing.destinationEndpointId === resolveEndpointId(route.destinationEndpointId)));
    const channelLabel = endpoints => endpoints.map(endpoint => endpoint.channel).join('–');
    const add = () => {
        if (!missing.length || disabled) return;
        onAddRoutes(missing);
        setSourceStartId('');
        setDestinationStartId('');
    };

    return <div className="quick-routing">
        <p className="hint">Choose where the sound should go. Connections apply immediately.</p>
        <div className="quick-routing-fields">
            <label className="field">Source
                <select aria-label="Quick route source" value={sourceGroup?.id || ''}
                    onChange={event => { setSourceGroupId(event.target.value); setDestinationGroupId(''); setSourceStartId(''); setDestinationStartId(''); }}>
                    {!usableSources.length && <option value="">No source available</option>}
                    {usableSources.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
                </select>
            </label>
            <label className="field">Destination
                <select aria-label="Quick route destination" value={destinationGroup?.id || ''}
                    onChange={event => { setDestinationGroupId(event.target.value); setDestinationStartId(''); }}>
                    {!destinations.length && <option value="">No compatible destination available</option>}
                    {destinations.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
                </select>
            </label>
        </div>
        <div className="quick-routing-mode" role="group" aria-label="Route width">
            <button type="button" className={stereo ? 'selected' : ''} aria-pressed={stereo} onClick={() => { setStereo(true); setSourceStartId(''); setDestinationStartId(''); }}>Stereo</button>
            <button type="button" className={!stereo ? 'selected' : ''} aria-pressed={!stereo} onClick={() => { setStereo(false); setSourceStartId(''); setDestinationStartId(''); }}>Mono</button>
        </div>
        <div className="quick-routing-fields">
            <label className="field">Source {stereo ? 'pair' : 'channel'}
                <select aria-label="Quick route source channels" value={sourceStart?.id || ''}
                    onChange={event => setSourceStartId(event.target.value)}>
                    {!sourceStarts.length && <option value="">No source channels available</option>}
                    {sourceStarts.map(start => <option key={start.id} value={start.id}>{channelLabel(pair(sourceGroup, start, stereo))}</option>)}
                </select>
            </label>
            <label className="field">Destination {stereo ? 'pair' : 'channel'}
                <select aria-label="Quick route destination channels" value={destinationStart?.id || ''}
                    onChange={event => setDestinationStartId(event.target.value)}>
                    {!destinationStarts.length && <option value="">No destination channels available</option>}
                    {destinationStarts.map(start => <option key={start.id} value={start.id}>{channelLabel(pair(destinationGroup, start, stereo))}</option>)}
                </select>
            </label>
        </div>
        {!usableSources.length && <p className="hint" role="status">No active source channels. Save a process copy or connect an audio client first.</p>}
        {!!usableSources.length && !destinations.length && <p className="hint" role="status">This source has no compatible destination channels. Choose another source, or add a Windows output bridge.</p>}
        {proposed.length ? <p className="quick-routing-preview" role="status">
            Proposal: {sourceGroup.label} {channelLabel(sources)} → {destinationGroup.label} {channelLabel(targets)}
            {missing.length < proposed.length ? ' · Existing connections will be kept.' : ''}
        </p> : <p className="hint" role="status">{unavailable ||
            'No matching channels are available in this selection.'}</p>}
        {unavailable && <p className="hint">Check the audio channels in that application. Reopen its ASIO device after changing the channel count.</p>}
        <button type="button" className="quick-routing-add" disabled={disabled || !missing.length} onClick={add}>
            Add {missing.length === 1 ? 'route' : 'routes'}
        </button>
    </div>;
}
