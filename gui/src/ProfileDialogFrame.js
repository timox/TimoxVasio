import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// The modal shell of the profile dialogs: Escape and the backdrop close it.
export default function ProfileDialogFrame({ title, onClose, children }) {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        const keydown = event => { if (event.key === 'Escape') close.current(); };
        document.addEventListener('keydown', keydown);
        return () => document.removeEventListener('keydown', keydown);
    }, []);
    return createPortal(<div className="routing-dialog-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
    }}><section className="routing-dialog profile-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="routing-dialog-heading"><h2>{title}</h2>
            <button type="button" autoFocus onClick={onClose}>Close</button></div>
        {children}
    </section></div>, document.body);
}
