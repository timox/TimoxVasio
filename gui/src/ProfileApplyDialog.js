import React, { useState } from 'react';
import ProfileDialogFrame from './ProfileDialogFrame';

// Every bindable node is bound by hand to a live process or a physical driver; nothing is matched by name.
const bindable = { 'asio-client': 'process', 'physical-input': 'driver', 'physical-output': 'driver' };

export default function ProfileApplyDialog({ profile, clients = [], physicalDrivers = [], revision, applyProfile, onClose }) {
    const [choices, setChoices] = useState({});
    const [busy, setBusy] = useState(false);
    const [refusal, setRefusal] = useState(null);
    const [proposal, setProposal] = useState(null);
    const [result, setResult] = useState(null);
    const nodes = profile.nodes.filter(node => bindable[node.type]);
    const identified = clients.filter(client => client.processStart);
    const complete = nodes.every(node => choices[node.id]);
    const bindings = () => nodes.map(node => {
        if (bindable[node.type] === 'driver') return { nodeId: node.id, physicalDriverId: choices[node.id] };
        const [pid, processStart] = choices[node.id].split('@');
        return { nodeId: node.id, pid: Number(pid), processStart };
    });
    const apply = async acceptProposalId => {
        setBusy(true); setRefusal(null); setProposal(null); setResult(null);
        try {
            setResult(await applyProfile({ bindings: bindings(),
                ...(Number.isInteger(revision) ? { expectedConfigurationRevision: revision } : {}),
                ...(acceptProposalId ? { acceptProposalId } : {}) }));
        } catch (error) {
            if (error.code === 'PROFILE_ADAPTATION_REQUIRED') setProposal(error);
            else setRefusal(error);
        } finally { setBusy(false); }
    };
    const nodeMessages = nodeId => (refusal?.nodes || []).filter(item => item.nodeId === nodeId);
    const change = (label, counts) => counts && counts.process !== counts.imposed ? `${label} ${counts.process} → ${counts.imposed}` : null;
    return <ProfileDialogFrame title={`Apply profile ${profile.name}`} onClose={onClose}>
        {nodes.map(node => <fieldset key={node.id} aria-label={`Node ${node.id}`}>
            <legend>{node.id} · {node.type}{node.targetApplication ? ` · ${node.targetApplication}` : ''}</legend>
            {bindable[node.type] === 'process'
                ? <label className="field">Process<select aria-label={`Process for ${node.id}`} value={choices[node.id] || ''}
                    onChange={event => setChoices(current => ({ ...current, [node.id]: event.target.value }))}>
                    <option value="">Choose a running process</option>
                    {identified.map(client => <option key={`${client.pid}@${client.processStart}`} value={`${client.pid}@${client.processStart}`}>
                        {client.processName} · PID {client.pid}</option>)}
                </select></label>
                : <label className="field">Physical driver<select aria-label={`Physical driver for ${node.id}`} value={choices[node.id] || ''}
                    onChange={event => setChoices(current => ({ ...current, [node.id]: event.target.value }))}>
                    <option value="">Choose a physical driver</option>
                    {physicalDrivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                </select></label>}
            {nodeMessages(node.id).map((item, index) => <p className="error-text" key={index}>{item.message}</p>)}
        </fieldset>)}
        {profile.nodes.filter(node => !bindable[node.type]).map(node => <fieldset key={node.id} aria-label={`Node ${node.id}`}>
            <legend>{node.id} · {node.type}</legend>
            <p className="hint">{node.type === 'test-signal' ? 'The engine test source: no binding.' : 'This node type is not bindable yet: the engine refuses to apply it.'}</p>
            {nodeMessages(node.id).map((item, index) => <p className="error-text" key={index}>{item.message}</p>)}
        </fieldset>)}
        {[...new Set((refusal?.nodes || []).map(item => item.nodeId))].filter(nodeId => !profile.nodes.some(node => node.id === nodeId))
            .map(nodeId => <fieldset key={nodeId} aria-label={`Node ${nodeId}`}><legend>{nodeId}</legend>
                {nodeMessages(nodeId).map((item, index) => <p className="error-text" key={index}>{item.message}</p>)}</fieldset>)}
        {refusal && <p role="alert">{refusal.code ? `${refusal.code}: ` : ''}{refusal.message}</p>}
        {proposal && <section aria-label="Proposed changes">
            <p>{proposal.message}</p>
            <ul>{proposal.nodes.map(item => <li key={item.nodeId}>{item.nodeId}: {[change('inputs', item.inputChannels),
                change('outputs', item.outputChannels)].filter(Boolean).join(', ')}</li>)}</ul>
            <div className="analysis-actions">
                <button type="button" onClick={() => setProposal(null)}>Cancel</button>
                <button type="button" disabled={busy} onClick={() => apply(proposal.proposalId)}>Validate</button>
            </div>
        </section>}
        {result && <p role="status">{result.waitingForClientReset
            ? `Profile applied: waiting for the application to reset its ASIO channels. ${result.connectionCount} connections pending.`
            : `Profile applied: ${result.connectionCount} connections.`}</p>}
        {!proposal && <div className="analysis-actions"><button type="button" disabled={busy || !complete}
            onClick={() => apply()}>Apply profile</button></div>}
    </ProfileDialogFrame>;
}
