const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');

class ApiClient extends EventEmitter {
    constructor({ baseUrl, webSocketUrl, WebSocket: WebSocketImpl }) {
        super();
        if (!baseUrl || !webSocketUrl || !WebSocketImpl) throw new TypeError('API URLs and WebSocket implementation are required');
        this.baseUrl = baseUrl.replace(/\/$/, '');
        this.webSocketUrl = webSocketUrl;
        this.WebSocket = WebSocketImpl;
        this.socket = null;
        this.pending = new Map();
    }

    async getState() {
        return this.getJson('/api/v1/state');
    }

    async getDrivers() {
        return this.getJson('/api/v1/drivers');
    }

    async getWasapiDevices() {
        return this.getJson('/api/v1/wasapi-devices');
    }

    async getWindowsAudioApplications() {
        return this.getJson('/api/v1/windows-audio-applications');
    }

    listProfiles(query = '') {
        return this.exchange('GET', `/api/v1/profiles?${new URLSearchParams({ query })}`);
    }

    saveProfile(profile) {
        return this.exchange('PUT', `/api/v1/profiles/${encodeURIComponent(profile.id)}`, profile);
    }

    deleteProfile(id) {
        return this.exchange('DELETE', `/api/v1/profiles/${encodeURIComponent(id)}`);
    }

    applyProfile(id, request) {
        return this.exchange('POST', `/api/v1/profiles/${encodeURIComponent(id)}/apply`, request);
    }

