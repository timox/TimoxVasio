import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import DiagnosticTerminal from './DiagnosticTerminal';

let root;
const render = dialog => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    return act(async () => root.render(dialog));
};
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    delete window.vasio;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const steps = [
    { step: 'Registered ASIO driver', ok: true, detail: 'SSL ASIO Driver 1 {C0E4A803-D72F-4B6E-89B1-903E90F1F71B}' },
    { step: 'init() with the engine window', ok: false, detail: 'refused - No device is connected to the PC' }
];

const click = name => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const input = () => screen.getByRole('textbox', { name: 'Diagnostic command' });
const submit = async command => {
    await act(async () => { fireEvent.change(input(), { target: { value: command } }); });
    await act(async () => { fireEvent.submit(input().form); });
};
test('checks run on request inline and repeat after a reset or confirmed restart', async () => {
    const diagnoseDriver = jest.fn().mockResolvedValue({ steps });
    window.vasio = { diagnoseDriver };
    const manageEngine = jest.fn();
    await render(<DiagnosticTerminal driverId="usb" resetLabel="Reset physical driver" manageEngine={manageEngine} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(diagnoseDriver).not.toHaveBeenCalled();
    await click('Diagnose driver');
    expect(screen.getByRole('log').textContent).toContain('✗ init() with the engine window');
    expect(screen.getByRole('log').textContent).toContain('No device is connected');
    await click('Reset physical driver');
    expect(manageEngine).toHaveBeenCalledWith('reset');
    expect(diagnoseDriver).toHaveBeenCalledTimes(2);
    await click('Restart engine');
    expect(manageEngine).toHaveBeenCalledTimes(1);
    await click('Confirm restart');
    expect(manageEngine).toHaveBeenCalledWith('restart');
    expect(diagnoseDriver).toHaveBeenCalledTimes(3);
});

test('show commands use the SDK topics, with history and clear, and no free shell', async () => {
    window.vasio = { diagnosticShow: jest.fn(async topic => 'output ' + topic) };
    await render(<DiagnosticTerminal />);
    for (const topic of ['state', 'devices', 'midi', 'midi-clock', 'midi-routes', 'midi-config', 'routes']) {
        await submit('show ' + topic);
        expect(screen.getByRole('log').textContent).toContain('output ' + topic);
    }
    await act(async () => { fireEvent.keyDown(input(), { key: 'ArrowUp' }); });
    expect(input().value).toBe('show routes');
    await click('Show WASAPI sessions');
    expect(window.vasio.diagnosticShow).toHaveBeenLastCalledWith('wasapi');
    await submit('show devices && exit');
    expect(screen.getByRole('log').textContent).toContain('Unknown command');
    expect(window.vasio.diagnosticShow).toHaveBeenCalledTimes(8);
    await submit('clear');
    expect(screen.getByRole('log').textContent).not.toContain('output routes');
});

test('reports restart failures and does not rerun checks on an unavailable engine', async () => {
    window.vasio = { diagnoseDriver: jest.fn() };
    const failure = Object.assign(new Error('engine did not answer'), { code: 'ENGINE_UNAVAILABLE' });
    await render(<DiagnosticTerminal driverId="usb" manageEngine={async () => failure} />);
    await click('Restart engine');
    await click('Confirm restart');
    expect(screen.getByRole('log').textContent).toContain('ENGINE_UNAVAILABLE · engine did not answer');
    expect(window.vasio.diagnoseDriver).not.toHaveBeenCalled();
});

test('exports all logs independently of the driver and handles cancellation and errors', async () => {
    const exportLogs = jest.fn().mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ count: 4, path: 'report.zip' })
        .mockRejectedValueOnce(new Error('Cannot write archive'));
    window.vasio = { exportLogs };
    await render(<DiagnosticTerminal locked />);
    await click('Export logs…');
    expect(screen.getByRole('log').textContent).not.toContain('Exported');
    await click('Export logs…');
    expect(screen.getByRole('log').textContent).toContain('Exported 4 log files · MIDI and WASAPI diagnostics · report.zip');
    await click('Export logs…');
    expect(screen.getByRole('log').textContent).toContain('Cannot write archive');
});

test('diagnoses MIDI without Show MIDI or a physical driver', async () => {
    window.vasio = { diagnoseMidi: jest.fn().mockResolvedValue('MidiSrv · Stopped') };
    await render(<DiagnosticTerminal locked />);
    await click('Diagnose MIDI');
    expect(screen.getByRole('log').textContent).toContain('MidiSrv · Stopped');
});
