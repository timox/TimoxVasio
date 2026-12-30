"""Compare official SDK chunk metadata before Timox queues/rendering."""
import csv
import gzip
import json
from pathlib import Path
import statistics
import sys


def transition(previous, current):
    sequence = current['count'] - previous['count']
    gap_seconds = ((current['sessionBeatTime'] - previous['sessionBeatTime'])
                   * 60 / previous['tempo'] - previous['frames'] / previous['rate'])
    return sequence, gap_seconds * previous['rate']


def compare(traces, complete):
    identity = ('frames', 'channels', 'rate', 'sessionBeatTime', 'tempo', 'sessionId')
    indexes = {p: {r['count']: r for r in rows} for p, rows in traces.items()}
    common = sorted(indexes['windows'].keys() & indexes['linux'].keys())
    assert common, 'No common source sequences'
    mismatches = [n for n in common if any(indexes['windows'][n][k] != indexes['linux'][n][k]
                                          for k in identity)]
    seconds = sum(indexes['windows'][n]['frames'] / indexes['windows'][n]['rate'] for n in common)
    return dict(commonSequences=len(common), metadataMismatchSequences=mismatches,
        commonPcmSeconds=seconds, fiveMinuteComparisonQualified=seconds > 298 and complete,
        limitation='Probe callbacks are separate subscriptions, before their own renderer; no source commit trace or exact timing of the existing receiver callback.')


def self_test():
    first = dict(count=1, sessionBeatTime=0., tempo=120., frames=480, rate=48000)
    second = dict(first, count=2, sessionBeatTime=.02)
    assert transition(first, second) == (1, 0.)
    assert abs(transition(first, dict(second, sessionBeatTime=.04))[1] - 480) < 1e-8
    assert transition(first, dict(second, count=3))[0] == 2
    assert transition(first, dict(second, count=1))[0] == 0
    assert abs(transition(first, dict(second, sessionBeatTime=0.))[1] + 480) < 1e-8
    rows = [dict(first, count=n, channels=2, sessionId='test') for n in range(60001)]
    comparison = compare(dict(windows=rows[:30001], linux=rows[30000:]), True)
    assert comparison['commonSequences'] == 1 and not comparison['fiveMinuteComparisonQualified']
    assert compare(dict(windows=rows, linux=rows), True)['fiveMinuteComparisonQualified']
    print('Metadata transition checks passed')


