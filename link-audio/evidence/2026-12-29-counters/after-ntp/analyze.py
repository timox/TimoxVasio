"""Recompute the software clock observations and figures (NumPy, Matplotlib)."""
import csv
from datetime import datetime
import gzip
import json
from pathlib import Path
import sys

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np

root = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else Path(__file__).resolve().parent
assert len(sys.argv) <= 2, 'Usage: analyze.py [campaign directory]'
meta = json.loads((root / 'metadata.json').read_text())
linux = [json.loads(line) for line in (root / 'linux.jsonl').read_text().splitlines()]
with gzip.open(root / 'windows.jsonl.gz', 'rt') as source:
    windows = [json.loads(line) for line in source]
with gzip.open(root / 'pipewire-clocks.csv.gz', 'rt') as source:
    clocks = list(csv.DictReader(source))
seconds = lambda value: datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()
start, end = seconds(meta['startUtc']), seconds(meta['endUtc'])
assert len(linux) == 31 and abs(linux[-1]['elapsedSeconds'] - 300) < 0.1
assert len(clocks) == meta['clockSamples']
assert end - start >= 300
windows = [row for row in windows if start <= seconds(row['utc']) <= end]
assert len(windows) > 500
counter_names = ('receivedFrames', 'frames', 'signalBlockFrames', 'lateFrames',
                 'silencedFrames', 'rejectedBlocks', 'missingSequences', 'foreignBlocks')
def delta(first, last):
    result = {key: last[key] - first[key] for key in counter_names}
    assert all(value >= 0 for value in result.values())
    return result

win_first, win_last = meta['windowsBaseline']['audio'], meta['windowsFinal']['audio']
linux_first, linux_last = linux[0]['state']['subscribe'], linux[-1]['state']['subscribe']
offset = linux_first['offsetMs']
assert offset == linux_last['offsetMs'] == win_first['subscribe']['offsetMs'] == win_last['subscribe']['offsetMs']
for rows in ([row['state']['subscribe'] for row in linux],
             [row['status']['audio']['subscribe'] for row in windows]):
    for previous, current in zip(rows, rows[1:]):
        delta(previous, current)
    assert all(row['error'] is None for row in rows)

nsec = np.array([int(row['nsec']) for row in clocks], dtype=np.int64)
positions = np.array([int(row['position']) for row in clocks], dtype=np.int64)
assert np.all(np.diff(nsec) > 0) and np.all(np.diff(positions) == 1024)
x = (nsec - nsec[0]) * 1e-9
assert 299.8 < x[-1] < 300.2, 'Incomplete PipeWire clock window'
y = (positions - positions[0]).astype(float)
rate, intercept = np.polyfit(x, y, 1)
residual = y - (rate * x + intercept)
mono = np.array([row['monotonicNs'] for row in linux], dtype=np.int64)
raw = np.array([row['rawNs'] for row in linux], dtype=np.int64)
raw_per_mono = np.polyfit((mono - mono[0]) * 1e-9, (raw - raw[0]) * 1e-9, 1)[0]
win_mature = [row for row in windows if row['status']['audio']['clockSpanSeconds'] >= 20]
win_rates = np.array([row['status']['audio']['clockRateHz'] for row in win_mature])
pw_diff_ppm = (np.array([float(row['diff']) for row in clocks]) - 1) * 1e6
summary = {
    'startUtc': meta['startUtc'], 'endUtc': meta['endUtc'], 'durationSeconds': end - start,
    'offsetMs': offset,
    'windowsObservations': len(windows), 'linuxSnapshots': len(linux), 'pipewireCycles': len(clocks),
    'windows': {
        'reference': 'QPC; existing moving AudioTimebase fit, span >=20 s',
        'matureObservations': len(win_mature),
        'medianHz': float(np.median(win_rates)), 'minHz': float(win_rates.min()), 'maxHz': float(win_rates.max()),
        'medianPpm': float((np.median(win_rates) / 48000 - 1) * 1e6),
        'missedFramesDelta': win_last['missedFrames'] - win_first['missedFrames'],
        'correctionPpmMin': min(row['status']['audio']['subscribe']['correctionPpm'] for row in windows),
        'correctionPpmMax': max(row['status']['audio']['subscribe']['correctionPpm'] for row in windows),
        'countersDelta': delta(win_first['subscribe'], win_last['subscribe'])},
    'linux': {
        'reference': 'PipeWire graph clock against CLOCK_MONOTONIC',
        'linearFitHz': float(rate), 'linearFitPpm': float((rate / 48000 - 1) * 1e6),
        'positionResidualRmsFrames': float(np.sqrt(np.mean(residual ** 2))),
        'driverRateDiffMedianPpm': float(np.median(pw_diff_ppm)),
        'rawSecondsPerMonotonicSecond': float(raw_per_mono),
        'estimatedHzAgainstLocalRaw': float(rate / raw_per_mono),
        'driverXrunsDelta': int(clocks[-1]['driver_xrun_count']) - int(clocks[0]['driver_xrun_count']),
        'receiverXrunsDelta': int(clocks[-1]['receiver_xrun_count']) - int(clocks[0]['receiver_xrun_count']),
        'countersDelta': delta(linux_first, linux_last)},
    'relativePhysicalDriftPpm': None,
    'limitation': 'Different local monotonic references; no independent shared audio acquisition or calibrated common Link clock trace.'
}
if 'correctionPpm' in linux_first:
    corrections = [row['state']['subscribe']['correctionPpm'] for row in linux]
    summary['linux']['receiverCorrectionPpm'] = {
        'min': min(corrections), 'median': float(np.median(corrections)), 'max': max(corrections)}