    // The engine's answer as it is, error codes and details included: Electron IPC would drop them from an Error.
    async exchange(method, path, body) {
        const response = await fetch(`${this.baseUrl}${path}`, {
            method,
            headers: body === undefined ? {} : { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const text = await response.text();
        if (!text) return { status: response.status, body: null };
        // A plain-text error body keeps its HTTP status.
        try { return { status: response.status, body: JSON.parse(text) }; }
        catch { return { status: response.status, body: { message: text } }; }
    }

    getLink() { return this.getJson('/api/v1/link'); }

    setLink(value) {
        return this.requestJson('/api/v1/link', {
            method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value)
        });
    }

    getMidi(observe = false, monitoredPorts, after, clockAfter, input1) {
        if (!observe) return this.getJson('/api/v1/midi');
        const query = new URLSearchParams({ observe: '1' });
        if (Number.isSafeInteger(clockAfter) && clockAfter >= 0) query.set('clockAfter', clockAfter);
        if (input1 === true && query.has('clockAfter')) query.set('input1', '1');
        if (monitoredPorts) {
            for (const id of monitoredPorts.length ? monitoredPorts : ['']) query.append('monitor', id);
        }
        for (const [id, sequence] of Object.entries(after || {}))
            query.append('after', sequence + ':' + id);
        return this.getJson('/api/v1/midi?' + query);
    }

    updateMidi(section, value) {
        return this.requestJson(`/api/v1/midi/${section}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(value)
        });
    }

    async getDiagnostics(limit = 200) {
        return this.getJson(`/api/v1/diagnostics?limit=${encodeURIComponent(limit)}`);
    }

    async setDiagnosticLevel(level) {
        return this.requestJson('/api/v1/diagnostics', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ level })
        });
    }

    async getJson(path) {
        return this.requestJson(path);
    }

    async requestJson(path, options) {
        const statusRead = path === '/api/v1/state' || path === '/api/v1/drivers';
        const midi = path.startsWith('/api/v1/midi');
        const timeout = path === '/api/v1/midi/module/stop' ? 22000 : 15000;
        const link = path === '/api/v1/link';
        const signal = link || midi || statusRead ? AbortSignal.timeout(timeout) : undefined;
        let response, body;
        try {
            response = await fetch(`${this.baseUrl}${path}`, signal ? { ...options, signal } : options);
            body = await response.json();
        } catch (error) {
            if (!signal) throw error;
            const reason = signal.aborted ? 'Request timed out' : error.cause?.code || error.message;
            if (options?.method === 'PUT')
                throw new Error(`${link ? 'Link' : 'MIDI'} change unconfirmed (${reason}). Check the current settings before trying again.`);
            throw new Error(`Cannot read ${midi ? 'MIDI' : 'engine'} status (${reason}).`);
        }
        if (!response.ok) {
            const details = body?.error || body || {};
            const error = new Error(details.message || `VASIO API ${path}: HTTP ${response.status}`);
            Object.assign(error, details, { status: response.status });
            throw error;
        }
        return body;
    }

    setMidiStream(settings) {
        this.midiStream = settings;
        if (this.socket?.readyState === this.WebSocket.OPEN)
            this.socket.send(JSON.stringify({ command: 'midi.stream', ...settings }));
    }

    connect() {
        if (this.socket && this.socket.readyState === this.WebSocket.OPEN) return Promise.resolve();
        if (this.connecting) return this.connecting;
        this.socket = new this.WebSocket(this.webSocketUrl, 'vasio.api.v1', { handshakeTimeout: 10000 });
        this.connecting = new Promise((resolve, reject) => {
            const socket = this.socket;
            const onOpen = () => {
                socket.off('error', onInitialError);
                if (this.midiStream?.map || this.midiStream?.trace) this.setMidiStream(this.midiStream);
                this.connecting = null;
                resolve();
            };
            const onInitialError = error => {
                socket.off('open', onOpen);
                this.connecting = null;
                reject(error);
            };
            socket.once('open', onOpen);
            socket.once('error', onInitialError);
            socket.on('message', data => this.handleMessage(data));
            socket.on('close', () => {
                this.socket = null;
                this.connecting = null;
                this.rejectPending(new Error('WebSocket disconnected'));
                this.emit('disconnect');
            });
        });
        return this.connecting;
    }

    applyConfiguration(configuration, id = randomUUID()) {
        return this.sendCommand({ id, command: 'configuration.apply', payload: configuration });
    }

    stopEngine(id = randomUUID()) {
        return this.sendCommand({ id, command: 'engine.stop' });
    }

    async httpRequest(method, path, body) {
        const routes = ['/api/v1/state', '/api/v1/drivers', '/api/v1/wasapi-devices', '/api/v1/windows-audio-applications', '/api/v1/openapi.json',
            '/api/v1/schemas/api-v1.json', '/api/v1/diagnostics', '/api/v1/profiles', '/api/v1/pwar', '/api/v1/pwar/client',
            '/api/v1/connection-recovery', '/api/v1/virtual-sound-card'];
        const documented = routes.includes(path) ||
            (typeof path === 'string' && /^\/api\/v1\/diagnostics\?limit=\d+$/.test(path));
        if (!['GET', 'PUT'].includes(method) || !documented)
            throw new TypeError('Request is outside the documented TimoxVasio HTTP routes');
        const send = () => fetch(`${this.baseUrl}${path}`, {
            method,
            headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const response = await send().catch(error => {
            const code = error.cause?.code;
            if (method !== 'GET' || path !== '/api/v1/connection-recovery' ||
                !['UND_ERR_SOCKET', 'ECONNRESET', 'ECONNREFUSED'].includes(code)) throw error;
            console.warn('Retrying connection recovery read after transport failure:', code);
            return send().catch(retryError => {
                console.warn('Connection recovery read failed:', retryError.cause ?? retryError);
                throw new Error('Unable to read connection recovery data. Retrying automatically.', { cause: retryError });
            });
        });
        const bodyUnavailable = path === '/api/v1/connection-recovery' && response.status === 404;
        return { status: response.status, body: bodyUnavailable ? null : await response.json() };
    }

    sendCommand(command) {
        if (!this.socket || this.socket.readyState !== this.WebSocket.OPEN)
            return Promise.reject(new Error('WebSocket disconnected'));
        return new Promise((resolve, reject) => {
            this.pending.set(command.id, { resolve, reject });
            this.socket.send(JSON.stringify(command), error => {
                if (!error) return;
                this.pending.delete(command.id);
                reject(error);
            });
        });
    }

    handleMessage(raw) {
        let message;
        try { message = JSON.parse(raw.toString()); }
        catch (error) { this.emit('protocolError', error); return; }
        if (message.event) {
            this.emit('event', message);
            return;
        }
        if (!message.id || !this.pending.has(message.id)) return;
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.success) pending.resolve(message.result);
        else {
            const error = new Error(message.error?.message || 'VASIO API command failed');
            Object.assign(error, message.error || {});
            pending.reject(error);
        }
    }

    rejectPending(error) {
        for (const pending of this.pending.values()) pending.reject(error);
        this.pending.clear();
    }

    close() {
        if (!this.socket) return;
        this.rejectPending(new Error('WebSocket closed'));
        const socket = this.socket;
        this.socket = null;
        socket.close();
    }
}

module.exports = { ApiClient };
