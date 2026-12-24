import { useSyncExternalStore } from 'react';

// Who may change the configuration. One permission exists, and this screen either has it or reads.
let current = { canEdit: true, holderName: null };
const listeners = new Set();
export const editAccess = {
    get: () => current,
    set: next => {
        if (next.canEdit === current.canEdit && next.holderName === current.holderName) return;
        current = { canEdit: next.canEdit, holderName: next.holderName ?? null };
        listeners.forEach(listener => listener());
    },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }
};
export const useEditAccess = () => useSyncExternalStore(editAccess.subscribe, editAccess.get);
