import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import GainInput from './GainInput';

const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
const type = (input, text) => act(async () => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
});
const validate = input => act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });

async function mount(value) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onCommit = jest.fn();
    await act(async () => root.render(<GainInput value={value} onCommit={onCommit} />));
    return { input: container.querySelector('input'), onCommit,
        unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

test('typing a negative gain sends nothing until it is validated, then sends it once', async () => {
    const { input, onCommit, unmount } = await mount(-6);
    for (const text of ['', '-1', '-12', '-12.5']) await type(input, text);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('-12.5');
    await validate(input);
    expect(onCommit.mock.calls).toEqual([[-12.5]]);
    await unmount();
});

test('an empty gain restores the current one and an excessive gain stops at the limit', async () => {
    const { input, onCommit, unmount } = await mount(-6);
    await type(input, '');
    await validate(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('-6');
    await type(input, '80');
    await validate(input);
    expect(onCommit.mock.calls).toEqual([[24]]);
    await unmount();
});
