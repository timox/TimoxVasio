const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');

const HOST = 'host';
const mostClients = 16;
const mostWrongCodes = 10;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

function deviceName(agent = '') {
    if (/iPhone/.test(agent)) return 'iPhone';
    if (/iPad/.test(agent)) return 'iPad';
    if (/Android/.test(agent)) return /Mobile/.test(agent) ? 'Android phone' : 'Android tablet';
    if (/Windows/.test(agent)) return 'Windows PC';
    if (/Macintosh/.test(agent)) return 'Mac';
    return /Linux/.test(agent) ? 'Linux PC' : 'Other device';
}

// The page and its live connection for phones, tablets and other computers on the local network.
// Everyone reads. A single edit permission exists: this PC holds it, lends it on explicit approval and
// takes it back at any time. The engine itself stays reachable from this PC only.
function createRemoteAccess({ WebSocketServer, root, port = 52530, address = '0.0.0.0', read, change, features = () => ({}), log = () => {}, onChange = () => {}, onStream = () => {} }) {
    let server = null, sockets = null, error = '';
    let code = newCode(), wrongCodes = 0;
    let holder = HOST;
    const sessions = new Map(); // id -> { id, token, name, device, since, socket, asking, events, stream }

    function newCode() { return String(randomInt(0, 1000000)).padStart(6, '0'); }
    const online = () => [...sessions.values()].filter(session => session.socket);
    const access = id => holder === id ? 'edit' : sessions.get(id)?.asking ? 'asking' : 'read';
    const holderName = () => holder === HOST ? null : sessions.get(holder).name;
    const send = (session, message) => { if (session.socket?.readyState === 1) session.socket.send(JSON.stringify(message)); };

    const state = () => ({ enabled: !!server, port: server?.address()?.port ?? port, error, code,
        holder, holderName: holderName(), canEdit: holder === HOST,
        clients: online().map(({ id, name, device, since }) => ({ id, name, device, since, access: access(id) })) });
    const changed = () => {
        for (const session of online()) send(session, { type: 'access', access: access(session.id), holderName: holderName() });
        onChange(state());
    };
    const give = (id, message) => {
        const previous = sessions.get(holder);
        if (previous) previous.asking = false;
        holder = id;
        if (id !== HOST) sessions.get(id).asking = false;
        log('info', message);
        changed();
    };
    const known = id => {
        const session = sessions.get(id);
        if (!session?.socket) throw new Error('This device is no longer connected.');
        return session;
    };

    const streams = () => onStream(online().some(session => session.stream));
    function left(session) {
        session.socket = null;
        const wasAsking = session.asking;
        session.asking = false;
        session.stream = false;
        streams();
        if (holder === session.id) { give(HOST, `${session.name} disconnected: edit permission returned to this PC`); return; }
        log('info', `${session.name} (${session.device}) disconnected${wasAsking ? ', request withdrawn' : ''}`);
        changed();
    }

    function join(socket, request, message) {
        if (message.type === 'resume') {
            const session = [...sessions.values()].find(item => item.token === message.token);
            if (!session) return { refused: 'expired' };
            session.socket?.terminate();
            session.socket = socket;
            return { session };
        }
        const name = typeof message.name === 'string' ? message.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 30) : '';
        if (message.type !== 'join' || !name) return { refused: 'name' };
        if (String(message.code).replace(/\s/g, '') !== code) {
            log('warning', `Connection refused from ${request.socket.remoteAddress}: wrong code`);
            // A six-digit code must not be found by trying: it changes instead.
            if (++wrongCodes >= mostWrongCodes) {
                code = newCode(); wrongCodes = 0;
                log('warning', `Connection code changed after ${mostWrongCodes} wrong attempts`);
                changed();
            }
            return { refused: 'code' };
        }
        if (online().length >= mostClients) return { refused: 'full' };
        for (const [id, old] of sessions) if (!old.socket && sessions.size >= mostClients * 2) { sessions.delete(id); break; }
        wrongCodes = 0;
        const names = new Set([...sessions.values()].filter(item => item.socket).map(item => item.name));
        let unique = name;
        for (let number = 2; names.has(unique); ++number) unique = `${name} ${number}`;
        const session = { id: randomUUID(), token: randomUUID(), name: unique, device: deviceName(request.headers['user-agent']),
            since: new Date().toISOString(), socket, asking: false, events: null, stream: false };
        sessions.set(session.id, session);
        return { session };
    }

    async function handle(session, message) {
        if (message.type === 'ask') {
            if (holder === session.id || session.asking) return;
            session.asking = true;
            log('info', `${session.name} asks for the edit permission`);
            changed();
        } else if (message.type === 'cancel') {
            if (!session.asking) return;
            session.asking = false;
            log('info', `${session.name} withdrew the request`);
            changed();
        } else if (message.type === 'release') {
            if (holder === session.id) give(HOST, `${session.name} gave the edit permission back to this PC`);
        } else if (message.type === 'events') {
            session.events = Array.isArray(message.names) ? new Set(message.names) : null;
        } else if (message.type === 'stream') {
            session.stream = message.midi === true;
            streams();
        } else if (message.type === 'call') {
            const reply = { type: 'reply', id: message.id };
            const args = Array.isArray(message.args) ? message.args : [];
            try {
                if (Object.hasOwn(read, message.method)) reply.result = await read[message.method](...args);
                else if (Object.hasOwn(change, message.method)) {
                    // The permission is checked here, whatever the page shows.
                    if (holder !== session.id) {
                        log('warning', `Refused ${message.method} from ${session.name}: read only`);
                        throw Object.assign(new Error('Read only. Ask for the edit permission first.'), { code: 'READ_ONLY' });
                    }
                    reply.result = await change[message.method](session.name, ...args);
                } else throw Object.assign(new Error('Not available remotely.'), { code: 'UNAVAILABLE' });
            } catch (failure) { reply.error = { message: failure.message, code: failure.code }; }
            send(session, reply);
        }
    }

    function connected(socket, request) {
        let session = null;
        const silent = setTimeout(() => socket.terminate(), 10000); // one shot: a connection must say who it is
        socket._socket?.setKeepAlive?.(true, 15000); // the system notices a phone that left the network
        socket.on('error', () => {});
        socket.on('message', data => {
            let message;
            try { message = JSON.parse(data.toString()); } catch { return socket.close(1007); }
            if (!message || typeof message !== 'object') return socket.close(1007);
            if (session) return void handle(session, message);
            clearTimeout(silent);
            const answer = join(socket, request, message);
            if (answer.refused) {
                socket.send(JSON.stringify({ type: 'refused', reason: answer.refused }));
                return socket.close(4001);
            }
            session = answer.session;
            send(session, { type: 'welcome', token: session.token, name: session.name, access: access(session.id), holderName: holderName(), ...features() });
            log('info', `${session.name} (${session.device}, ${request.socket.remoteAddress}) connected, read only`);
            changed();
        });
        socket.on('close', () => { clearTimeout(silent); if (session?.socket === socket) left(session); });
    }

    function serve(request, response) {
        const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };
        const refuse = status => { response.writeHead(status, headers); response.end(); };
        if (!['GET', 'HEAD'].includes(request.method)) return refuse(405);
        let name;
        try { name = decodeURIComponent(new URL(request.url, 'http://local').pathname); } catch { return refuse(400); }
        const file = path.join(root, name === '/' ? 'index.html' : name);
        if (name.includes('\0') || !file.startsWith(root + path.sep) || !types[path.extname(file)]) return refuse(404);
        fs.readFile(file, (problem, content) => {
            if (problem) return refuse(404);
            if (path.basename(file) === 'index.html') content = content.toString().replace('<head>', '<head><script>window.timoxRemote=true</script>');
            response.writeHead(200, { ...headers, 'content-type': types[path.extname(file)], 'cache-control': name.startsWith('/static/') ? 'max-age=31536000, immutable' : 'no-cache' });
            response.end(request.method === 'HEAD' ? undefined : content);
        });
    }

    async function start() {
        if (server) return state();
        error = '';
        const next = http.createServer(serve);
        const nextSockets = new WebSocketServer({ server: next, path: '/remote', maxPayload: 4 * 1024 * 1024,
            // Only the page served here may open the connection, not another site open in the same browser.
            verifyClient: ({ origin, req }) => origin === `http://${req.headers.host}` });
        nextSockets.on('connection', connected);
        nextSockets.on('error', () => {}); // reported by the HTTP server below
        try {
            await new Promise((resolve, reject) => { next.once('error', reject); next.listen(port, address, resolve); });
        } catch (problem) {
            error = problem.code === 'EADDRINUSE' ? `Port ${port} is already used by another program.` : problem.message;
            log('error', `Remote access could not start: ${error}`);
            onChange(state());
            return state();
        }
        server = next; sockets = nextSockets;
        code = newCode(); wrongCodes = 0;
        log('info', `Remote access on, port ${server.address().port}`);
        changed();
        return state();
    }
    async function stop() {
        if (!server) return state();
        const closing = server;
        holder = HOST;
        for (const session of online()) { const { socket } = session; session.socket = null; socket.terminate(); }
        sessions.clear();
        onStream(false);
        sockets.close();
        server = sockets = null;
        await new Promise(resolve => { closing.close(resolve); closing.closeAllConnections?.(); });
        log('info', 'Remote access off');
        onChange(state());
        return state();
    }

    return {
        state, start, stop,
        setEnabled: enabled => enabled ? start() : stop(),
        renewCode() { code = newCode(); wrongCodes = 0; log('info', 'New connection code'); changed(); return state(); },
        grant(id) { const { name } = known(id); give(id, `This PC gave the edit permission to ${name}`); return state(); },
        refuse(id) {
            const session = known(id);
            if (session.asking) {
                session.asking = false;
                send(session, { type: 'denied' });
                log('info', `This PC refused the edit permission to ${session.name}`);
                changed();
            }
            return state();
        },
        takeBack() { if (holder !== HOST) give(HOST, `This PC took the edit permission back from ${holderName()}`); return state(); },
        disconnect(id) {
            const { socket, name } = known(id);
            log('info', `This PC disconnected ${name}`);
            sessions.get(id).token = randomUUID(); // it must enter the code again
            socket.close(4002);
            return state();
        },
        // Throws on this PC while a remote device holds the permission.
        requireHost() {
            if (holder !== HOST) throw new Error(`${holderName()} is editing. Take control back first.`);
        },
        broadcast(event) {
            const receivers = online().filter(session => !session.events || session.events.has(event.event));
            if (!receivers.length) return;
            const text = JSON.stringify({ type: 'event', event });
            for (const { socket } of receivers) {
                // Levels are only worth showing now: a slow link drops them instead of queueing.
                if (event.event === 'audio.meter' && socket.bufferedAmount > 65536) continue;
                if (socket.readyState === 1) socket.send(text);
            }
        }
    };
}

module.exports = { createRemoteAccess, deviceName };
