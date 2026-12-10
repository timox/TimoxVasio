import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { PatchbayPorts } from './PatchbayPort';

jest.mock('@xyflow/react', () => ({
    Handle: ({ className }) => <span className={className} />,
    Position: { Left: 'left', Right: 'right' }
}));

const renderPort = async (container, root, meter) => act(async () => root.render(<PatchbayPorts
    groups={[{ id: 'app', label: 'App', kind: 'virtual-output', endpoints: [{ id: 'out', name: 'Out 1' }] }]} side="source"
    allLinkedDestinations={[]} isConnectionAllowed={() => true} selectSource={() => {}} connect={() => {}}
    meters={{ out: meter }} />));

test('the port meter bar follows the last peak and a marker shows the held peak', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await renderPort(container, root, { peakDbfs: -30, displayPeakDbfs: -6 });
        const track = container.querySelector('.patchbay-signal-meter-track');
        expect(track.querySelector('.patchbay-signal-meter-level').style.width).toBe(`${(60 / 90) * 100}%`);
        expect(track.querySelector('.patchbay-signal-meter-hold').style.left).toBe(`${(84 / 90) * 100}%`);
        expect(container.querySelector('.patchbay-level').textContent).toBe('-6 dBFS');
        await renderPort(container, root, { peakDbfs: -120, displayPeakDbfs: -120 });
        expect(container.querySelector('.patchbay-signal-meter-hold')).toBeNull();
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('while a cable is drawn, only allowed destination rows become drop zones', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const render = draggedSource => act(async () => root.render(<PatchbayPorts draggedSource={draggedSource}
        groups={[{ id: 'card', label: 'Card', kind: 'physical-output', endpoints: [{ id: 'in1', name: 'In 1' }, { id: 'in2', name: 'In 2' }] }]}
        side="destination" allLinkedDestinations={new Set()} isConnectionAllowed={(source, destination) => destination === 'in1'}
        sourceKindOf={() => 'virtual-output'} selectSource={() => {}} connect={() => {}} meters={{}} />));
    const zone = id => container.querySelector(`[data-port-id="${id}"]`).classList.contains('drop-target');
    try {
        await render(null);
        expect(zone('in1')).toBe(false);
        await render('app-out');
        expect(zone('in1')).toBe(true);
        expect(zone('in2')).toBe(false);
        expect(container.querySelector('.patchbay-flow-handle')).not.toBeNull();
    } finally { await act(async () => root.unmount()); container.remove(); }
});
