import React, { useState } from 'react';
import ProfileDialogFrame from './ProfileDialogFrame';

const processPort = /^virtual:TimoxVasio:(\d+)@(\d+):(input|output):(\d+)$/;
const physicalPort = /^physical:([^:]+):(input|output):(\d+)$/;

// The current graph as profile nodes: one per live process (pid@processStart) with the channel counts the
// engine announces to it (what applying compares; at least 1, as a profile node requires), the physical inputs and outputs of the driver;
// connections on node ids and channel numbers. Routes of other processes are left out.
export function graphProfileCandidates({ clients = [], physicalDriver, routes = [] }) {
    const nodes = clients.filter(client => client.processStart).map(client => ({ id: `asio-${client.pid}`, type: 'asio-client',
        targetApplication: client.processName, inputChannels: Math.max(1, client.announcedInputChannels || 0),
        outputChannels: Math.max(1, client.announcedOutputChannels || 0), pid: client.pid, processStart: client.processStart }));
    if (physicalDriver?.inputEndpoints?.length) nodes.push({ id: 'physical-input', type: 'physical-input', targetApplication: '',
        inputChannels: physicalDriver.inputEndpoints.length, outputChannels: 0 });
    if (physicalDriver?.outputEndpoints?.length) nodes.push({ id: 'physical-output', type: 'physical-output', targetApplication: '',
        inputChannels: 0, outputChannels: physicalDriver.outputEndpoints.length });
    if (routes.some(route => route.sourceEndpointId === 'test-signal:source')) nodes.push({
        id: 'test-signal', type: 'test-signal', targetApplication: '', inputChannels: 0, outputChannels: 1 });
    const endpoint = id => {
        if (id === 'test-signal:source') return { nodeId: 'test-signal', channel: 1 };
        const process = processPort.exec(id);
        if (process) {
            const node = nodes.find(item => item.pid === Number(process[1]) && item.processStart === process[2]);
            return node && { nodeId: node.id, channel: Number(process[4]) };
        }
        const physical = physicalPort.exec(id);
        if (!physical || physical[1] !== physicalDriver?.id) return null;
        const nodeId = physical[2] === 'input' ? 'physical-input' : 'physical-output';
        return nodes.some(node => node.id === nodeId) ? { nodeId, channel: Number(physical[3]) } : null;
    };
    const connections = routes.flatMap(route => {
        const source = endpoint(route.sourceEndpointId);
        const destination = endpoint(route.destinationEndpointId);
        return source && destination ? [{ sourceNodeId: source.nodeId, sourceChannel: source.channel,
            destinationNodeId: destination.nodeId, destinationChannel: destination.channel, gainDb: route.gainDb, mute: route.mute }] : [];
    });
    return { nodes, connections };
}

const profileId = name => `${name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 96) || 'profile'}-${Date.now()}`;

export default function ProfileSaveDialog({ candidates, saveProfile, onClose }) {
    const [name, setName] = useState('');
    const [kept, setKept] = useState(() => new Set(candidates.nodes.map(node => node.id)));
    const [applications, setApplications] = useState(() => Object.fromEntries(candidates.nodes.map(node => [node.id, node.targetApplication])));
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const save = async () => {
        setBusy(true); setError(''); setStatus('');
        const nodes = candidates.nodes.filter(node => kept.has(node.id)).map(({ id, type, inputChannels, outputChannels }) =>
            ({ id, type, targetApplication: applications[id], inputChannels, outputChannels }));
        const connections = candidates.connections.filter(connection =>
            kept.has(connection.sourceNodeId) && kept.has(connection.destinationNodeId));
        try {
            const saved = await saveProfile({ id: profileId(name.trim()), name: name.trim(), nodes, connections });
            setStatus(`${saved.name} saved`);
        } catch (failure) { setError(failure.code ? `${failure.code}: ${failure.message}` : failure.message); }
        finally { setBusy(false); }
    };
    return <ProfileDialogFrame title="Save graph as profile" onClose={onClose}>
        <label className="field">Profile name<input type="text" aria-label="Profile name" maxLength={256} value={name}
            onChange={event => setName(event.target.value)} /></label>
        <ul className="profile-node-list">{candidates.nodes.map(node => <li key={node.id}>
            <label><input type="checkbox" aria-label={`Keep ${node.id}`} checked={kept.has(node.id)} onChange={event => setKept(current => {
                const next = new Set(current);
                if (event.target.checked) next.add(node.id); else next.delete(node.id);
                return next;
            })} /> {node.id} · {node.type}{node.pid != null ? ` · PID ${node.pid}` : ''}</label>
            {node.type === 'asio-client' && <input type="text" aria-label={`Targeted application for ${node.id}`} maxLength={260}
                value={applications[node.id]} onChange={event => setApplications(current => ({ ...current, [node.id]: event.target.value }))} />}
        </li>)}</ul>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        <div className="analysis-actions"><button type="button" disabled={busy || !name.trim() || kept.size === 0 ||
            candidates.nodes.some(node => kept.has(node.id) && node.type === 'asio-client' && !applications[node.id].trim())}
            onClick={save}>Save profile</button></div>
    </ProfileDialogFrame>;
}
