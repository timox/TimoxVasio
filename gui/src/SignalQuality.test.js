import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import SignalQuality from './SignalQuality';

const route = { id: 'a', sourceEndpointId: 'virtual:x:1:output:1', destinationEndpointId: 'physical:x:output:2', gainDb: 0 };
const api = jest.fn();
let root;
beforeEach(() => {
    jest.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.vasio = { signalQuality: api.mockReset().mockResolvedValue({ accepted: true }) };
    Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: () => 'session' } });
    root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    delete window.vasio;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    jest.useRealTimers();
});
function show(routes = [route]) {
    act(() => root.render(<SignalQuality state={{ engine: { state: 'running' }, routes }} />));
}
const button = name => screen.getByRole('button', { name });
const click = name => act(async () => { fireEvent.click(button(name)); });
const tone = () => act(() => { fireEvent.change(screen.getByLabelText('Signal'), { target: { value: 'tone' } }); });

test('idle does not request audio or poll, passive capture reads once and stops polling after completion', async () => {
    show();
    act(() => jest.advanceTimersByTime(60000));
    expect(api).not.toHaveBeenCalled();
    await click(/Run test/);
    expect(api).toHaveBeenCalledWith({ action: 'start', source: route.sourceEndpointId,
        destination: route.destinationEndpointId, inject: false, input: '', session: 'session' });
    api.mockResolvedValueOnce({ quality: { sourceDb: [-4, -2], destinationDb: [-4, -2], missed: 0, overruns: 0, clipped: 0 } });
    await act(async () => jest.advanceTimersByTime(500));
    expect(button('Export report')).toBeTruthy();
    act(() => jest.advanceTimersByTime(60000));
    expect(api).toHaveBeenCalledTimes(2);
});
test('tone requires confirmation and is cancelled on exit', async () => {
    show();
    tone();
    await click(/Run test/);
    await click('Cancel');
    expect(api).not.toHaveBeenCalled();
    await click(/Run test/);
    await click('Send test signal');
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ inject: true }));
    act(() => root.render(null));
    expect(api).toHaveBeenLastCalledWith({ action: 'stop', session: 'session' });
});
test('mixed destinations block injection and allow observation', async () => {
    show([route, { ...route, id: 'b', sourceEndpointId: 'other' }]);
    expect(button(/Run test/).disabled).toBe(false);
    tone();
    expect(button(/Run test/).disabled).toBe(true);
});
test('timeout stops the test even if the engine does not respond', async () => {
    show();
    api.mockReturnValueOnce(new Promise(() => {}));
    await click(/Run test/);
    act(() => jest.advanceTimersByTime(19000));
    expect(api).toHaveBeenLastCalledWith({ action: 'stop', session: 'session' });
    expect(screen.getByRole('alert').textContent).toMatch(/No complete/);
});
