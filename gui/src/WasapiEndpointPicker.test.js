import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WasapiEndpointPicker from './WasapiEndpointPicker';

test('picker names unnamed endpoints and hides endpoints of removed devices', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const devices = [
        { id: '{0.0.0.00000000}.{aaa}', name: '{0.0.0.00000000}.{aaa}', flow: 'render', state: 1 },
        { id: '{0.0.0.00000000}.{bbb}', name: '{0.0.0.00000000}.{bbb}', flow: 'render', state: 4 },
        { id: '{0.0.0.00000000}.{ccc}', name: 'Speakers (TimoxVasio)', flow: 'render', state: 1, containerId: '{c}' }
    ];
    try {
        await act(async () => root.render(<WasapiEndpointPicker devices={devices} selectableFlow="render" onSelect={() => {}} />));
        const text = container.textContent;
        expect(text).toContain('TimoxVasio');
        expect(text).toContain('Speakers');
        expect(text).toContain('Unnamed Windows devices');
        expect(text).toContain('Unnamed endpoint');
        expect(text).toContain('{aaa}');
        expect(text).not.toContain('{bbb}');
        expect([...container.querySelectorAll('summary strong')].map(node => node.textContent)).not.toContain('{0.0.0.00000000}.{aaa}');
    } finally { await act(async () => root.unmount()); container.remove(); }
});
