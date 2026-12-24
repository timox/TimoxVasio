import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { screen, fireEvent } from '@testing-library/dom';
import LogTail from './LogTail';

const line = (n, message = 'line ' + n) => ({ timestamp: '2026-12-24T00:00:' + String(n).padStart(2, '0') + '.000Z', level: 'info', component: 'audio', message });
let root, announce, unsubscribe;
const render = props => act(async () => root.render(<LogTail connected {...props} />));
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    unsubscribe = jest.fn();
    window.vasio = { subscribeEvents: jest.fn(listener => { announce = payload => listener({ event: 'diagnostics.entry', payload }); return unsubscribe; }),
        getDiagnostics: jest.fn().mockResolvedValue({ level: 'info', entries: [line(1), line(2)] }) };
    root = createRoot(document.body.appendChild(document.createElement('div')));
    // jsdom has no layout: 1000 px of lines in a 200 px view.
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
});
afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    delete HTMLElement.prototype.scrollHeight;
    delete HTMLElement.prototype.clientHeight;
    delete window.vasio;
});
const view = () => screen.getByRole('region', { name: 'Latest log lines' });

test('opens on the last lines and appends the ones the engine announces', async () => {
    await render();
    expect(view().scrollTop).toBe(1000);
    await act(async () => announce(line(3)));
    expect(view().textContent).toMatch(/line 1.*line 2.*line 3/);
    expect(window.vasio.getDiagnostics).toHaveBeenCalledTimes(1);
    await act(async () => root.render(null));
    expect(unsubscribe).toHaveBeenCalled();
});

test('a line written while the log is read appears once', async () => {
    let answer;
    window.vasio.getDiagnostics.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    await render();
    await act(async () => { announce(line(2)); announce(line(3)); });
    await act(async () => answer({ level: 'info', entries: [line(1), line(2)] }));
    expect(view().textContent.match(/line \d/g)).toEqual(['line 1', 'line 2', 'line 3']);
});

test('an event that arrives after the answer holding its line adds nothing', async () => {
    await render();
    await act(async () => { announce(line(2)); announce(line(3)); });
    expect(view().textContent.match(/line \d/g)).toEqual(['line 1', 'line 2', 'line 3']);
});

test('a full view drops its oldest lines only while following', async () => {
    window.vasio.getDiagnostics.mockResolvedValue({ level: 'info', entries: Array.from({ length: 500 }, (_, i) => line(i)) });
    await render();
    await act(async () => announce(line(500)));
    expect(view().querySelectorAll('tbody tr')).toHaveLength(500);
    view().scrollTop = 300;
    await act(async () => { fireEvent.scroll(view()); });
    await act(async () => announce(line(501)));
    expect(view().querySelectorAll('tbody tr')).toHaveLength(501);
});

test('reading older lines pauses the tail until Go to latest', async () => {
    await render();
    view().scrollTop = 300;
    await act(async () => { fireEvent.scroll(view()); });
    await act(async () => announce(line(3)));
    expect(view().scrollTop).toBe(300);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Go to latest' })); });
    expect(view().scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: 'Go to latest' })).toBeNull();
});

test('one view, filtered by component and by text', async () => {
    window.vasio.getDiagnostics.mockResolvedValue({ level: 'info', entries: [line(1), { ...line(2, 'Marie: tempo 98'), component: 'changes' }] });
    await render();
    const rows = () => [...view().querySelectorAll('tbody tr')].map(row => row.lastChild.textContent);
    expect(rows()).toEqual(['line 1', 'Marie: tempo 98']);
    await act(async () => { fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'changes' } }); });
    expect(rows()).toEqual(['Marie: tempo 98']);
    await act(async () => { fireEvent.change(screen.getByLabelText('Containing'), { target: { value: 'paul' } }); });
    expect(view().textContent).toMatch('No line matches this filter.');
});
