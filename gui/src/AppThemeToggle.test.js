import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AppThemeToggle, { useAppTheme } from './AppThemeToggle';

function ThemeControl() {
    const { darkMode, toggleTheme } = useAppTheme();
    return <AppThemeToggle darkMode={darkMode} toggleTheme={toggleTheme} />;
}

test('switches the document theme and restores the preference on remount', () => {
    const container = document.createElement('div');
    let root = createRoot(container);
    window.localStorage.clear();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    try {
        act(() => root.render(<ThemeControl />));
        expect(container.querySelector('button').getAttribute('aria-label')).toBe('Dark mode');
        expect(container.querySelector('button').title).toBe('Switch to dark mode');
        expect(container.querySelector('button').textContent.trim()).toBe('');
        expect(container.querySelector('button svg').getAttribute('aria-hidden')).toBe('true');
        expect(container.querySelector('button').getAttribute('aria-pressed')).toBe('false');
        expect(document.documentElement.hasAttribute('data-timox-dark')).toBe(false);

        act(() => container.querySelector('button').click());
        expect(container.querySelector('button').getAttribute('aria-pressed')).toBe('true');
        expect(container.querySelector('button').title).toBe('Switch to light mode');
        expect(document.documentElement.hasAttribute('data-timox-dark')).toBe(true);

        act(() => root.unmount());
        root = createRoot(container);
        act(() => root.render(<ThemeControl />));
        expect(container.querySelector('button').getAttribute('aria-pressed')).toBe('true');
        expect(document.documentElement.hasAttribute('data-timox-dark')).toBe(true);

        act(() => container.querySelector('button').click());
        act(() => root.unmount());
        root = createRoot(container);
        act(() => root.render(<ThemeControl />));
        expect(container.querySelector('button').getAttribute('aria-pressed')).toBe('false');
        expect(document.documentElement.hasAttribute('data-timox-dark')).toBe(false);
    } finally {
        act(() => root.unmount());
        window.localStorage.clear();
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
