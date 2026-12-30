# Link et PWAR : mesures comparatives du 29 décembre 2026

**Les erreurs ont été reproduites, mais leur origine n'est pas isolée.** Une
marge Link de 160 ms améliore les deux paires observées ; elle ne garantit pas
l'absence de silence de remplissage. L'essai Ethernet à 160 ms en contient
120,65 ms cumulées. PWAR présente aussi des incidents : ces mesures ne permettent
pas d'attribuer le problème au seul protocole Link, au Wi-Fi ou au NTP.

## Résultats sur les fenêtres de compteurs de 300 secondes

Source commune : Fileplayer portable SCMixer, processus 11412 ; moteur Windows
9548 et client Link 6964, révision de test c6e65cf, 48 kHz, blocs SDK de 1024
trames. Canal Link `0x307d3024644a3470`, pair `0x4f4f697155352445`.
Le récepteur Link Linux existant reste le processus 1313534. Les essais suivants
n'utilisent pas les nouvelles PR du lecteur et de l'interface.

Les deltas soustraient la première valeur de chaque fenêtre. Les durées sont
calculées à 48 kHz. Le taux de silence est `silenced / (rendered + silenced)` ;
retards, rejets et silences sont des catégories distinctes, pas des pertes
additionnables. Le pourcentage ne décrit ni le nombre de coupures ni leur durée
maximale, et ne définit pas un seuil d'acceptabilité perceptive.

| Essai | Marge Link | Silence Link | Taux Link | Retard Link | Silence PWAR | Taux PWAR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Wi-Fi, 80 ms | 80 ms | 238,27 ms | 0,07943 % | 250,19 ms | 106,67 ms | 0,03556 % |
| Wi-Fi, 160 ms | 160 ms | 0 ms | 0 % | 0 ms | 0 ms | 0 % |
| Ethernet, 80 ms | 80 ms | 379,90 ms | 0,12664 % | 370,04 ms | 544,00 ms | 0,18134 % |
| Ethernet, 160 ms | 160 ms | 120,65 ms | 0,04021 % | 108,54 ms | 317,33 ms | 0,10577 % |

![Silence cumulé et fraction des trames de sortie.](comparative-silence.png)

**Les 80/160 ms désignent le décalage de présentation Link.** La limite d'âge
de la file d'émission PWAR Windows reste à 160 ms dans les quatre essais : ce
n'est pas un décalage de présentation équivalent. Les réceptions Linux sont
simultanées dans chaque fenêtre, mais les quatre fenêtres se succèdent. Le
médium et la marge ne sont donc pas les seules conditions temporelles possibles.
Les lectures de compteurs sont espacées de dix secondes ; les rapports PWAR
Linux proviennent du journal à une seconde.

| Essai | Rejets Link | Séquences manquantes Link | Rejets RX PWAR (trames) | Échecs d'envoi PWAR Windows | Trames abandonnées TX PWAR |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wi-Fi, 80 ms | 0 | 0 | 1024 | 0 | 0 |
| Wi-Fi, 160 ms | 0 | 0 | 0 | 0 | 0 |
| Ethernet, 80 ms | 1 | 5 | 12416 | 24 | 3072 |
| Ethernet, 160 ms | 4 | 7 | 5120 | 16 | 2048 |

Aucun paquet PWAR invalide n'est compté dans ces fenêtres. Le code d'erreur
d'envoi Windows observé est WSAEINVAL (10022). Sa seule présence comme dernière
erreur ne prouve pas un nouvel échec ; le tableau utilise les deltas du compteur.
La direction retour PWAR Windows n'est pas utilisée : ses silences sont exclus.
Les incidents du début de fenêtre Ethernet sont conservés, sans les effacer
comme un démarrage présumé.

## Évolution dans le temps

![Wi-Fi à 80 ms, compteurs des deux réceptions Linux.](pwar-comparison/80ms/receiver-comparison.png)

![Wi-Fi à 160 ms, compteurs des deux réceptions Linux.](pwar-comparison/160ms/receiver-comparison.png)

![Ethernet à 80 ms, compteurs des deux réceptions Linux.](pwar-comparison/ethernet/80ms/receiver-comparison.png)

![Ethernet à 160 ms, compteurs des deux réceptions Linux.](pwar-comparison/ethernet/160ms/receiver-comparison.png)

## Comparaison des métadonnées des sondes SDK

Les sondes ouvrent deux abonnements supplémentaires ; elles ne sont pas les
callbacks exacts du récepteur physique. Une séquence commune n'a aucun écart de
métadonnées entre Windows et Linux dans les sept captures. Cela ne démontre ni
l'exactitude du PCM ni l'absence de pertes sur un autre abonnement.

