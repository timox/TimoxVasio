import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useConnectionRecovery } from './connection-recovery';
import { HARDWARE_TRANSFER_KEY } from './hardware-transfer';

const journalKey = 'timoxvasio.connection-migrations.v1';
const plan = { targetDriverId: 'target', routes: [] };
const migrationLog = [{ time: '2026-12-03T00:00:00.000Z', message: 'Moved a connection' }];

test('clears a recovery read error when the next connection.recovery.changed read succeeds', async () => {
    const root = createRoot(document.createElement('div'));
    const original = window.vasio;
    const body = { hardwareTransfer: plan, migrationLog };
    const listeners = [];
    window.vasio = {
        getConnectionRecovery: jest.fn()
            .mockRejectedValueOnce(new Error('Connection lost'))
            .mockResolvedValue({ status: 200, body }),
        updateConnectionRecovery: jest.fn(),
        subscribeEvents: jest.fn(listener => { listeners.push(listener); return () => {}; })
    };
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    let recovery;
    function RecoveryProbe() {
        recovery = useConnectionRecovery(true);
        return null;
    }

    try {
        await act(async () => root.render(<RecoveryProbe />));
        expect(recovery.recoveryError).toBe('Connection lost');
        await act(async () => listeners.forEach(listener => listener({ event: 'connection.recovery.changed',
            payload: { connectionRecoveryRevision: 1 } })));
        expect(recovery.recoveryError).toBe('');
        expect(recovery.hardwareTransfer).toEqual(plan);
        expect(window.vasio.updateConnectionRecovery).not.toHaveBeenCalled();
    } finally {
        act(() => root.unmount());
        window.vasio = original;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        jest.useRealTimers();
    }
});

test('a change during recovery read invalidates it without a second read', async () => {
    const root = createRoot(document.createElement('div'));
    const original = window.vasio;
    let resolveRead, listener, recovery;
    window.vasio = {
        getConnectionRecovery: jest.fn(() => new Promise(resolve => { resolveRead = resolve; })),
        updateConnectionRecovery: jest.fn(),
        subscribeEvents: jest.fn(callback => { listener = callback; return () => {}; })
    };
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    function RecoveryProbe() { recovery = useConnectionRecovery(true); return null; }
    try {
        await act(async () => root.render(<RecoveryProbe />));
        await act(async () => listener({ event: 'connection.recovery.changed', payload: { connectionRecoveryRevision: 2 } }));
        await act(async () => resolveRead({ status: 200, body: { hardwareTransfer: plan, migrationLog } }));
        expect(recovery.recoveryError).toMatch(/changed during the read/);
        expect(window.vasio.getConnectionRecovery).toHaveBeenCalledTimes(1);
        expect(window.vasio.updateConnectionRecovery).not.toHaveBeenCalled();
    } finally {
        act(() => root.unmount());
        window.vasio = original;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});

test.each([200, 500])('retains the legacy recovery data until a successful import (HTTP %i)', async status => {
    const root = createRoot(document.createElement('div'));
    let recovery;
    const original = window.vasio;
    window.vasio = {
        getConnectionRecovery: async () => ({ status: 200, body: { hardwareTransfer: null, migrationLog: [] } }),
        updateConnectionRecovery: jest.fn(async () => ({
            status, body: status === 200 ? { hardwareTransfer: plan, migrationLog } : { message: 'Disk unavailable' }
        }))
    };
    window.localStorage.setItem(HARDWARE_TRANSFER_KEY, JSON.stringify(plan));
    window.localStorage.setItem(journalKey, JSON.stringify(migrationLog));
    window.localStorage.setItem('timoxvasio.connection-recovery-import.v1', 'import-id');
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    function RecoveryProbe() {
        recovery = useConnectionRecovery(true);
        return null;
    }

    try {
        await act(async () => root.render(<RecoveryProbe />));
        expect(window.vasio.updateConnectionRecovery).toHaveBeenCalledWith({
            legacyImportId: 'import-id', hardwareTransfer: plan, appendMigrationLog: migrationLog
        });
        if (status === 200) {
            expect(window.localStorage.getItem(HARDWARE_TRANSFER_KEY)).toBeNull();
            expect(window.localStorage.getItem(journalKey)).toBeNull();
            expect(recovery.recoveryError).toBe('');
        } else {
            expect(window.localStorage.getItem(HARDWARE_TRANSFER_KEY)).toBe(JSON.stringify(plan));
            expect(window.localStorage.getItem(journalKey)).toBe(JSON.stringify(migrationLog));
            expect(recovery.recoveryError).toBe('Disk unavailable');
        }
    } finally {
        act(() => root.unmount());
        window.localStorage.clear();
        window.vasio = original;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
