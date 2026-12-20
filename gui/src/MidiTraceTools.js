import React, { useState } from 'react';
import { formatMidiWords } from './midi-model';
import { midiMonitorRows } from './midi-monitor-messages';

function cell(value, csv) {
    let text = String(value ?? '').replace(/[\r\n\t]/g, ' ');
    // Endpoint names come from devices and may be pasted into a spreadsheet.
    if (/^\s*[=+@-]/.test(text)) text = "'" + text;
    return csv ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function traceLines(port, rows, csv) {
    const header = ['Direction', 'Port', 'Port ID', 'Sequence', 'Count', 'Latest UTC', 'Message', 'Channel',
        'Data', 'Raw UMP', 'Event ns', 'Timestamp source', 'Frame', 'Generation'];
    return [header, ...rows.map(row => {
        const source = row.port || port;
        return [
        source.sent ? 'Sent' : 'Incoming', source.name, source.id, row.sequence, row.count,
        Number.isFinite(row.latest) ? new Date(row.latest).toISOString() : '', row.type, row.channel, row.detail, formatMidiWords(row.words),
        row.eventNs, row.timestampSource, row.frame, row.generation
        ];
    })].map(line => line.map(value => cell(value, csv)).join(csv ? ',' : '\t'));
}

export function traceText(port, rows, csv) {
    return traceLines(port, rows, csv).join('\r\n');
}

export function TraceActions({ port, rows, capture, conversation }) {
    const [status, setStatus] = useState('');
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(traceText(port, rows, false));
            setStatus(rows.length + ' rows copied.');
        } catch { setStatus('Clipboard unavailable. Select rows or export CSV.'); }
    };
    const download = () => {
        const packets = conversation || midiMonitorRows(capture.packets, 0, false).reverse();
        const blob = new Blob(['\uFEFF', traceText(port, packets, true)], { type: 'text/csv;charset=utf-8' });
        const link = document.createElement('a');
        link.download = conversation ? 'MIDI-conversation-' + Date.now() + '.csv' : 'MIDI-' + (port.sent ? 'sent-' : 'incoming-') +
            port.name.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 64) + '-' + Date.now() + '.csv';
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <div className="patchbay-toolbar-actions">
        <button type="button" disabled={!rows.length} onClick={copy}>Copy displayed rows</button>
        <button type="button" disabled={!conversation?.length && !capture?.packets.length} onClick={download}
            title="All retained packets, oldest first, including hidden ticks">Export all CSV</button>
        {status && <span role="status">{status}</span>}
    </div>;
}

export function MonitorDivider({ width, setWidth }) {
    const resize = value => setWidth(Math.max(20, Math.min(85, Math.round(value))));
    const measured = element => {
        const panel = element.nextElementSibling;
        return panel.getBoundingClientRect().width / element.parentElement.getBoundingClientRect().width * 100;
    };
    return <div role="separator" aria-label="MIDI monitor width" aria-orientation="vertical"
        tabIndex={0} className="midi-divider" title="Drag left to widen · Double-click to reset"
        aria-valuemin={20} aria-valuemax={85} aria-valuenow={width ?? 50}
        aria-valuetext={width ? width + '%' : 'Automatic'}
        onDoubleClick={() => setWidth(null)}
        onPointerDown={e => {
            if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const area = e.currentTarget.parentElement.getBoundingClientRect();
            if (area.width) resize((area.right - e.clientX) * 100 / area.width);
        }}
        onKeyDown={e => {
            const current = width ?? (measured(e.currentTarget) || 50);
            const next = { ArrowLeft: current + 5, ArrowRight: current - 5, Home: 20, End: 85 }[e.key];
            if (next !== undefined) { e.preventDefault(); resize(next); }
        }} />;
}
