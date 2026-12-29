# Vérification logicielle des cadences après alignement NTP

La campagne du 29 décembre 2026 couvre 16:49:22.854–16:54:23.208 UTC, soit 300,354 secondes d'acquisition côté Windows. Elle conserve 600 observations Windows, 31 instantanés Linux espacés de 10 secondes et 14 062 cycles du driver PipeWire. Le canal, la fréquence et le quantum sont restés ceux attendus : `winlink`, 48 kHz, 1 024 trames, marge de réception de 80 ms. Aucun niveau ni routage de l'émetteur n'a été changé pour ce relevé.

**Conclusion : l'alignement NTP n'a pas supprimé les défauts de rendu.** Les mesures permettent de caractériser les cadences contre leurs références monotones locales et les incidents du trajet. Elles ne prouvent pas la dérive physique relative des deux cartes : il manque une acquisition audio commune ou une trace commune Link calibrée reliant leurs positions audio. `relativePhysicalDriftPpm` reste donc explicitement `null` dans les résultats.

## Fréquences observées

| Observation | Valeur | Référence |
| --- | ---: | --- |
| Windows, médiane de l'AudioTimebase | 47 998,57 Hz, soit -29,86 ppm | QPC local ; ajustements existants avec fenêtre d'au moins 20 s |
| Windows, plage des estimations | 47 995,54–47 998,65 Hz | Même estimateur, avec une excursion transitoire |
| Linux, pente position/temps sur la campagne | 47 999,35 Hz, soit -13,53 ppm | `CLOCK_MONOTONIC` du graphe PipeWire |
| Linux, rapport `rate_diff` médian du driver | -14 ppm | Estimation du driver, arrondie par la sortie du profiler |
| Linux, cadence rapportée au raw local | environ 48 000,21 Hz | Conversion par la régression des couples monotone/raw collectés toutes les 10 s |

![Cadences Windows et Linux contre leurs références monotones locales distinctes. Les axes et les références sont indiqués séparément.](audio-clock-rates.png)

Les deux panneaux ont des échelles verticales différentes, adaptées à chaque observation. Les valeurs en ppm ne doivent pas être soustraites directement pour annoncer la dérive entre cartes. En particulier, le rapport mesuré `Δraw / Δmonotone` sur Linux vaut environ 0,999982142 : changer de domaine local change ici la valeur apparente de la cadence d'environ 18 ppm.

La régression Linux a un résidu RMS de 0,238 trame contre le temps de graphe observé. Ce résidu décrit la cohérence interne de la série `position/nsec`, pas l'incertitude d'une mesure physique des convertisseurs. Le temps de cycle PipeWire est une observation logique du driver, et l'estimateur Windows repose sur des ancres logicielles de callback. Une excursion de l'estimation Windows ne prouve donc pas, seule, un changement de fréquence de son quartz.

## Incidents pendant la fenêtre

Tous les chiffres suivants sont des **augmentations depuis le premier relevé de cette campagne**, avec soustraction des compteurs antérieurs.

| Compteur | Windows local | Linux réseau |
| --- | ---: | ---: |
| Trames reçues | 14 401 536 | 14 393 329 |
| Trames rendues | 14 381 818 | 14 334 963 |
| Trames en retard | 21 600 (450,0 ms) | 54 118 (1 127,5 ms) |
| Remplissage par silence | 18 694 (389,5 ms) | 64 525 (1 344,3 ms) |
| Rejets de bloc | 0 | 0 |
| Lacunes de séquence observées | 0 | 0 |
| Blocs hors session supplémentaires | 0 | 0 |
| Trames d'entrée SDK périmées écartées par le worker Windows | 8 192 (8 blocs) | Non exposé par le relais |
| Xruns du driver et du récepteur PipeWire | Sans objet | 0 supplémentaires |

![Comparaison des augmentations de retard et de remplissage par silence, pendant les mêmes cinq minutes après NTP.](receiver-errors.png)

Le compteur Windows `missedFrames` est incrémenté dans `LinkPorts::run` lorsqu'il écarte des blocs d'entrée SDK trop anciens avant de traiter le plus récent ; il ne signifie pas que huit callbacks matériels ASIO ont nécessairement disparu. Sa présence montre que le client n'a pas traité tous ses blocs d'entrée au rythme attendu.

