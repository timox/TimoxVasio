import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { engineClient } from './engine-client';

const recent = 100;
const most = 500; // Limit of GET /api/v1/diagnostics.
const key = entry => [entry.timestamp, entry.component, entry.message].join('\u0000');

// The end of the engine log, followed live: the engine announces each new line.
export default function LogTail({ connected, error }) {
    const [level, setLevel] = useState('info');
    const [entries, setEntries] = useState([]);
    const [failure, setFailure] = useState('');
    const [loading, setLoading] = useState(false);
    const [request, setRequest] = useState({ limit: recent });
    const [following, setFollowing] = useState(true);
    const followingNow = useRef(true);
    followingNow.current = following;
    const view = useRef(null);
    const fromBottom = useRef(0);
    const reloaded = useRef(false);
    const [component, setComponent] = useState('');
    const [text, setText] = useState('');

    useEffect(() => {
        let live = true, early = [];
        // Lines of the answer whose event may still be on its way.
        let known = new Set();
        const add = entry => {
            if (known.delete(key(entry))) return;
            // While paused, nothing leaves the top: the line being read must not move.
            setEntries(old => followingNow.current ? [...old, entry].slice(-most) : [...old, entry]);
        };
        // Subscribe before reading: a line written in between arrives twice, never zero times.
        const unsubscribe = engineClient.supports('subscribeEvents') ? engineClient.subscribeEvents(message => {
            if (message.event !== 'diagnostics.entry') return;
            if (early) early.push(message.payload); else add(message.payload);
        }) : () => {};
        setLoading(true);
        Promise.resolve().then(() => engineClient.getDiagnostics(request.limit)).then(result => {
            if (!live) return;
            known = new Set(result.entries.map(key));
            setLevel(result.level);
            reloaded.current = true;
            setEntries([...result.entries, ...early.filter(entry => !known.delete(key(entry)))]);
            setFailure(result.engineError || '');
        }).catch(problem => { if (live) setFailure(problem.message); }).finally(() => {
            if (!live) return;
            early = null;
            setLoading(false);
        });
        return () => { live = false; unsubscribe(); };
    }, [request, connected]);

    // Stay on the last line, or on the line being read: new lines come below it, a reload adds older ones above.
    useLayoutEffect(() => {
        const box = view.current;
        if (following) box.scrollTop = box.scrollHeight;
        else if (reloaded.current) box.scrollTop = Math.max(0, box.scrollHeight - fromBottom.current);
        reloaded.current = false;
        // Only new content moves the view; scrolling itself never does.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entries, component, text]);

    const measure = () => { fromBottom.current = view.current.scrollHeight - view.current.scrollTop; };
    const scrolled = () => {
        measure();
        setFollowing(fromBottom.current - view.current.clientHeight < 8);
    };
    const latest = () => { view.current.scrollTop = view.current.scrollHeight; setFollowing(true); };
    const changeLevel = async value => {
        try { await engineClient.setDiagnosticLevel(value); setLevel(value); }
        catch (problem) { setFailure(problem.message); }
    };

    const components = [...new Set(entries.map(entry => entry.component))].sort();
    const wanted = text.trim().toLowerCase();
    const shown = entries.filter(entry => (!component || entry.component === component) &&
        (!wanted || entry.message.toLowerCase().includes(wanted)));

    return <section className="section diagnostics-view">
        <div className="section-heading"><div><h2>Engine and changes</h2><p className="hint">Latest lines, updated live. Complete files: %LOCALAPPDATA%\TimoxVasio\logs</p></div>
            <div className="diagnostics-actions"><label className="field">Show<select value={component} onChange={event => setComponent(event.target.value)}><option value="">Everything</option>
                {[...new Set([...components, ...(component ? [component] : [])])].map(name => <option key={name} value={name}>{name}</option>)}</select></label>
                <label className="field">Containing<input type="search" value={text} onChange={event => setText(event.target.value)} /></label>
                <label className="field">Log level<select value={level} onChange={event => changeLevel(event.target.value)}><option value="info">Standard</option><option value="debug">Detailed</option></select></label>
                {request.limit === recent && entries.length >= recent &&
                    <button type="button" disabled={loading} onClick={() => { measure(); setFollowing(false); setRequest({ limit: most }); }}>Show older lines</button>}
                <button type="button" onClick={() => { measure(); setRequest({ ...request }); }} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div></div>
        {(error || failure) && <div className="error-panel">{error || failure}</div>}
        <div className="log-table-wrap log-tail" ref={view} onScroll={scrolled} tabIndex={0} role="region" aria-label="Latest log lines">
            <table className="log-table"><thead><tr><th>UTC time</th><th>Level</th><th>Component</th><th>Message</th></tr></thead>
                <tbody>{shown.map((entry, index) => <tr key={`${entry.timestamp}-${index}`}><td>{entry.timestamp}</td><td><span className={`log-level ${entry.level}`}>{entry.level}</span></td><td>{entry.component}</td><td>{entry.message}</td></tr>)}
                    {!shown.length && <tr><td colSpan="4" className="empty-log">{entries.length ? 'No line matches this filter.' : 'No log entries recorded.'}</td></tr>}</tbody></table></div>
        <div className="log-tail-state"><span className="hint" role="status">{following ? 'Following new lines' : 'Paused while you read older lines'}</span>
            {!following && <button type="button" onClick={latest}>Go to latest</button>}</div>
    </section>;
}
