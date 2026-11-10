import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import WasapiProcessList from './WasapiProcessList';

test('offers one persistent process-name bridge for homonymous live instances', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container); const onAdd = jest.fn();
    const processes = [
        { processId: 41, creationTime: '1', displayName: 'Player.exe', imagePath: 'C:/Apps/Player.exe', renderEndpoints: ['Speakers'] },
        { processId: 42, creationTime: '2', displayName: 'player.EXE', imagePath: 'D:/Portable/player.EXE', renderEndpoints: ['Headphones'] }
    ];
    try {
        await act(async () => root.render(<WasapiProcessList processes={processes} onAdd={onAdd} />));
        expect(container.querySelectorAll('li')).toHaveLength(1);
        expect(container.textContent).toContain('2 live instances');
        expect(container.textContent).toContain('Speakers, Headphones');
        await act(async () => Simulate.click(container.querySelector('.wasapi-process-list li button')));
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ processName: 'Player.exe', instances: processes }));
        await act(async () => root.render(<WasapiProcessList processes={processes} bridges={[
            { kind: 'processLoopback', processName: 'PLAYER.EXE' }
        ]} onAdd={onAdd} />));
        expect(container.textContent).toContain('Process group configured');
    } finally { await act(async () => root.unmount()); container.remove(); }
});
