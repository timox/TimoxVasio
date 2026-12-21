import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import AsioMode from './AsioMode';

let root;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.body.appendChild(document.createElement('div')));
    window.vasio = { getState: jest.fn(), setAsioSync: jest.fn() };
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    delete window.vasio;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});
function show(clients = [], refreshState = jest.fn(), requested = true) {
    const state = { engine: { asioSyncRequested: requested }, virtualDrivers: [{ clients }] };
    act(() => root.render(<AsioMode state={state} refreshState={refreshState} />));
}
test('reports the actual mode independently per client without polling or starting a test', () => {
    show([true, false, undefined].map((active, i) => ({ processName: 'host' + i,
        activity: { state: 'running', syncTurns: { active } } })));
    screen.getByText(/Advanced ASIO settings/).click();
    expect(screen.getByRole('combobox').value).toBe('sync');
    expect(screen.getByRole('combobox').disabled).toBe(true);
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
        'host0 · Low latency', 'host1 · Standard', 'host2 · Unavailable']);
    expect(screen.queryByRole('button')).toBeNull();
    expect(window.vasio.getState).not.toHaveBeenCalled();
    expect(window.vasio.setAsioSync).not.toHaveBeenCalled();
});
test('only an explicit mode change calls the engine and refreshes the session once', async () => {
    const refresh = jest.fn();
    show([], refresh);
    screen.getByText(/Advanced ASIO settings/).click();
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'async' } }); });
    expect(window.vasio.setAsioSync).toHaveBeenCalledWith(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(window.vasio.getState).not.toHaveBeenCalled();
});
test('failed mode change preserves requested mode and reports the error', async () => {
    window.vasio.setAsioSync.mockRejectedValueOnce(new Error('Client attached'));
    show();
    screen.getByText(/Advanced ASIO settings/).click();
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'async' } }); });
    expect(screen.getByRole('alert').textContent).toBe('Client attached');
    expect(screen.getByRole('combobox').value).toBe('sync');
});

test('standard sessions keep the diagnostic clear and opening details changes nothing', () => {
    show([{ processName: 'mixxx.exe', activity: { state: 'running', syncTurns: { active: false } } }], undefined, false);
    const summary = screen.getByText('Advanced ASIO settings');
    expect(summary.parentElement.open).toBe(false);
    summary.click();
    expect(screen.getByRole('combobox').disabled).toBe(true);
    expect(screen.getByText('mixxx.exe · Standard')).toBeTruthy();
    expect(window.vasio.setAsioSync).not.toHaveBeenCalled();
});
