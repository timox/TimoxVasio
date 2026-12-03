import React, { useLayoutEffect, useState } from 'react';
import './AppThemeToggle.css';

const themeStorageKey = 'timoxvasio.theme.v1';

export function useAppTheme() {
    const [darkMode, setDarkMode] = useState(() => {
        try {
            return window.localStorage.getItem(themeStorageKey) === 'dark';
        } catch {
            return false;
        }
    });

    useLayoutEffect(() => {
        document.documentElement.toggleAttribute('data-timox-dark', darkMode);
        return () => document.documentElement.removeAttribute('data-timox-dark');
    }, [darkMode]);

    function toggleTheme() {
        const nextDarkMode = !darkMode;
        setDarkMode(nextDarkMode);
        try {
            window.localStorage.setItem(themeStorageKey, nextDarkMode ? 'dark' : 'light');
        } catch {
            // The theme still works for this session when storage is unavailable.
        }
    }

    return { darkMode, toggleTheme };
}

export default function AppThemeToggle({ darkMode, toggleTheme }) {
    return (
        <button type="button" className="app-theme-toggle" aria-label="Dark mode" aria-pressed={darkMode}
            title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="var(--theme-icon-outline-width)"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                {darkMode ? <><circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42" /></>
                    : <path d="M20.5 15.1A8.8 8.8 0 0 1 8.9 3.5a8.8 8.8 0 1 0 11.6 11.6Z" />}
            </svg>
        </button>
    );
}