def analyze(root):
    result, traces = {}, {}
    for platform in ('windows', 'linux'):
        with gzip.open(root / (platform + '.csv.gz'), 'rt') as source:
            rows = list(csv.DictReader(source))
        assert len(rows) > 10000, 'Incomplete metadata capture'
        for row in rows:
            for key in ('count', 'frames', 'channels', 'rate', 'arrivalUs', 'mapped', 'originUs'):
                row[key] = int(row[key])
            for key in ('sessionBeatTime', 'tempo'):
                row[key] = float(row[key])
            assert row['rate'] == 48000 and row['channels'] == 2 and row['tempo'] > 0
        assert len({row['sessionId'] for row in rows}) == 1
        events = []
        sequence_gaps = non_increasing = 0
        for before, after in zip(rows, rows[1:]):
            step, gap = transition(before, after)
            if step > 1:
                sequence_gaps += step - 1
            if step <= 0:
                non_increasing += 1
            # SDK beat precision is one microbeat; at 120 BPM 0.1 frame exceeds its rounding.
            if step != 1 or abs(gap) > .1:
                events.append(dict(count=after['count'], sequenceStep=step, gapFrames=gap,
                                   elapsedSeconds=(after['arrivalUs'] - rows[0]['arrivalUs']) / 1e6))
        mapped = [r for r in rows if r['mapped']]
        ages = [(r['arrivalUs'] - r['originUs']) / 1000 for r in mapped]
        span = (rows[-1]['arrivalUs'] - rows[0]['arrivalUs']) / 1e6
        assert 0 < span < 301, 'Invalid callback window'
        result[platform] = dict(rows=len(rows), spanSeconds=span,
            callbackWindowComplete=span > 298,
            missingSequences=sequence_gaps, nonIncreasingSequences=non_increasing,
            unobservedSequenceIds=max(r['count'] for r in rows)-min(r['count'] for r in rows)+1-len({r['count'] for r in rows}),
            duplicateCallbacks=len(rows)-len({r['count'] for r in rows}),
            discontinuitiesWithConsecutiveSequence=sum(e['sequenceStep'] == 1 for e in events),
            mappedRows=len(mapped), minAgeMs=min(ages), medianAgeMs=statistics.median(ages),
            maxAgeMs=max(ages), arrivalsAfter160ms=sum(age > 160 for age in ages),
            minGapFrames=min((e['gapFrames'] for e in events), default=0),
            maxGapFrames=max((e['gapFrames'] for e in events), default=0),
            events=events)
        traces[platform] = rows
    result['comparison'] = compare(traces, all(result[p]['callbackWindowComplete'] for p in traces))
    snapshots = [json.loads(line) for line in (root / 'linux.jsonl').read_text().splitlines()]
    assert len(snapshots) == 31 and abs(snapshots[-1]['elapsedSeconds'] - 300) < .1
    first, last = (row['state']['subscribe'] for row in (snapshots[0], snapshots[-1]))
    keys = ('receivedFrames', 'frames', 'signalBlockFrames', 'lateFrames', 'silencedFrames',
            'rejectedBlocks', 'missingSequences', 'foreignBlocks')
    counters = {key: last[key] - first[key] for key in keys}
    assert all(value >= 0 for value in counters.values())
    result['linuxReceiver'] = dict(offsetMs=first['offsetMs'], countersDelta=counters,
        signalObserved=counters['signalBlockFrames'] > 0,
        silencePercent=100*counters['silencedFrames']/(counters['frames']+counters['silencedFrames']))
    meta = json.loads((root / 'metadata.json').read_text())
    if 'pwarWindowsPid' in meta:
        paired = [json.loads(line) for line in (root / 'pwar-paired.jsonl').read_text().splitlines()]
        assert len(paired) == 31 and abs(paired[-1]['elapsedSeconds']-300) < .1
        for row in paired:
            client = row['windows']
            assert client['pid'] == meta['pwarWindowsPid'] and client['state'] == 'running'
            assert client['protocol'] == 'pwar' and client['blockFrames'] == 1024 and client['sampleRate'] == 48000
        pfirst, plast = paired[0]['linux']['stats'], paired[-1]['linux']['stats']
        pkeys = ('played_frames', 'silenced_frames', 'rx_dropped_frames', 'invalid_packets', 'rx_packets')
        pdeltas = {key: plast[key]-pfirst[key] for key in pkeys}
        wkeys = ('tx_packets', 'tx_dropped_frames', 'tx_expired_frames', 'tx_send_failures')
        wdeltas = {key: paired[-1]['windows']['status'][key]-paired[0]['windows']['status'][key] for key in wkeys}
        assert all(value >= 0 for value in (*pdeltas.values(), *wdeltas.values()))
        result['pwar'] = dict(linuxCountersDelta=pdeltas, windowsTxCountersDelta=wdeltas,
            silencePercent=100*pdeltas['silenced_frames']/(pdeltas['played_frames']+pdeltas['silenced_frames']),
            linuxCounterSpanSeconds=(int(paired[-1]['linux']['journalRealtimeUs'])-int(paired[0]['linux']['journalRealtimeUs']))/1e6,
            localQueueLimitMs=paired[0]['windows']['maxQueueMs'],
            limitation='Windows return direction is unused; its silenced_frames is excluded. Local queue age limit is not a Link presentation offset. Linux counters sampled from one-second journal reports.')
    summary = {p: {k: v for k, v in info.items() if k != 'events'} for p, info in result.items()}
    (root / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    print(json.dumps(summary, indent=2))
    if not result['comparison']['fiveMinuteComparisonQualified']:
        print('COMPARISON COVERAGE INCOMPLETE: individual spans and common PCM seconds are reported separately', file=sys.stderr)

    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(3, 1, figsize=(11, 10), layout='constrained')
    for platform, label, color in (('windows', 'Windows local', '#0369a1'), ('linux', 'Linux réseau', '#b45309')):
        rows = traces[platform]
        elapsed = [(r['arrivalUs'] - rows[0]['arrivalUs']) / 1e6 for r in rows]
        events = result[platform]['events']
        axes[0].scatter([e['elapsedSeconds'] for e in events], [e['gapFrames'] / 48 for e in events],
                        s=14, label=label, color=color)
        axes[1].plot(elapsed[1:], [(b['arrivalUs'] - a['arrivalUs']) / 1000 for a, b in zip(rows, rows[1:])],
                     linewidth=.6, label=label, color=color)
        axes[2].plot([x for x, r in zip(elapsed, rows) if r['mapped']],
                     [(r['arrivalUs'] - r['originUs']) / 1000 for r in rows if r['mapped']],
                     linewidth=.6, label=label, color=color)
    axes[0].set_title('Écart entre début transmis et fin du chunk précédent (toutes séquences)')
    axes[1].set_title('Intervalle entre callbacks du SDK')
    axes[2].set_title('Âge du début du chunk au callback, selon le mapping Link local')
    axes[2].axhline(first['offsetMs'], color='gray', linestyle=':', label=f"Marge demandée : {first['offsetMs']} ms")
    for ax in axes:
        ax.set(xlabel='Secondes depuis le premier callback de chaque sonde', ylabel='Millisecondes', xlim=(0, 300))
        ax.legend(); ax.grid(alpha=.2)
    fig.suptitle('Métadonnées avant les files et rendus Timox — deux abonnements de diagnostic')
    fig.savefig(root / 'metadata-timeline.png', dpi=160)
    plt.close(fig)
    if 'pwar' in result:
        fig, axes = plt.subplots(2, 1, figsize=(11, 7), layout='constrained', sharex=True)
        for ax, lkey, pkey, title in zip(axes, ('silencedFrames', 'lateFrames'),
                ('silenced_frames', 'rx_dropped_frames'),
                ('Silence de remplissage', 'Retard Link / rejet de réception PWAR : catégories distinctes')):
            ax.plot([row['elapsedSeconds'] for row in snapshots],
                [(row['state']['subscribe'][lkey]-first[lkey])/48 for row in snapshots],
                marker='.', color='#0369a1', label=f"Link, marge {first['offsetMs']} ms")
            ax.plot([row['elapsedSeconds'] for row in paired],
                [(row['linux']['stats'][pkey]-pfirst[pkey])/48 for row in paired],
                marker='.', color='#b45309', label='PWAR, même fenêtre')
            ax.set(title=title, ylabel='Durée cumulée (ms)', xlim=(0, 300), ylim=(0, None))
            ax.legend(); ax.grid(alpha=.2)
        axes[-1].set_xlabel('Secondes depuis le départ des relevés comparatifs')
        fig.suptitle('Réceptions Linux simultanées : source Fileplayer commune')
        fig.supxlabel('Baselines soustraites. Relevés de 10 s ; durée maximale d’une coupure non mesurée.', fontsize=10)
        fig.savefig(root / 'receiver-comparison.png', dpi=160)
        plt.close(fig)


def overview(root):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    paths = ('80ms', '160ms', 'ethernet/80ms', 'ethernet/160ms')
    data = [json.loads((root / 'pwar-comparison' / path / 'summary.json').read_text()) for path in paths]
    fig, axes = plt.subplots(1, 2, figsize=(12, 5), layout='constrained')
    for ax, percent in zip(axes, (False, True)):
        for offset, protocol, color in ((-.18, 'linuxReceiver', '#0369a1'), (.18, 'pwar', '#b45309')):
            values = [entry[protocol]['silencePercent'] if percent else
                (entry[protocol]['countersDelta']['silencedFrames'] if protocol == 'linuxReceiver' else
                 entry[protocol]['linuxCountersDelta']['silenced_frames']) / 48 for entry in data]
            ax.bar([i+offset for i in range(4)], values, width=.36, color=color, label='Link' if protocol == 'linuxReceiver' else 'PWAR')
        ax.set_xticks(range(4), ('Wi-Fi\n80 ms', 'Wi-Fi\n160 ms', 'Ethernet\n80 ms', 'Ethernet\n160 ms'))
        ax.set_ylabel('Pourcentage des trames de sortie' if percent else 'Silence cumulé (ms)')
        ax.grid(axis='y', alpha=.2);ax.legend()
    fig.suptitle('Silence de remplissage Linux — quatre fenêtres de 300 s')
    fig.supxlabel('80/160 ms : décalage Link. File PWAR Windows limitée à 160 ms dans les quatre essais.\nOrdre séquentiel ; ni test aveugle ni mesure de durée maximale d’une coupure.', fontsize=10)
    fig.savefig(root / 'comparative-silence.png', dpi=160)
    plt.close(fig)


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
    elif sys.argv[1:] == ['--overview']:
        overview(Path(__file__).parent)
    else:
        assert len(sys.argv) <= 2, 'analyze.py [campaign directory | --self-test]'
        analyze(Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).parent)
