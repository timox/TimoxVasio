import { editAccess } from './edit-access';

// In a browser, the methods the desktop application receives from Electron go through one connection
// to that application. A method absent here is absent from the page too.
const calls = ['getState', 'getDrivers', 'getMidi', 'getSsl12State', 'getConnectionRecovery', 'listProfiles',
    'applyConfiguration', 'replaceMidiConfiguration', 'setMidiClock', 'learnMidiClock', 'updateSsl12Controls', 'updateConnectionRecovery', 'saveProfile', 'applyProfile',
    'deleteProfile', 'resetAudio', 'startTestSignal', 'stopTestSignal'];
const tokenKey = 'timoxvasio.remote-token';
const reasons = { code: 'Wrong code. Check it on the TimoxVasio PC.', expired: 'Enter the connection code again.',
    full: 'Too many devices are connected.', name: 'Enter your name.' };

export function createRemoteBridge({ WebSocketImpl = window.WebSocket, location = window.location, storage = () => window.sessionStorage } = {}) {
    let socket = null, sequence = 0, wanted = null, midi = false, refused = '';
    const pending = new Map();
    const events = new Set(), disconnections = new Set(), connections = new Set(), observers = new Set();
    let state = { phase: 'idle', access: 'read', holderName: null, name: '', message: '' };
    const update = next => {
        state = { ...state, ...next };
        editAccess.set({ canEdit: state.phase === 'connected' && state.access === 'edit', holderName: state.holderName || 'The TimoxVasio PC' });
        observers.forEach(observer => observer());
    };
    const token = { read: () => { try { return storage().getItem(tokenKey); } catch { return null; } },
        write: value => { try { value ? storage().setItem(tokenKey, value) : storage().removeItem(tokenKey); } catch { /* A private window forgets it. */ } } };
    const say = message => { if (socket?.readyState === 1) socket.send(JSON.stringify(message)); };

    function receive(message) {
        if (message.type === 'reply') {
            const call = pending.get(message.id);
            pending.delete(message.id);
            if (!call) return;
            if (message.error) call.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
            else call.resolve(message.result);
        } else if (message.type === 'event') {
            const { event, payload } = message.event;
            if (event === 'remote.api:disconnect') disconnections.forEach(listener => listener());
            else if (event === 'remote.engine-connection') connections.forEach(listener => listener(payload));
            else events.forEach(listener => listener(message.event));
        } else if (message.type === 'access') update({ access: message.access, holderName: message.holderName, message: '' });
        else if (message.type === 'denied') update({ message: 'The request was refused.' });
    }

    function open(first) {
        if (state.phase === 'connecting') return;
        update({ phase: 'connecting', message: '' });
        const next = new WebSocketImpl(`ws://${location.host}/remote`);
        socket = next;
        refused = '';
        next.onopen = () => next.send(JSON.stringify(first));
        next.onmessage = ({ data }) => {
            const message = JSON.parse(data);
            if (message.type === 'refused') {
                if (message.reason === 'expired') token.write(null);
                refused = reasons[message.reason] || 'Connection refused.';
            } else if (message.type === 'welcome') {
                token.write(message.token);
                window.vasio.ssl12ModuleInstalled = message.ssl12ModuleInstalled === true;
                say({ type: 'events', names: wanted }); // the PC kept the previous choice
                if (midi) say({ type: 'stream', midi });
                update({ phase: 'connected', access: message.access, holderName: message.holderName, name: message.name, message: '' });
                connections.forEach(listener => listener({ connected: true }));
            } else receive(message);
        };
        next.onclose = ({ code }) => lose(next, code);
    }
    function lose(closed, code) {
        if (socket !== closed) return;
        socket = null;
        for (const { reject } of pending.values()) reject(new Error('Connection to the TimoxVasio PC lost.'));
        pending.clear();
        if (code === 4002) token.write(null);
        const known = !!token.read();
        update({ phase: known ? 'lost' : 'idle', access: 'read', message: refused ||
            (code === 4002 ? 'The TimoxVasio PC disconnected this device.' : known ? 'Connection to the TimoxVasio PC lost.' : 'Could not reach the TimoxVasio PC.') });
        disconnections.forEach(listener => listener());
    }
    const call = (method, args) => new Promise((resolve, reject) => {
        if (socket?.readyState !== 1) { reject(new Error('Connection to the TimoxVasio PC lost.')); return; }
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        say({ type: 'call', id, method, args });
    });
    function resume() {
        const value = token.read();
        if (!socket) { if (value) open({ type: 'resume', token: value }); return; }
        if (state.phase !== 'connected') return;
        // After sleep, a dead connection still looks open. Any answer, even a refusal, proves it is alive.
        const checked = socket;
        const silent = setTimeout(() => { if (socket === checked) { lose(checked, 1006); checked.close(); resume(); } }, 3000);
        call('alive', []).catch(() => {}).finally(() => clearTimeout(silent));
    }

    const listen = set => listener => { set.add(listener); return () => set.delete(listener); };
    window.vasio = Object.fromEntries(calls.map(method => [method, (...args) => call(method, args)]));
    Object.assign(window.vasio, { subscribeEvents: listen(events), onDisconnect: listen(disconnections), ssl12ModuleInstalled: false,
        setMidiStream: async ({ map }) => { midi = !!map; say({ type: 'stream', midi }); } });
    window.electronAPI = { onEngineConnection: listen(connections), onEngineDiagnostic: () => () => {} };
    return {
        getState: () => state,
        subscribe: listen(observers),
        join: (name, code) => open({ type: 'join', name, code }),
        resume,
        // null: every event. A phone asks only for what it shows.
        watch: names => { wanted = names; say({ type: 'events', names }); },
        ask: () => say({ type: 'ask' }), cancel: () => say({ type: 'cancel' }), release: () => say({ type: 'release' })
    };
}
