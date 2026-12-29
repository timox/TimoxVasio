# Essai de marge : 160 ms contre 80 ms

**L'augmentation de marge ne supprime pas les défauts dans cet essai.** Les cinq minutes du 29 décembre 2026, de 17:36:22.839 à 17:41:23.070 UTC, conservent 600 observations Windows, 31 instantanés Linux et 14 062 cycles PipeWire. Les mêmes binaires Link 0.1.6 à `c6e65cfc` sont utilisés ; leur provenance et leurs contrats sont détaillés dans [la campagne précédente](../same-revision/README.md) et [CLOCKS.md](../CLOCKS.md). Leurs SHA-256 sont conservés dans `metadata.json` et le relevé Linux après essai.

Le changement demandé est l'abonnement avec `offsetMs: 160` sur les deux récepteurs, au même canal et au même pair, avec 48 kHz, stéréo et blocs de 1 024 trames. La sortie Linux reste raccordée à la même sortie ALSA. Le contrôle Windows rend ses blocs sans sortie physique. Aucun défaut de format ou changement d'identité n'a été observé. Aucune modification du code audio, du défaut produit ou installation système n'a été réalisée.

## Comparaison des fenêtres de cinq minutes

Les valeurs sont les augmentations depuis les baselines, converties par `trames / 48`. Retards et silences ne doivent pas être additionnés comme des coupures distinctes ; les cumuls ne donnent pas la durée d'une coupure unique.

| Compteur | Windows 80 ms | Windows 160 ms | Linux 80 ms | Linux 160 ms |
| --- | ---: | ---: | ---: | ---: |
| Trames en retard | 8 634 (179,9 ms) | 30 374 (632,8 ms) | 28 857 (601,2 ms) | 89 322 (1 860,9 ms) |
| Remplissage par silence | 30 906 (643,9 ms) | 43 551 (907,3 ms) | 50 169 (1 045,2 ms) | 101 074 (2 105,7 ms) |
| Rejets supplémentaires | 0 | 131 | 0 | 83 |
| Lacunes de séquence supplémentaires | 0 | 0 | 0 | 0 |
| Blocs hors session supplémentaires | 0 | 0 | 0 | 0 |
| Trames SDK périmées écartées par le worker Windows | 0 | 3 072 | Non exposé | Non exposé |
| Xruns PipeWire driver/récepteur supplémentaires | Sans objet | Sans objet | 0 / 0 | 0 / 0 |

![Comparaison des marges sur deux campagnes successives.](margin-comparison.png)

La première minute n'ajoute aucun silence sur les deux récepteurs. Un incident d'environ 40 ms apparaît ensuite dans le même intervalle de relevé Linux ; d'autres incidents surviennent plus tard. Le bilan complet invalide donc l'impression favorable de la première minute.

![Évolution du retard et du remplissage par silence à 160 ms.](receiver-errors.png)

Le compteur `rejectedBlocks` de `Receive::ingest` regroupe les séquences non croissantes et les échecs de réservation dans la file existante. Il ne distingue pas ces deux motifs : ces relevés ne permettent pas d'attribuer les rejets à une saturation particulière. L'absence de lacune de séquence ne prouve pas l'absence de rejet local. Aucun xrun PipeWire n'est observé malgré les silences.

Ces campagnes sont successives, avec une charge et un historique non strictement identiques. Elles ne prouvent pas que doubler la marge provoque l'aggravation ; elles montrent que **160 ms ne constitue pas une correction qualifiée**. La marge ajoute nominalement 80 ms au délai demandé sans reconstituer les données indisponibles. La latence acoustique réelle n'a pas été mesurée.

## Baselines, horloges et limites

Les baselines soustraites contiennent 5 485 trames de silence Windows et, sur Linux, 6 447 trames de silence, 14 296 trames en retard et 3 454 rejets. Les rejets Linux étaient déjà présents après la reconfiguration et avant le départ chronométré ; ils ne sont pas inclus dans les 83 rejets supplémentaires. L'amorçage n'est donc pas qualifié sans défaut. Tous ces compteurs sont conservés, sans remise à zéro artificielle.

La cadence Windows médiane est 47 998,55 Hz contre QPC. La pente Linux vaut 47 999,36 Hz contre CLOCK_MONOTONIC. Les corrections observées vont de -162,73 à +423,02 ppm sous Windows et de -245,21 à +272,14 ppm sur les instantanés Linux. La régulation reste active ; ces valeurs ne mesurent pas indépendamment la dérive physique entre les cartes.

![Cadences contre les références monotones locales distinctes.](audio-clock-rates.png)

![Corrections de consommation observées.](receiver-corrections.png)

Les sondes UTC Linux moins Windows vont de -31,75 à -16,52 ms avant et de -14,78 à -10,45 ms après. Windows garde le serveur NTP configuré `82.66.203.162` ; Linux sélectionne `82.66.2.248` dans son pool au relevé final. Aucune resynchronisation n'a été lancée pendant l'acquisition. La timeline Link reste indépendante de cette comparaison UTC.

L'observation simultanée peut elle-même contribuer à la charge. Aucune acquisition audio commune ni trace calibrée des positions dans la timeline Link n'a été ajoutée ; `relativePhysicalDriftPpm` reste `null`. L'origine des trous entre production, transport SDK et rendu n'est pas isolée. Les métadonnées des blocs avant notre rendu restent la prochaine observation utile.

Le client Windows de mesure est terminé. Le relais Linux reste actif à **160 ms**, depuis le paquet extrait dans son unité utilisateur transitoire, sans remplacement du paquet système ni changement permanent du démarrage.

## Reproduction

`metadata.json`, `linux.jsonl`, `windows.jsonl.gz` et `pipewire-clocks.csv.gz` conservent les observations ; les fichiers NTP et de provenance conservent les relevés complémentaires. Depuis ce dossier, `python ../after-ntp/analyze.py .` recalcule le résumé et les quatre graphiques, avec NumPy et Matplotlib. Le résumé de `../same-revision/` est nécessaire à la comparaison. Le script partagé vérifie les comptes, durées, compteurs monotones et cycles consécutifs de 1 024 trames. Les binaires et traitements étudiés sont ceux déjà référencés, sans réimplémentation.