else:
    summary['linux']['receiverCorrectionPpm'] = None
(root / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
print(json.dumps(summary, indent=2))

plt.rcParams.update({'font.size': 11, 'axes.spines.top': False, 'axes.spines.right': False})
orange, blue = '#b45309', '#0369a1'
fig, axes = plt.subplots(2, 1, figsize=(11, 8), layout='constrained')
fig.suptitle('Cadences observées : deux références monotones locales distinctes', fontsize=15)
wx = np.array([seconds(row['utc']) - start for row in win_mature])
axes[0].plot(wx, (win_rates / 48000 - 1) * 1e6, color=blue)
axes[0].set_title('Windows : AudioTimebase ASIO contre QPC (fenêtre glissante >=20 s)')
axes[0].set_ylabel('Écart à 48 kHz (ppm)')
rolling_x, rolling_rates = [], []
for boundary in range(30, 301, 10):
    mask = (x >= boundary - 30) & (x <= boundary)
    if mask.sum() < 1000:
        continue
    rolling_x.append(boundary)
    rolling_rates.append(np.polyfit(x[mask], y[mask], 1)[0])
axes[1].plot(rolling_x, (np.array(rolling_rates) / 48000 - 1) * 1e6, color=orange,
             label='Pente position/nsec sur 30 s')
axes[1].axhline(np.median(pw_diff_ppm), color='#6b7280', linestyle=':', label='rate_diff médian du driver')
axes[1].set_title('Linux : graphe ALSA/PipeWire contre CLOCK_MONOTONIC')
axes[1].set_ylabel('Écart à 48 kHz (ppm)')
axes[1].legend()
for ax in axes:
    ax.set_xlim(0, 300)
    ax.set_xlabel('Secondes depuis le départ de cette acquisition')
    ax.grid(alpha=0.2)
fig.supxlabel('Ces courbes ne mesurent pas la phase relative des deux cartes et ne doivent pas être soustraites directement.', fontsize=10)
fig.savefig(root / 'audio-clock-rates.png', dpi=160)
plt.close(fig)

if summary['linux']['receiverCorrectionPpm'] is not None:
    fig, ax = plt.subplots(figsize=(11, 4), layout='constrained')
    ax.plot([seconds(row['utc']) - start for row in windows],
            [row['status']['audio']['subscribe']['correctionPpm'] for row in windows],
            color=blue, label='Récepteur Windows')
    ax.plot([row['elapsedSeconds'] for row in linux], corrections,
            color=orange, marker='.', label='Linux 0.1.6 (instantanés de 10 s)')
    ax.set(title='Compensation de débit appliquée aux deux récepteurs',
           xlabel='Secondes depuis le départ', ylabel='Correction du rapport sortie/entrée (ppm)', xlim=(0, 300))
    ax.grid(alpha=0.2)
    ax.legend()
    fig.supxlabel('Action du régulateur dans la timeline Link ; estimation opérationnelle, pas mesure physique indépendante.', fontsize=10)
    fig.savefig(root / 'receiver-corrections.png', dpi=160)
    plt.close(fig)

fig, axes = plt.subplots(2, 1, figsize=(11, 8), layout='constrained', sharex=True)
title = (f'Clients c6e65cfc, marge de {offset} ms : cinq minutes'
         if 'sourceRevision' in meta else 'Après alignement NTP : augmentations pendant cinq minutes')
fig.suptitle(title, fontsize=15)
for ax, key, title in zip(axes, ('lateFrames', 'silencedFrames'), ('Trames écartées en retard', 'Remplissage par silence')):
    windows_values = [(row['status']['audio']['subscribe'][key] - win_first['subscribe'][key]) / 48 for row in windows]
    linux_values = [(row['state']['subscribe'][key] - linux_first[key]) / 48 for row in linux]
    ax.plot([seconds(row['utc']) - start for row in windows], windows_values, color=blue, label='Windows local')
    ax.plot([row['elapsedSeconds'] for row in linux], linux_values, color=orange, marker='.', label='Linux réseau')
    ax.set_title(title)
    ax.set_ylabel('Durée cumulée depuis le départ (ms)')
    ax.set_ylim(bottom=0)
    ax.grid(alpha=0.2)
    ax.legend(loc='upper left')
axes[-1].set_xlabel('Secondes depuis le départ de cette acquisition')
axes[-1].set_xlim(0, 300)
fig.supxlabel('Compteurs de démarrage soustraits. Retard et silence peuvent être liés au même incident ; ne pas les additionner.', fontsize=10)
fig.savefig(root / 'receiver-errors.png', dpi=160)
plt.close(fig)

if 'sourceRevision' in meta:
    if offset == 160:
        historical = json.loads((root.parent / 'same-revision' / 'summary.json').read_text())
        assert historical['offsetMs'] == 80
        labels = ('Marge 80 ms', 'Marge 160 ms')
        comparison_title = 'Récepteurs 0.1.6 : comparaison des marges de 80 et 160 ms'
        comparison_file = 'margin-comparison.png'
    else:
        assert offset == 80, 'Unexpected comparison margin'
        historical = json.loads((root.parent / 'after-ntp' / 'summary.json').read_text())
        labels = ('Linux 0.1.0 beta1', 'Linux 0.1.6')
        comparison_title = 'Ancien relais et 0.1.6 : deux campagnes successives de cinq minutes'
        comparison_file = 'version-comparison.png'
    fig, axes = plt.subplots(1, 2, figsize=(11, 5), layout='constrained')
    fig.suptitle(comparison_title, fontsize=15)
    for ax, key, title in zip(axes, ('lateFrames', 'silencedFrames'),
                              ('Trames écartées en retard', 'Remplissage par silence')):
        for offset, platform, label, color in ((-0.18, 'windows', 'Windows, contrôle simultané', blue),
                                               (0.18, 'linux', 'Linux', orange)):
            values = [run[platform]['countersDelta'][key] / 48 for run in (historical, summary)]
            bars = ax.bar(np.arange(2) + offset, values, width=0.36, label=label, color=color)
            ax.bar_label(bars, fmt='%.0f', padding=3)
        ax.set_xticks((0, 1), labels)
        ax.set_title(title)
        ax.set_ylabel('Durée cumulée sur la fenêtre (ms)')
        peak = max(run[platform]['countersDelta'][key] / 48
                   for run in (historical, summary) for platform in ('windows', 'linux'))
        ax.set_ylim(0, peak * 1.2 if peak else 1)
        ax.grid(axis='y', alpha=0.2)
        ax.legend(fontsize=9)
    fig.supxlabel('Campagnes successives, conditions non strictement identiques : pas de preuve causale à elles seules.', fontsize=10)
    fig.savefig(root / comparison_file, dpi=160)
    plt.close(fig)