| Capture | PCM couvert par les séquences communes | Comparaison de cinq minutes qualifiée |
| --- | ---: | --- |
| Première capture, sans signal | 294,978 s | Non |
| Fileplayer actif, sans manipulation | 294,997 s | Non |
| Manipulation/clipping signalé par l'utilisateur | 299,754 s | Oui |
| Wi-Fi, 80 ms | 299,734 s | Oui |
| Wi-Fi, 160 ms | 295,402 s | Non |
| Ethernet, 80 ms | 299,786 s | Oui |
| Ethernet, 160 ms | 295,503 s | Non |

La qualification exige une fenêtre individuelle supérieure à 298 secondes
pour chaque sonde **et** plus de 298 secondes de PCM en commun. Une trace de
300 secondes de chaque côté n'est pas suffisante si elles sont décalées.
Cette limite de comparaison des sondes n'annule pas les fenêtres de compteurs
Linux de 300 secondes, présentées séparément.

La capture avec manipulation/clipping conserve 14 129 152 trames appartenant
à des blocs avec signal et zéro augmentation des compteurs d'incident Link.
La distorsion acoustique a été signalée par l'utilisateur, pas mesurée dans les
sondes : aucun niveau, clipping PCM ou instant exact de fin de manipulation
n'est déduit de ces métadonnées.

En Ethernet à 80 ms, les intervalles maximaux entre callbacks des sondes
atteignent environ 96,34 ms sous Windows et 269,30 ms sous Linux ; l'âge maximal
selon le mapping Link local atteint respectivement 99,35 et 245,48 ms. Ces
observations indiquent des livraisons tardives au callback. Sans capture réseau
ni observation de l'émission correspondante, elles ne localisent pas le retard
entre l'ordonnanceur, l'interface réseau, le SDK et le récepteur.

## Horloges, réseau et limites

Lors de la fenêtre Wi-Fi à 80 ms avec erreurs, les deux systèmes utilisent le
même serveur NTP, 82.66.203.162. La disparition des erreurs sur une autre fenêtre
ne démontre donc pas une correction par NTP. L'heure civile et les timestamps
audio ne sont pas interchangeables : le SDK épinglé utilise QPC sous Windows
et CLOCK_MONOTONIC_RAW sous Linux. PipeWire expose aussi ses temps de cycle ;
le relais les convertit vers le domaine Link par un delta du même cycle.

Références : Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f`,
`include/ableton/platforms/windows/Clock.hpp::micros` et
`include/ableton/platforms/linux/Clock.hpp::micros` ; TimoxVasio `c6e65cf`,
`link-audio/pipewire_time.h` et `relay.cpp::Endpoint::process`.
Les contrats et la régression existante de `AudioTimebase` sont documentés dans
[`REFERENCES.md`](../../REFERENCES.md). La phase acoustique de deux cartes et
leur dérive physique n'ont pas été mesurées par un enregistrement commun.

Les statistiques WLAN relevées après les fenêtres contrôlées couvrent environ
127 secondes et l'ensemble de l'adaptateur : 102562 transmissions réussies,
84 avec nouvelle tentative, 182 échecs d'acquittement, zéro échec de transmission
et zéro erreur FCS. Elles ne sont ni propres à l'audio ni alignées sur les
fenêtres ci-dessus. Les lignes PHY identiques ne sont pas additionnées.
La lecture Linux faite après les captures montre zéro erreur UDP globale et
zéro drop dans les sockets listées ; elle ne prouve pas l'absence de perte sur
le réseau et ne dispose pas ici d'une attribution de socket par PID.

Les deux routes Fileplayer vers Link ont été ajoutées à 19:13:29 UTC pour
alimenter le test silencieux. Il ne faut pas en déduire que les essais plus
anciens avaient un routage différent : les deux états comparables manquent.
L'écoute jugée stable reste une observation utile ; elle ne remplace pas les
compteurs et ne fixe pas à elle seule un taux d'erreur acceptable.

## Reproduction et provenance

Chaque dossier contient les CSV de métadonnées compressés, les instantanés
de compteurs, le résumé JSON, les journaux et les bornes UTC dans `metadata.json`.
Ils ne contiennent pas le PCM utilisateur. Les captures n'ont pas été rejouées
automatiquement pour obtenir un résultat favorable.

```sh
make -C link-audio LINK=/chemin/vers/link metadata-probe
python link-audio/evidence/2026-12-29-metadata/analyze.py --self-test
python link-audio/evidence/2026-12-29-metadata/analyze.py chemin/vers/capture
python link-audio/evidence/2026-12-29-metadata/analyze.py --overview
```

La commande Make vérifie le commit SDK épinglé et son sous-module, puis compile
explicitement `metadata_probe.cpp`. La CI Linux compile désormais cette cible.
L'analyse utilise Python et Matplotlib ; les graphiques consomment les deltas
mesurés, sans lisser ni supprimer les incidents. Les sources et références
détaillées de la sonde restent dans [le rapport initial](README.md).