La correction de consommation du récepteur Windows est restée dans la plage observée -8,16 à +7,56 ppm. Cette correction est une action de régulation, pas une mesure indépendante de dérive relative entre les machines. Le relais Linux installé n'expose pas ce champ. Les erreurs des deux trajets apparaissent en sauts ; les compteurs ne permettent pas de les expliquer tous par une pente de dérive constante.

Les silences représentent environ 0,130 % de la fenêtre Windows et 0,448 % de la fenêtre Linux. Retard et silence peuvent être les conséquences d'un même incident : leurs durées ne s'additionnent pas comme des coupures distinctes. L'absence de lacune de séquence ne prouve pas que le producteur a fourni tous les échantillons attendus ; elle concerne les séquences que ces récepteurs observent.

La phase d'amorçage n'est pas masquée dans les données : le premier relevé Windows contenait déjà 243 369 trames de silence et le premier Linux 12 599. Linux avait aussi déjà compté un bloc hors session. Ces valeurs n'augmentent pas les deltas du tableau. Les événements Windows antérieurs au départ restent présents dans le fichier brut compressé.

## Référence UTC et limites de la comparaison

Les deux postes utilisaient le serveur NTP `82.66.203.162` lors des vérifications. Le relevé proche du début, effectué à 17:50:18–17:50:22 CET, donnait Linux moins Windows entre -5,83 et -2,26 ms. Celui effectué après la fin, à 17:54:37–17:54:41 CET, donnait entre -8,14 et -2,07 ms. Le premier relevé est postérieur au départ de la campagne ; ce n'est pas une borne mesurée exactement au temps zéro. Ces mesures confirment une référence UTC rapprochée, pas une précision à l'échantillon près ni une incertitude garantie de dérive.

Les chemins restent différents : réception locale Windows et réception réseau Linux ; les versions des récepteurs diffèrent aussi. Aucun facteur unique n'est isolé. Le Linux mesuré conserve le paquet ancien dont le hash est vérifié dans `linux-provenance-after.txt`. Aucune mise à jour ni correction Linux n'a été appliquée pour cette campagne. Le source actuel possède déjà des évolutions de datation et d'adaptation absentes des observations de ce paquet : voir [l'analyse des horodatages](../CLOCKS.md).

L'écoute Linux a été confirmée par l'utilisateur au début du test. La réception Windows n'a pas été reliée à une sortie physique ; la comparaison Windows porte sur son traitement des blocs. Aucun calage analogique, écrêtage, latence réelle ni attribution causale n'est mesuré ici. L'utilisateur ne dispose pas du raccordement permettant une acquisition physique commune.

## Données, reproduction et état final

- `metadata.json` : fenêtre, format, identité de source, hash et timestamp du binaire Windows installé, état initial du moteur, baselines et derniers états.
- `windows.jsonl.gz` : événements JSON Windows horodatés à leur lecture, y compris les observations de démarrage. `hostMonotonicNs` est l'instant de lecture par le collecteur, pas l'instant de capture de chaque échantillon.
- `linux.jsonl` : 31 instantanés avec dates et couples monotone/raw du collecteur.
- `pipewire-clocks.csv.gz` : tous les cycles sélectionnés, avec les champs d'horloge, observations d'ordonnancement du driver/récepteur et compteurs de xruns, extraits du JSON `pw-profiler`. Les autres nœuds du graphe ne sont pas publiés. Le JSON profiler intégral est conservé dans les artefacts locaux de la session.
- `summary.json` : calculs reproductibles. `analyze.py`, NumPy et Matplotlib régénèrent le résumé et les graphiques depuis les données conservées. Exécution vérifiée avec Python 3.12, NumPy 2.6.0 et Matplotlib 3.11.2. Les assertions vérifient la fenêtre, les comptes de relevés, la progression des compteurs et les positions de cycles consécutives.
- `ntp-near-start.txt`, `ntp-after.txt`, `windows-time-after.txt` : relevés de synchronisation.

La collecte et le client Windows de mesure sont terminés. La réception Linux reste en lecture ; l'émetteur de l'interface reste actif. La synchronisation Windows W32Time demeure activée sur le serveur demandé.

L'étape permettant une estimation logicielle relative plus directe serait de conserver les positions audio des deux postes dans la même timeline Link, avec la qualité et l'incertitude de la transformation de temps. La présente campagne n'a pas exporté cette trace commune : elle ne remplace pas cette donnée manquante par la simple différence de deux nombres en ppm.
