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


def self_test():
    first = dict(count=1, sessionBeatTime=0., tempo=120., frames=480, rate=48000)
    second = dict(first, count=2, sessionBeatTime=.02)
    assert transition(first, second) == (1, 0.)
    assert abs(transition(first, dict(second, sessionBeatTime=.04))[1] - 480) < 1e-8
    assert transition(first, dict(second, count=3))[0] == 2
    assert transition(first, dict(second, count=1))[0] == 0
    assert abs(transition(first, dict(second, sessionBeatTime=0.))[1] + 480) < 1e-8
    print('Metadata transition checks passed')


def analyze(root):
    result, traces = {}, {}
    identity = ('frames', 'channels', 'rate', 'sessionBeatTime', 'tempo', 'sessionId')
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
            discontinuitiesWithConsecutiveSequence=sum(e['sequenceStep'] == 1 for e in events),
            mappedRows=len(mapped), minAgeMs=min(ages), medianAgeMs=statistics.median(ages),
            maxAgeMs=max(ages), arrivalsAfter160ms=sum(age > 160 for age in ages),
            minGapFrames=min((e['gapFrames'] for e in events), default=0),
            maxGapFrames=max((e['gapFrames'] for e in events), default=0),
            events=events)
        traces[platform] = rows
    indexes = {p: {r['count']: r for r in rows} for p, rows in traces.items()}
    common = sorted(indexes['windows'].keys() & indexes['linux'].keys())
    assert common, 'No common source sequences'
    mismatches = [n for n in common if any(indexes['windows'][n][k] != indexes['linux'][n][k]
                                          for k in identity)]
    result['comparison'] = dict(commonSequences=len(common), metadataMismatchSequences=mismatches,
        fiveMinuteComparisonQualified=all(result[p]['callbackWindowComplete'] for p in traces),
        limitation='Probe callbacks are separate subscriptions, before their own renderer; no source commit trace or exact timing of the existing receiver callback.')
    summary = {p: {k: v for k, v in info.items() if k != 'events'} for p, info in result.items()}
    (root / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    print(json.dumps(summary, indent=2))
    if not result['comparison']['fiveMinuteComparisonQualified']:
        print('INCOMPLETE CALLBACK COVERAGE: five-minute comparison is not qualified', file=sys.stderr)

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
    axes[2].axhline(160, color='gray', linestyle=':', label='Marge demandée : 160 ms')
    for ax in axes:
        ax.set(xlabel='Secondes depuis le premier callback de chaque sonde', ylabel='Millisecondes', xlim=(0, 300))
        ax.legend(); ax.grid(alpha=.2)
    fig.suptitle('Métadonnées avant les files et rendus Timox — deux abonnements de diagnostic')
    fig.savefig(root / 'metadata-timeline.png', dpi=160)
    plt.close(fig)


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
    else:
        assert len(sys.argv) <= 2, 'analyze.py [campaign directory | --self-test]'
        analyze(Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).parent)
