"""Regenerate the measured figures with Python and Matplotlib."""
import csv
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

root = Path(__file__).resolve().parent
rows = [json.loads(line) for line in (root / "linux-five-minutes.jsonl").read_text().splitlines()]
assert len(rows) == 31 and abs(rows[-1]["elapsedSeconds"] - 300) < 0.1
time = [row["elapsedSeconds"] for row in rows]
states = [row["state"]["subscribe"] for row in rows]
keys = ("lateFrames", "silencedFrames")
for key in keys:
    assert all(b[key] >= a[key] for a, b in zip(states, states[1:]))
late, silence = [[(state[key] - states[0][key]) / 48 for state in states] for key in keys]
assert states[-1]["lateFrames"] - states[0]["lateFrames"] == 27825
assert states[-1]["silencedFrames"] - states[0]["silencedFrames"] == 31450

plt.rcParams.update({"font.size": 11, "axes.spines.top": False, "axes.spines.right": False})
orange, blue = "#b45309", "#0369a1"
fig, axes = plt.subplots(2, 1, figsize=(11, 8), sharex=True, layout="constrained")
fig.suptitle("Réception Linux : cinq minutes, un relevé toutes les 10 secondes", fontsize=15)
axes[0].plot(time, late, color=orange, label="Trames écartées en retard", marker=".")
axes[0].plot(time, silence, color=blue, label="Remplissage par silence", marker=".")
axes[0].set_ylabel("Durée cumulée depuis le départ (ms)")
axes[0].legend(loc="upper left")
axes[1].bar(time[1:], [b - a for a, b in zip(silence, silence[1:])], width=7,
            color=blue, alpha=0.65, label="Silence ajouté par intervalle")
axes[1].plot(time[1:], [b - a for a, b in zip(late, late[1:])], color=orange,
             marker=".", label="Retard par intervalle")
axes[1].set_ylabel("Augmentation par intervalle de 10 s (ms)")
axes[1].set_xlabel("Secondes depuis le 29 décembre 2026 à 16:22:37 UTC")
axes[1].legend(loc="upper right")
for ax in axes:
    ax.axvspan(53.77, 67.62, color="#9ca3af", alpha=0.2)
    ax.grid(axis="y", alpha=0.2)
    ax.set_xlim(0, 300)
    ax.set_ylim(bottom=0)
fig.supxlabel("Bande grise : signalements d'écrêtage consignés ; aucune causalité démontrée.", fontsize=10)
fig.savefig(root / "linux-timeline.png", dpi=160)
plt.close(fig)

with (root / "comparison.csv").open(newline="") as source:
    comparison = list(csv.DictReader(source))
assert len(comparison) == 4
fig, axes = plt.subplots(1, 2, figsize=(11, 5), layout="constrained")
fig.suptitle("Même émission, deux récepteurs : points comparatifs conservés", fontsize=15)
for ax, key, title in zip(axes, keys, ("Trames écartées en retard", "Remplissage par silence")):
    for platform, label, color, marker in (("linux", "Linux réseau", orange, "o"),
                                           ("windows", "Windows local", blue, "s")):
        column = platform + "_" + key
        values = [(int(row[column]) - int(comparison[0][column])) / 48 for row in comparison]
        assert all(b >= a for a, b in zip(values, values[1:]))
        ax.scatter(range(4), values, color=color, marker=marker, s=55, label=label)
        ax.annotate(f"{values[-1]:.1f} ms", (3, values[-1]), xytext=(-8, 8),
                    textcoords="offset points", ha="right", color=color)
    ax.set_title(title)
    ax.set_xticks(range(4), ("Départ", "+60 s", "+120 s", "Arrêt\n(~3 min)"))
    ax.set_ylabel("Augmentation depuis le départ (ms)")
    ax.set_ylim(-15, 290)
    ax.grid(axis="y", alpha=0.2)
    ax.legend(loc="upper left")
fig.supxlabel("Positions catégorielles, sans interpolation. Versions et trajets différents ; écoute Windows non vérifiée.",
              fontsize=10)
fig.savefig(root / "receiver-comparison.png", dpi=160)
plt.close(fig)
