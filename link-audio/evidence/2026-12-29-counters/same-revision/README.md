# Récepteurs Windows et Linux à la même révision

La campagne du 29 décembre 2026 couvre **17:11:15.600–17:16:15.899 UTC**, soit 300,299 secondes d'acquisition côté Windows. Le client Windows installé et le relais Linux testé sont tous deux **Link 0.1.6, révision `c6e65cfc57238eddda2a010546ffce1f9ed16d85`**. La fenêtre conserve 600 événements Windows, 31 instantanés Linux et 14 062 cycles PipeWire.

**Résultat : le relais actuel fonctionne avec les corrections d'horodatage et de débit, mais la continuité sans coupures n'est pas qualifiée.** Des retards et silences persistent sur les deux récepteurs. La différence de version de l'ancien relais ne suffit donc pas à expliquer tous les incidents.

## Binaire réellement utilisé

Les en-têtes de développement PipeWire n'étaient pas installés sur Linux. Aucune nouvelle implémentation ou dépendance de développement n'a été ajoutée : le livrable du [brouillon de release v1.18.14](https://github.com/timox/TimoxVasio/releases/tag/untagged-ebd5d1b1169a3c74d1e7), déjà construit à la bonne révision, a été réutilisé après contrôle des sommes et du reçu `SOURCE.txt`. Le statut `isDraft: true` est conservé dans `release.json` ; cet essai ne constitue pas une publication de release stable.

| Élément | Provenance |
| --- | --- |
| Révision TimoxVasio | `c6e65cfc57238eddda2a010546ffce1f9ed16d85` |
| SDK Ableton Link | `fd3cc12552995f16dd91109b4122fd02d8594f9f` |
| Paquet | `timox-link_0.1.6_amd64.deb` |
| SHA-256 du paquet | `e7d0e6e5549426bb8dc607a80448b2657d9870f56ebff7696cd3e8800096b9ac` |
| SHA-256 du relais extrait | `e4e125743c9fde296a934474356097d94b89c16cda66d8e4b474f358a821e3ef` |
| Timestamp du relais | 2026-12-29 16:42:14 +01:00 |
| SHA-256 du client Windows | `af1981718eb726d895ce21ba0af148d9343277ec2c1019bb6ed88d64de14aac9` |

Le relais est exécuté depuis `/home/timo/qualification/link-current-c6e65cf/extracted/usr/bin/timox-link`, dans l'unité utilisateur transitoire `timox-link-current-c6e65cf.service`, instance `current`, sans redémarrage automatique. Le paquet système 0.1.0~beta1 n'a pas été remplacé. L'ancien service a été arrêté explicitement avant le branchement du nouveau.

Un premier lancement a échoué avant l'acquisition parce que les arguments `start` et le nom avaient été inversés. Le journal a confirmé l'échec, la commande a été corrigée et la découverte du canal a été vérifiée avant abonnement. Cet incident de lancement et la phase d'amorçage ne sont pas inclus dans les cinq minutes présentées.

Le format est resté **48 kHz, stéréo, 1 024 trames, marge de 80 ms**. Les sorties de `timox-current-receive` ont été raccordées à la même sortie ALSA que précédemment. Aucun câble d'émission Windows, niveau ou tempo n'a été changé pour cet essai. La réception Windows de contrôle traite ses blocs sans sortie physique raccordée.

## Résultats sur cinq minutes

Les valeurs sont les augmentations depuis le premier relevé de chaque récepteur ; les compteurs d'amorçage ont été conservés dans les données puis soustraits.

| Compteur | Windows 0.1.6 local | Linux 0.1.6 réseau |
| --- | ---: | ---: |
| Trames reçues | 14 375 946 | 14 375 951 |
| Trames rendues | 14 369 606 | 14 349 319 |
| Trames en retard | 8 634 (179,9 ms) | 28 857 (601,2 ms) |
| Remplissage par silence | 30 906 (643,9 ms) | 50 169 (1 045,2 ms) |
| Rejets supplémentaires | 0 | 0 |
| Lacunes de séquence supplémentaires | 0 | 0 |
| Blocs hors session supplémentaires | 0 | 0 |
| Trames d'entrée SDK périmées écartées par le worker Windows | 0 | Non exposé |
| Xruns PipeWire driver/récepteur supplémentaires | Sans objet | 0 / 0 |

![Évolution des retards et du remplissage par silence avec les deux récepteurs à la même révision.](receiver-errors.png)

Les deux récepteurs ont reçu presque le même nombre de trames : l'écart de cinq trames est inférieur à l'incertitude d'alignement des instantanés. Il ne prouve ni perte ni duplication. Les silences ajoutés représentent environ 0,215 % de la fenêtre Windows et 0,348 % de la fenêtre Linux. Retard et silence ne doivent pas être additionnés comme des coupures distinctes.

Les premiers compteurs contenaient déjà 243 385 trames de silence Windows et 3 529 Linux. Ils ne sont pas inclus dans les deltas du tableau. Les périodes de signal source nul ne sont pas assimilées à du silence de remplissage : `signalBlockFrames` est conservé séparément.

## Compensation et observations d'horloge

Le nouveau relais expose bien `timestamp: pw_time.presentation`, `filterDelayUs: 1000` et `correctionPpm`. La correction Linux observée sur les 31 instantanés va de **-120,24 à +100,75 ppm**, avec une médiane de **+37,81 ppm**. La plage observée Windows est de -13,62 à +13,99 ppm. Ces valeurs sont des actions de régulation dans le trajet reçu, pas une mesure physique indépendante de la différence entre les cartes. L'échantillonnage Linux de dix secondes ne prouve pas l'absence de pics entre les relevés.

![Corrections de consommation appliquées aux récepteurs Windows et Linux.](receiver-corrections.png)

La médiane Windows est de **47 998,58 Hz contre QPC**, soit -29,67 ppm par rapport au nominal, avec une excursion transitoire dans l'estimateur. La pente Linux vaut **47 999,37 Hz contre CLOCK_MONOTONIC**, soit -13,16 ppm. Rapportée au raw Linux local via les couples observés, elle vaut environ 48 000,23 Hz. Les positions des 14 062 cycles sont consécutives par pas de 1 024 trames ; le résidu RMS de leur ajustement contre le temps du graphe est de 0,913 trame.

![Cadences des deux graphes contre leurs références monotones locales distinctes.](audio-clock-rates.png)

Ces valeurs n'établissent pas une phase ni une dérive physique relative entre les postes. La campagne utilise les observations et la régulation existantes ; elle n'a pas ajouté la trace calibrée commune des positions audio dans la timeline Link. `relativePhysicalDriftPpm` reste `null`. L'émetteur reste la référence audio du flux ; aucune horloge de l'émetteur n'a été commandée par le récepteur.

## Comparaison avec le paquet Linux ancien

| Campagne successive | Retard Windows | Retard Linux | Silence Windows | Silence Linux |
| --- | ---: | ---: | ---: | ---: |
| Linux 0.1.0~beta1, après NTP | 450,0 ms | 1 127,5 ms | 389,5 ms | 1 344,3 ms |
| Linux 0.1.6, même révision que Windows | 179,9 ms | 601,2 ms | 643,9 ms | 1 045,2 ms |

![Comparaison des deux campagnes successives de cinq minutes, avec le contrôle Windows simultané.](version-comparison.png)

Les compteurs Linux sont plus faibles dans la seconde campagne, mais le contrôle Windows évolue lui aussi. Ce ne sont pas deux exécutions aux conditions strictement identiques : aucune attribution causale exclusive au changement de version n'est revendiquée. Le constat robuste est que **la mise à niveau ne supprime pas les défauts**, même avec les mêmes sources et le rééchantillonneur actuel.

Dans la campagne précédente, le worker Windows avait écarté huit blocs SDK périmés. Il n'en écarte aucun cette fois, malgré des silences : cette cause n'explique donc pas tous les incidents Windows. Les deux récepteurs voient pratiquement le même volume entrant sans lacune de séquence ; les discontinuités de production et l'interprétation de la datation commune doivent être examinées. Ces relevés ne localisent pas encore la cause entre production, transport SDK et rendu.

## Contexte NTP et limites

Avant la campagne, Linux moins Windows variait de -20,30 à -3,44 ms dans les cinq sondes NTP. Après, l'écart variait de -13,81 à -12,63 ms. Windows utilise toujours le serveur demandé `82.66.203.162`. Le relevé Linux après la campagne indique désormais `82.66.2.248` comme source sélectionnée dans son pool ; l'instant de cette sélection n'a pas été enregistré. La référence NTP amont commune des campagnes précédentes ne peut donc pas être supposée conservée pour cet essai. Aucun nouveau choix de serveur ou resynchronisation n'a été lancé automatiquement pendant la mesure.

La timeline Link utilise des temps monotones et ne requiert pas cette référence UTC commune. Le contexte NTP reste toutefois une limite à toute comparaison de temps civil entre postes. Aucune conclusion de phase analogique ou de précision à l'échantillon près n'en est tirée.

Le test qualifie le lancement, la découverte, le passage de signal et l'exposition des observations du relais 0.1.6 dans cet environnement. **Il ne qualifie pas une continuité audio sans coupure.** Aucune installation système, nouvelle correction DSP ou modification du protocole n'a été effectuée. Le client Windows de mesure est terminé ; le nouveau récepteur Linux reste en lecture depuis le paquet extrait. Son unité est transitoire et ne constitue pas un démarrage automatique permanent.

## Données et reproduction

`metadata.json` contient les versions, chemins, hashes et états initial/final. `linux.jsonl`, `windows.jsonl.gz` et `pipewire-clocks.csv.gz` conservent les observations utilisées. `SOURCE.txt` est le reçu de livraison du relais ; `linux-provenance-after.txt` confirme le binaire exécuté et distingue ce binaire du paquet encore installé. Les sondes NTP sont conservées dans `ntp-before.txt` et `ntp-after.txt`.

Depuis ce dossier, `python ../after-ntp/analyze.py .` recalcule `summary.json` et les quatre graphiques avec le même script que pour la campagne précédente. Exécution vérifiée avec Python 3.12, NumPy 2.6.0 et Matplotlib 3.11.2. Les données de la campagne précédente restent nécessaires au graphique de comparaison de versions.

Les contrats étudiés et versions de référence restent ceux de [l'analyse des horodatages](../CLOCKS.md) : TimoxVasio `c6e65cfc`, `Endpoint::process`, `firstSampleNs`, `Receive::process/status`, `LinkPorts::Render/status`, SDK Link `fd3cc125` et observations `spa_io_clock` de PipeWire. Le traitement existant a été exécuté, pas réimplémenté.
