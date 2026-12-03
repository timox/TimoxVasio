import { useEffect, useState } from 'react';

const layoutStorageKey = 'timoxvasio.patchbay.layout.v1';

export function usePatchbayLayout() {
    const [layout, setLayout] = useState(() => {
        try { return JSON.parse(window.localStorage.getItem(layoutStorageKey)) || {}; }
        catch { return {}; }
    });
    useEffect(() => {
        try { window.localStorage.setItem(layoutStorageKey, JSON.stringify(layout)); }
        catch { /* Local storage may be disabled. */ }
    }, [layout]);
    return [layout, setLayout];
}
