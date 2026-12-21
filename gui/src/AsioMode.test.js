import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import AsioMode from './AsioMode';

import AudioHelpDialog from './AudioHelpDialog';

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
function Panel({ state, refreshState }) {
    const [topic, setTopic] = React.useState(null);
    return <>
        <AsioMode state={state} refreshState={refreshState} onHelp={setTopic} />
        {topic && <AudioHelpDialog topic={topic} onClose={() => setTopic(null)} />}
    </>;
}
function show(requested, clients = [], refreshState = jest.fn()) {
    const state = { engine: { asioSyncRequested: requested }, virtualDrivers: [{ clients }] };
    act(() => root.render(<Panel state={state} refreshState={refreshState} />));
}
const toggle = () => screen.getByRole('checkbox', { name: /Try lower latency/ });

test('normal sessions stay collapsed without a list of clients or mode labels', () => {
    show(false, [{processName: 'mixxx.exe'}, {processName: 'scsynth.exe'}]);
    const summary = screen.getByText('Advanced');
    expect(summary.parentElement.open).toBe(false);
    expect(screen.queryByText(/mixxx|scsynth|Standard|asynchronous/i)).toBeNull();
    summary.click();
    expect(toggle().disabled).toBe(true);
    expect(toggle().checked).toBe(false);
    expect(window.vasio.getState).not.toHaveBeenCalled();
    expect(window.vasio.setAsioSync).not.toHaveBeenCalled();
});

test('help explains eligibility while the setting is locked and restores focus', () => {
    show(true, [{ processName: 'mixxx.exe' }]);
    screen.getByText('Advanced').click();
    const button = screen.getByRole('button', { name: 'When should I use this?' });
    button.focus();
    act(() => fireEvent.click(button));
    expect(screen.getByRole('dialog').textContent).toMatch(/Mixxx to SCMixer/);
    act(() => fireEvent.click(screen.getByText('Close help')));
    expect(document.activeElement).toBe(button);
    expect(toggle().checked).toBe(true);
    expect(window.vasio.setAsioSync).not.toHaveBeenCalled();
});

test.each([true, false])('explicitly changing preference from %s refreshes once', async requested => {
    const refresh = jest.fn();
    show(requested, [], refresh);
    screen.getByText('Advanced').click();
    await act(async () => { fireEvent.click(toggle()); });
    expect(window.vasio.setAsioSync).toHaveBeenCalledWith(!requested);
    expect(refresh).toHaveBeenCalledTimes(1);
});

test('failed change preserves the engine preference', async () => {
    window.vasio.setAsioSync.mockRejectedValueOnce(new Error('Client attached'));
    show(true);
    screen.getByText('Advanced').click();
    await act(async () => { fireEvent.click(toggle()); });
    expect(screen.getByRole('alert').textContent).toBe('Client attached');
    expect(toggle().checked).toBe(true);
});
