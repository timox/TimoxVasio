import { emptyHistory, linkSnapshot, observeLink } from './link-session';

const sample = bpm => linkSnapshot(null, { enabled: true, peers: 2, bpm });
test('Link session uses measured local roles and never borrows tempo from an unrelated generator', () => {
    expect(linkSnapshot({ mode: 'manual', bpm: 90 }, { enabled: false })).toEqual({ state: 'Inactive' });
    expect(linkSnapshot({ mode: 'link-lead', source: 'usb', locked: true }, { enabled: true, peers: 0, bpm: 120 }))
        .toMatchObject({ role: 'Publishing · Link Lead', peers: 0, source: 'usb', bpm: 120 });
    expect(linkSnapshot({ mode: 'link-lead', locked: false, bpm: 90 }, null).bpm).toBeNull();
    expect(linkSnapshot({ mode: 'mixxx-sync', locked: true, bpm: 90 }, null).bpm).toBeNull();
    expect(linkSnapshot({ mode: 'link', linkPeers: 2, bpm: 125 }, { enabled: false })).toMatchObject({ peers: 2, bpm: 125 });
    expect(linkSnapshot({ mode: 'link' }, { enabled: true, bpm: 130, peers: 3 }, true)).toEqual({ state: 'Unavailable' });
});
test('alternating jumps are a warning only inside one continuous window', () => {
    const warning = (samples, interval = 500) => samples.reduce((log, s, i) => observeLink(log, s, i * interval),
        emptyHistory).events.some(e => e.kind === 'Check tempo');
    const jumps = [120, 126, 120, 126].map(sample);
    expect(warning(jumps)).toBe(true);
    expect(warning(jumps, 3000)).toBe(false);
    expect(warning([120, 122, 124, 127].map(sample))).toBe(false);
    expect(warning([120, 120.2, 120, 120.2].map(sample))).toBe(false);
    expect(warning([...jumps.slice(0, 3), { state: 'Unavailable' }, jumps[3]])).toBe(false);
    expect(warning([...jumps.slice(0, 3), { ...jumps[3], peers: 1 }])).toBe(false);
});
test('history is bounded and ignores repeated observations', () => {
    let log = emptyHistory;
    for (let i = 0; i < 150; i++) log = observeLink(log, sample(100 + i), i);
    expect(log.events).toHaveLength(100);
    expect(observeLink(log, sample(249), 200)).toBe(log);
});
