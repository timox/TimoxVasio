import React, { useEffect, useRef, useState } from 'react';

const minimumDb = -120;
const maximumDb = 24;

// Typing stays local: the gain leaves on the browser's own "change" event, that is
// Enter, leaving the field, or one step of the arrows. A half-typed "-12.5" is never sent.
export default function GainInput({ value, onCommit, ...props }) {
    const field = useRef(null);
    const [draft, setDraft] = useState(null);
    const latest = useRef(null);
    latest.current = { value, onCommit };

    useEffect(() => {
        const input = field.current;
        const commit = () => {
            const typed = input.value === '' ? NaN : Number(input.value);
            setDraft(null);
            if (!Number.isFinite(typed)) return;
            const gainDb = Math.min(maximumDb, Math.max(minimumDb, typed));
            if (gainDb !== latest.current.value) latest.current.onCommit(gainDb);
        };
        input.addEventListener('change', commit);
        return () => input.removeEventListener('change', commit);
    }, []);

    return <input {...props} ref={field} type="number" min={minimumDb} max={maximumDb} step="0.1"
        value={draft ?? value} onChange={event => setDraft(event.target.value)} onBlur={() => setDraft(null)} />;
}
