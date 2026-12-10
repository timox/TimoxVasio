import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import RoutingOverview from './RoutingOverview';

test('overview counts saved routes per process, never per executable name', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<RoutingOverview virtualClients={[{ pid: 42, processStart: '777',
            processName: 'Renoise.exe' }, { pid: 43, processStart: '888', processName: 'Renoise.exe' }]} routes={[{ sourceEndpointId:
            'virtual:TimoxVasio:42@777:output:1', destinationEndpointId: 'physical:card:output:1' }]} />));
        const [first, second] = container.querySelectorAll('.application-flow');
        expect(first.textContent).toContain('1 routed output');
        expect(second.textContent).toContain('0 routed outputs');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
