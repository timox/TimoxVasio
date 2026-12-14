import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent, waitFor } from '@testing-library/dom';
import DriverDiagnosisDialog from './DriverDiagnosisDialog';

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
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const steps = [
    { step: 'Registered ASIO driver', ok: true, detail: 'SSL ASIO Driver 1 {C0E4A803-D72F-4B6E-89B1-903E90F1F71B}' },
    { step: 'init() with the engine window', ok: false, detail: 'refused - No device is connected to the PC' }
];

test('shows each step with the driver answer, then resets the driver and diagnoses again', async () => {
    const diagnose = jest.fn().mockResolvedValue({ steps });
    const resetDriver = jest.fn().mockResolvedValue();
    const restartEngine = jest.fn().mockResolvedValue();
    await render(<DriverDiagnosisDialog diagnose={diagnose} resetDriver={resetDriver} restartEngine={restartEngine} onClose={() => {}} />);
    expect(await screen.findByText(/No device is connected to the PC/)).not.toBeNull();
    expect(screen.getByText(/✗ init\(\) with the engine window/)).not.toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reset physical driver' })); });
    await waitFor(() => expect(resetDriver).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Physical driver reset.')).not.toBeNull();
    expect(diagnose).toHaveBeenCalledTimes(2);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restart engine' })); });
    await waitFor(() => expect(restartEngine).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Engine restarted.')).not.toBeNull();
});

test('shows the error of a failed restart', async () => {
    const diagnose = jest.fn().mockResolvedValue({ steps });
    const failure = Object.assign(new Error('engine did not answer'), { code: 'ENGINE_UNAVAILABLE' });
    await render(<DriverDiagnosisDialog diagnose={diagnose} resetDriver={jest.fn()} restartEngine={jest.fn().mockRejectedValue(failure)} onClose={() => {}} />);
    await screen.findByText(/No device is connected/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restart engine' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('ENGINE_UNAVAILABLE: engine did not answer');
});
