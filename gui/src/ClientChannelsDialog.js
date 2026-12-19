import React, { useState } from 'react';
import ProfileDialogFrame from './ProfileDialogFrame';

// API 2.0 imposes per-process channel counts through a manually bound graph profile.
// A profile with no connections changes the counts without adding any cables.
export default function ClientChannelsDialog({ client, revision, saveProfile, applyProfile, onClose }) {
    const [inputs, setInputs] = useState(client.announcedInputChannels || 1);
    const [outputs, setOutputs] = useState(client.announcedOutputChannels || 1);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [proposal, setProposal] = useState(null);
    const [saved, setSaved] = useState(null);
    const [result, setResult] = useState(null);
    const valid = [inputs, outputs].every(value => Number.isInteger(value) && value >= 1 && value <= 256);
    const apply = async acceptProposalId => {
        setBusy(true); setError(null); setResult(null);
        try {
            const profile = acceptProposalId ? saved : await saveProfile({
                id: `asio-channels-${client.pid}-${client.processStart}`,
                name: `${client.processName} channels · PID ${client.pid}`.slice(0, 256),
                nodes: [{ id: `asio-${client.pid}`, type: 'asio-client', targetApplication: client.processName,
                    inputChannels: inputs, outputChannels: outputs }], connections: []
            });
            setSaved(profile);
            const answer = await applyProfile(profile.id, { rememberChannels: true, bindings: [{ nodeId: `asio-${client.pid}`,
                pid: client.pid, processStart: client.processStart }],
                ...(Number.isInteger(revision) ? { expectedConfigurationRevision: revision } : {}),
                ...(acceptProposalId ? { acceptProposalId } : {}) });
            setProposal(null); setResult(answer);
        } catch (failure) {
            if (failure.code === 'PROFILE_ADAPTATION_REQUIRED') setProposal(failure);
            else { setProposal(null); setError(failure); }
        } finally { setBusy(false); }
    };
    return <ProfileDialogFrame title="Configure ASIO channels" onClose={onClose}>
        <p>{client.processName} · PID {client.pid}</p>
        <p className="hint">Remember these counts whenever {client.processName} opens ASIO. Cables are not restored. The application may need to reopen ASIO to use the new channels.</p>
        <fieldset disabled={busy || !!proposal}>
            <label className="field">Inputs<input type="number" min="1" max="256" step="1" aria-label="Inputs"
                value={inputs} onChange={event => { setInputs(Number(event.target.value)); setResult(null); }} /></label>
            <label className="field">Outputs<input type="number" min="1" max="256" step="1" aria-label="Outputs"
                value={outputs} onChange={event => { setOutputs(Number(event.target.value)); setResult(null); }} /></label>
        </fieldset>
        {!valid && <p role="alert">Use an integer from 1 to 256 channels.</p>}
        {error && <p role="alert">{error.code ? `${error.code}: ` : ''}{error.message}</p>}
        {proposal && <section aria-label="Proposed changes">
            <p>{proposal.message}</p>
            {proposal.nodes.map(node => <p key={node.nodeId}>Inputs {node.inputChannels.process} → {node.inputChannels.imposed}
                {' · '}Outputs {node.outputChannels.process} → {node.outputChannels.imposed}</p>)}
            <div className="analysis-actions">
                <button type="button" disabled={busy} onClick={() => setProposal(null)}>Cancel</button>
                <button type="button" disabled={busy} onClick={() => apply(proposal.proposalId)}>Validate</button>
            </div>
        </section>}
        {result && <p role="status">{result.waitingForClientReset
            ? 'Channels applied: waiting for the application to reset its ASIO channels.' : 'Channels applied.'}</p>}
        {!proposal && <div className="analysis-actions"><button type="button" disabled={busy || !valid}
            onClick={() => apply()}>Apply channels</button></div>}
    </ProfileDialogFrame>;
}
