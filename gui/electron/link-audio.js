const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

// One GUI-owned client. Only control messages cross the pipes. LinkPorts owns PCM.
function createLinkAudio(executable, notify, launch = spawn) {
    let child, pending, revision = 0;
    const closed = error => notify({ audioRevision: revision, audio: null, channelProviders: {}, error });
    function snapshot(status) {
        const channelProviders = {};
        for (const [id, peer] of Object.entries(status.providers)) {
            channelProviders[id] = { peerName: peer.peerName, ids: peer.channels.map(c => c.id),
                channels: peer.channels.map(c => c.name) };
        }
        notify({ audioRevision: revision, audio: status.audio, session: status.session, peers: status.peers, channelProviders });
    }
    function finish(error) {
        const request = pending;
        pending = null;
        if (!request) return;
        clearTimeout(request.timer);
        if (error) request.reject(error);
        else request.resolve();
    }
    function start(frames) {
        const proc = launch(executable, ['--managed', '--frames', String(frames), '--name', 'TimoxVasio Audio'],
            { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        child = proc;
        let failure = '';
        function fail(error) {
            failure = error.message;
            proc.kill();
        }
        proc.on('error', error => { failure = error.message; });
        proc.stdin.on('error', fail);
        proc.stderr.on('data', data => { failure = data.toString().trim(); });
        proc.once('close', (code, signal) => {
            child = null;
            revision++;
            const error = failure || (pending?.op === 'close' && code === 0 ? '' :
                'Link Audio client stopped unexpectedly (' + (signal || code) + ')');
            closed(error);
            finish(error ? new Error(error) : null);
        });
        const lines = createInterface({ input: proc.stdout });
        lines.on('error', fail);
        lines.on('line', line => {
            try {
                const message = JSON.parse(line);
                if (message.event === 'state_changed') return snapshot(message.status);
                if (!pending || pending.op === 'close') throw new Error('Unexpected Link Audio response');
                if (message.failure) return finish(new Error(message.failure));
                if (pending.op !== 'status') revision++;
                snapshot(message.event === 'starting' ? message.status : message);
                finish();
            } catch (error) { fail(error); }
        });
    }
    async function request(command) {
        const { op, frames } = command;
        if (pending) throw new Error('Link Audio operation in progress: ' + pending.op);
        if (op !== 'status' && command.revision !== revision) throw new Error('Link Audio revision changed');
        if (op === 'status' && !child) return closed('');
        if (op === 'open') {
            if (child || !Number.isInteger(frames) || frames < 1 || frames > 4096)
                throw new Error('Expected closed Link Audio ports and 1–4096 frames');
            start(frames);
        } else if (!child) throw new Error('Link Audio ports are closed');
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                finish(new Error('Link Audio deadline exceeded: ' + op));
                child.kill();
            }, 12000);
            pending = { op, resolve, reject, timer };
            if (op === 'close') child.stdin.end();
            else if (op !== 'open') child.stdin.write(JSON.stringify(command) + '\n');
        });
    }
    return { request, dispose: () => child?.stdin.end() };
}
module.exports = { createLinkAudio };
