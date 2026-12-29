function formatSessions({ sessions, error }) {
    const lines = ['WASAPI sessions · ' + new Date().toISOString()];
    if (error) lines.push('Incomplete snapshot · ' + error);
    if (!sessions.length && !error) lines.push('No sessions reported on active Windows audio devices.');
    const clean = text => text.replace(/[\r\n\t]/g, ' ');
    const rows = sessions.map(session => {
        const name = session.system ? 'System sounds' : session.application || 'Process unavailable';
        const process = session.pid ? (session.shared ? 'Creator PID ' : 'PID ') + session.pid : 'PID unavailable';
        return [clean(name), session.state, session.direction, clean(session.device), process,
            'Session ' + (session.id || 'ID unavailable')].join(' · ');
    });
    lines.push(...rows.sort((a, b) => a.localeCompare(b)));
    lines.push('Active means a stream is running, even if silent. Inactive means no stream is running. Expired means all streams have closed.',
        'The name is the current executable at the reported PID. Compare session IDs across snapshots, since Windows can reuse PIDs.');
    return lines.join('\n');
}
module.exports = { formatSessions };
