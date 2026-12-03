import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import PatchbayGraphToolbar from './PatchbayGraphToolbar';

test('graph toolbar groups view actions and closes its disclosures without changing filters', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const onClearFilters = jest.fn();
    const onCollapseAll = jest.fn();
    try {
        await act(async () => root.render(<PatchbayGraphToolbar filtersActive onClearFilters={onClearFilters}
            onCollapseAll={onCollapseAll} profileCount={2}>
            <label>Search sources<input defaultValue="Mixer" /></label>
        </PatchbayGraphToolbar>));

        const [search, view] = container.querySelectorAll('details');
        const searchTrigger = search.querySelector('summary');
        const viewTrigger = view.querySelector('summary');
        expect(search.name).toBe(view.name);
        expect(view.querySelector('[aria-label="Blocks"]').textContent).toContain('Collapse all');

        await act(async () => searchTrigger.click());
        const field = search.querySelector('input');
        field.focus();
        await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(search.open).toBe(false);
        expect(document.activeElement).toBe(searchTrigger);
        expect(field.value).toBe('Mixer');
        expect(onClearFilters).not.toHaveBeenCalled();

        await act(async () => searchTrigger.click());
        await act(async () => search.querySelector('button').click());
        expect(search.open).toBe(true);
        expect(onClearFilters).toHaveBeenCalledTimes(1);
        await act(async () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
        expect(search.open).toBe(false);

        await act(async () => viewTrigger.click());
        await act(async () => view.querySelector('[aria-label="Blocks"] button').click());
        expect(onCollapseAll).toHaveBeenCalledTimes(1);
        expect(view.open).toBe(false);
        expect(document.activeElement).toBe(viewTrigger);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
