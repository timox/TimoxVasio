import { useEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';
import { HARDWARE_TRANSFER_KEY, readHardwareTransfer, saveHardwareTransfer } from './hardware-transfer';

const journalKey = 'timoxvasio.connection-migrations.v1';
const importKey = 'timoxvasio.connection-recovery-import.v1';

function readLegacyRecovery() {
    let migrationLog = [];
    try {
        const stored = JSON.parse(window.localStorage.getItem(journalKey) || '[]');
        if (Array.isArray(stored)) migrationLog = stored.filter(entry =>
            typeof entry?.time === 'string' && typeof entry?.message === 'string').slice(0, 100);
    } catch { /* Local storage may be disabled. */ }
    return { hardwareTransfer: readHardwareTransfer(), migrationLog };
}

function writeLegacyJournal(entries) {
    try { window.localStorage.setItem(journalKey, JSON.stringify(entries)); }
    catch { /* Local storage may be disabled. */ }
}

async function importLegacyRecovery() {
    const legacy = readLegacyRecovery();
    if (!legacy.hardwareTransfer && !legacy.migrationLog.length) return null;
    const storage = window.localStorage;
    const importedValues = [HARDWARE_TRANSFER_KEY, journalKey].map(key => [key, storage.getItem(key)]);
    const importId = storage.getItem(importKey) || window.crypto.randomUUID();
    storage.setItem(importKey, importId);
    const response = await engineClient.updateConnectionRecovery({
        legacyImportId: importId,
        ...(legacy.hardwareTransfer ? { hardwareTransfer: legacy.hardwareTransfer } : {}),
        appendMigrationLog: legacy.migrationLog
    });
    if (response.status !== 200) return response;
    for (const [key, value] of importedValues) if (storage.getItem(key) === value) storage.removeItem(key);
    storage.removeItem(importKey);
    return response;
}

const conflictMessage = 'Another interface updated the connection transfer plan. Review the current plan before retrying.';
const recoveryError = response => new Error(response.status === 409 ? conflictMessage :
    response.body?.message || 'Connection recovery data could not be saved.');

export function useConnectionRecovery(connected) {
    const supported = engineClient.supports('getConnectionRecovery') && engineClient.supports('updateConnectionRecovery');
    const [recovery, setRecovery] = useState(readLegacyRecovery);
    const [mode, setMode] = useState(supported ? 'loading' : 'legacy');
    const [readError, setReadError] = useState('');
    const state = useRef(recovery);
    const generation = useRef(0);

    useEffect(() => {
        if (!supported || !connected) return undefined;
        let disposed = false;
        let reading = false;
        const refresh = async () => {
            if (reading) return;
            reading = true;
            const current = generation.current;
            try {
                const remote = await engineClient.getConnectionRecovery();
                if (disposed || generation.current !== current) return;
                if (remote.status === 404) { setMode('legacy'); setReadError(''); return; }
                if (remote.status !== 200) throw recoveryError(remote);
                const migration = await importLegacyRecovery();
                if (disposed || generation.current !== current) return;
                const latest = migration || remote;
                if (latest.status === 200 || latest.status === 409) {
                    state.current = latest.body;
                    setRecovery(latest.body);
                    setMode('engine');
                }
                if (latest.status !== 200) throw recoveryError(latest);
                setReadError('');
            } catch (error) {
                if (!disposed && generation.current === current) setReadError(error.message);
            } finally { reading = false; }
        };
        // Another interface's save reaches this one as connection.recovery.changed. An event that
        // arrives during a read causes one more read.
        let pending = false;
        const readNow = async () => {
            await refresh();
            if (pending && !disposed) { pending = false; readNow(); }
        };
        const unsubscribe = engineClient.supports('subscribeEvents')
            ? engineClient.subscribeEvents(message => {
                if (message.event !== 'connection.recovery.changed') return;
                if (reading) pending = true; else readNow();
            })
            : () => {};
        readNow();
        return () => { disposed = true; unsubscribe(); };
    }, [connected, supported]);

    const update = async changes => {
        if (mode === 'loading') throw new Error('Connection recovery data is still loading.');
        ++generation.current;
        if (mode === 'legacy') {
            const previous = state.current;
            const next = {
                hardwareTransfer: 'hardwareTransfer' in changes ? changes.hardwareTransfer : previous.hardwareTransfer,
                migrationLog: changes.appendMigrationLog ? [...changes.appendMigrationLog, ...previous.migrationLog].slice(0, 100) : previous.migrationLog
            };
            if ('hardwareTransfer' in changes) saveHardwareTransfer(next.hardwareTransfer);
            if (changes.appendMigrationLog) writeLegacyJournal(next.migrationLog);
            state.current = next;
            setRecovery(next);
            return;
        }
        const response = await engineClient.updateConnectionRecovery(changes);
        if (response.status === 200 || response.status === 409) {
            state.current = response.body;
            setRecovery(response.body);
        }
        if (response.status !== 200) throw recoveryError(response);
    };

    return {
        ...recovery,
        recoveryError: connected ? readError : '',
        saveTransfer: (hardwareTransfer, expectedHardwareTransfer) => update({ hardwareTransfer, expectedHardwareTransfer }),
        appendMigrationLog: entries => update({ appendMigrationLog: entries })
    };
}
