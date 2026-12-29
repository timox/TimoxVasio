# Mesures Link Audio du 29 décembre 2026

Le flux `winlink` a été reçu sur Linux puis simultanément par un second client Windows. La réception Windows locale ne présente pas les retards et silences ajoutés observés sur Linux pendant la première fenêtre comparative, avant alignement NTP. Cela ne permet pas de désigner une cause : chemins réseau et versions des récepteurs diffèrent.

La note [Horloges, horodatage et protocole de mesure](CLOCKS.md) détaille les domaines d'horloge, les champs transmis dans les paquets, l'alignement NTP réalisé après cette première campagne et la méthode de vérification logicielle des cadences.

La [nouvelle campagne de cinq minutes après alignement NTP](after-ntp/README.md) ajoute les courbes de cadence, 14 062 cycles PipeWire et une comparaison simultanée complète. Elle observe aussi des incidents côté Windows. Elle distingue les mesures contre chaque référence locale d'une dérive physique relative qui n'est pas établie.

La [campagne avec les deux clients à la même révision](same-revision/README.md) teste ensuite le relais Linux 0.1.6 officiel contre Windows 0.1.6, tous deux construits à `c6e65cfc`. Elle ajoute les courbes de compensation et la comparaison de versions : les défauts persistent, donc l'ancien paquet Linux ne les explique pas tous.

La [campagne avec une marge de 160 ms](margin-160ms/README.md) compare ensuite les mêmes binaires aux 80 ms précédents : les défauts persistent, avec davantage de silence cumulé dans cette fenêtre. Elle ne justifie pas une augmentation de marge comme correction.

Le [diagnostic suivant des métadonnées avant rendu](../2026-12-29-metadata/README.md) ajoute des sondes SDK indépendantes. Les coupures n'y sont pas reproduites ; le flux actuel est silencieux et l'état moteur montre les entrées du client Link sans route entrante. Ce constat ne localise pas l'origine des incidents sonores précédents.

Aucun code audio ni compteur ajouté. Les mesures réutilisent les commandes `status` existantes. Les deux récepteurs de test ont été arrêtés à la demande de l'utilisateur ; l'émetteur de l'interface Windows n'a pas été arrêté.

## Conditions et provenance

- Source : publication stéréo `winlink`, ID `0x307d3024644a3470`, participant annoncé `TimoxVasio Audio`. Les noms ne prouvent pas l'identité des pairs.
- Format : 48 kHz, blocs locaux de 1 024 trames, décalage demandé de 80 ms. Ce décalage n'est pas une latence mesurée.
- Windows : moteur 1.18.14, révision déclarée `c6e65cfc57238eddda2a010546ffce1f9ed16d85`, horloge ASIO. Client installé `C:\Program Files\TimoxVasio\resources\backend\TimoxLinkClient.exe`, timestamp UTC 2026-12-29 15:55:08, SHA-256 `af1981718eb726d895ce21ba0af148d9343277ec2c1019bb6ed88d64de14aac9`.
- Linux : noyau 7.0.0-56-generic, PipeWire 1.6.2, paquet `timox-link` 0.1.0~beta1, `/usr/bin/timox-link`, timestamp 2026-12-27 20:28:17 +01:00, SHA-256 `ce75c17865c8d08278ba3b4e7e2ad81f356ec3462a45d1ee62a6487e12c2342d`. Son commit de compilation n'a pas été établi. Son état ne comporte pas les champs de correction de dérive présents sous Windows.
- Linux : sorties FL/FR de `timox-linux-receive` reliées à `alsa_output.pci-0000_14_00.6.pro-output-0`. L'utilisateur a confirmé entendre un son plutôt fluide.
- Windows : second processus `TimoxLinkClient --frames 1024 --name "Windows compare"`, abonné au même ID avec 80 ms. Les sorties de ce second client n'ont pas été reliées à une sortie physique ; ses compteurs prouvent le traitement des blocs, pas une écoute Windows.

## Première mesure : cinq minutes Linux

`linux-five-minutes.jsonl` contient 31 instantanés horodatés toutes les 10 secondes, du 29 décembre 16:22:37.282545 UTC au 16:27:37.282695 UTC. Le tableau donne les **augmentations pendant chaque minute**, en trames, sans inclure les valeurs déjà présentes au premier relevé.

| Intervalle | Retard | Remplissage par silence |
| --- | ---: | ---: |
| 0–60 s | 5 993 | 6 732 |
| 60–120 s | 6 333 | 7 162 |
| 120–180 s | 7 827 | 8 605 |
| 180–240 s | 7 635 | 8 396 |
| 240–300 s | 37 | 555 |
| Total | 27 825 | 31 450 |

Sur la fenêtre : 14 399 513 trames reçues, 14 369 062 trames rendues et autant comptées dans des blocs avec signal. Aucun rejet supplémentaire, aucune lacune de séquence ni bloc hors session. Tous les instantanés indiquent `active: true`, `pipewire: streaming`, `error: null`.

![Évolution et augmentations des compteurs Linux toutes les dix secondes. La bande grise représente les signalements d'écrêtage, sans attribution causale.](linux-timeline.png)

Les silences ajoutés représentent environ 655 ms cumulées, soit 0,218 % des cinq minutes. Les retards représentent environ 580 ms de trames écartées. Ces deux compteurs peuvent décrire les conséquences d'un même incident : ne pas les additionner comme une durée de coupure, ni assimiler leur cumul à une coupure unique.

## Comparaison simultanée interrompue à la demande de l'utilisateur

La seconde mesure a été arrêtée avant cinq minutes, après environ trois minutes. `comparison.csv` conserve quatre points : départ, relevés programmés à +60 et +120 secondes, puis arrêt (état Linux relevé à 16:29:59 UTC). Il ne constitue pas une série exhaustive à 10 secondes : les points intermédiaires de cette comparaison n'ont pas été conservés. Les deux commandes de chaque point sont rapprochées mais ne forment pas un instantané atomique. Les relevés Windows transitent par un terminal interactif.

| Augmentation depuis le départ comparatif | Windows local | Linux réseau |
| --- | ---: | ---: |
| Trames reçues | 8 938 476 | 9 032 704 |
| Trames rendues | 8 938 496 | 9 019 954 |
| Trames en retard | 0 | 10 114 |
| Remplissage par silence | 0 | 11 726 |
| Blocs rejetés | 0 | 0 |
| Lacunes de séquence | 0 | 0 |

Windows conservait 2 694 trames de silence antérieures au point de départ comparatif ; ce total est resté stable. Le dernier état Windows est dans `windows-final.json` : aucune erreur, aucune trame de callback manquée, correction de réception +2,46 ppm, horloge moteur observée à environ 47 998,60 Hz (-29,09 ppm). La fréquence mesurée ne constitue pas une mesure de latence.

![Comparaison des augmentations de retard et de silence sur les quatre points conservés. Windows reste à zéro ; Linux augmente.](receiver-comparison.png)

Les positions horizontales de cette comparaison sont catégorielles : aucune interpolation ni heure précise d'arrêt Windows n'est inventée. Les graphiques convertissent les trames en millisecondes avec `trames / 48` ; ils se régénèrent avec `python plot.py` et Matplotlib depuis les fichiers de mesures.

Les compteurs sont lus séparément pendant que le rendu travaille. Le très petit écart entre trames reçues/rendues Windows ne constitue donc pas une preuve de perte ou de duplication.

## Manipulations et écrêtage signalés

`events.txt` conserve les heures UTC de consignation des messages utilisateur : écrêtage entendu, fin de cet écrêtage, période sans manipulation, puis nouvelles manipulations et leur fin pendant la comparaison. Ces heures ne donnent pas l'instant acoustique exact. Le premier signalement est consigné à 16:23:31 UTC ; sa fin à 16:23:44 UTC. Les nouvelles manipulations sont consignées de 16:27:56 à 16:28:43 UTC.

Ces compteurs ne mesurent ni crête ni nombre d'échantillons écrêtés. Aucune capture PCM ou mesure de niveau synchronisée n'a été effectuée. Ils ne permettent pas d'attribuer l'écrêtage au transport, à la source ou à une sortie. Des retards ont aussi augmenté pendant la période déclarée sans manipulation : aucune causalité avec les manipulations n'est établie.

## Protocole et traitement des données indisponibles

Le SDK Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f` transmet du PCM16 avec identité de session, repère musical et numéros de séquence. Dans le chemin étudié (`SinkProcessor::process`, `SourceProcessor::receiveAudioBuffer`, `PCMDecoder`), aucun mécanisme de retransmission des blocs perdus ou de correction d'erreurs audio n'a été identifié. Les requêtes d'abonnement renouvelées par `SourceProcessor::sendAudioRequest` entretiennent l'abonnement ; elles ne demandent pas de rejouer les blocs perdus.

Le remplissage par silence appartient au rendu local : `Receive::process` initialise la sortie à zéro, rend les plages disponibles et compte le complément dans `silencedFrames`. Une plage trop tardive est écartée et comptée dans `lateFrames`. L'offset demandé et l'adaptation de dérive observée sous Windows visent à éviter les trous ; ils ne reconstituent pas un signal perdu. Le protocole ne constitue pas une obligation d'utiliser cette politique de rendu. L'exemple amont `examples/linkaudio/LinkAudioRenderer.hpp::receive` gère lui aussi un tampon de lecture et les blocs hors de la plage de rendu ; ce n'est pas une spécification de dissimulation des pertes.

En particulier, un silence ajouté ne prouve pas une perte de paquet : les séquences n'ont présenté aucune lacune dans ces mesures. Aucun autre mécanisme de dissimulation des pertes n'a été ajouté ni mesuré.

## Défaut fonctionnel : recevoir sa propre publication depuis l'interface

L'utilisateur constate « No channels available » dans le formulaire de réception, alors que Linux et le second processus Windows découvrent et reçoivent `winlink`. Le seul émetteur audio actif pendant ces observations est le client géré par l'interface. Linux est abonné sans publication de retour ; le second Windows est également abonné sans publication.

`gui/electron/link-audio.js::createLinkAudio` possède un seul processus géré. `snapshot` transmet ses `providers` à `channelProviders`, puis `gui/src/LinkAudio.js` construit la liste de réception depuis ces observations. Le SDK expose les canaux découverts ; l'intégration n'offre pas de chemin permettant au participant émetteur géré de sélectionner sa propre publication dans ce cas. Le test du second processus démontre que recevoir le flux sur le même poste est possible.

**Comportement attendu exprimé par l'utilisateur : l'application doit permettre de s'abonner à son propre émetteur.** La liste vide ne doit pas être présentée comme une restriction produit justifiée. Le défaut n'est pas corrigé par cette PR de rapport. Le cas autonome publié et reçu dans l'interface devra faire partie de l'acceptation d'une correction ; conserver un seul trajet PCM par sens et ne pas recopier le transport.

## Références et contrat des compteurs

- TimoxVasio `c6e65cfc57238eddda2a010546ffce1f9ed16d85`, `link-audio/audio.h`, `Meter::status`, `Receive::ingest/process/status` : les valeurs exportées comptent les réceptions, rendus, retards, silences, rejets et lacunes de séquence. `signalBlockFrames` compte les trames de blocs contenant au moins une valeur non nulle, pas le nombre exact d'échantillons non nuls. Réutilisation de cette instrumentation existante, sans compteur miroir. `link-audio/windows_client.h::LinkPorts::status` ajoute les observations d'horloge moteur. Le source courant n'est pas présenté comme la provenance prouvée du paquet Linux plus ancien.
- Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f`, `include/ableton/LinkAudio.ipp::BasicLinkAudio::channels` et `include/ableton/link_audio/Controller.hpp::channels/updateApiChannels` consultés : restitution de la collection de canaux découverts, avec identifiants de canal et de pair. Le contrôleur distingue les annonces de ses propres sinks et les canaux observés. L'intégration existante réutilise ces observations ; aucune nouvelle découverte ou adaptation audio proposée dans ce rapport.
- PipeWire : contrat local déjà étudié dans [`../../REFERENCES.md`](../../REFERENCES.md), référence `d20a1523`, `src/pipewire/stream.c::impl_node_process_input` et `pw_stream_set_rate`. Cette campagne ne modifie aucun choix de traitement et n'affirme pas avoir qualifié une nouvelle implémentation PipeWire. La version d'exécution Linux est 1.6.2.

## Vérifications et limites

Les 31 JSON Linux ont été parsés : durée de 300 secondes, compteurs monotones et absence d'erreur aux instants relevés. Les différences du tableau et du CSV ont été vérifiées. Arrêt Linux confirmé `ActiveState=inactive`, `MainPID=0` ; second client Windows terminé après `stop`.

Pas de modification de code, compilation, installation ou test DSP. Pas de test de stabilité longue durée, d'écoute Windows, de mesure de latence réelle ni de diagnostic causal. Aucune conclusion que Linux lui-même est défectueux : la comparaison utilise un trajet réseau et un binaire Linux plus ancien face à un trajet Windows local avec adaptation de dérive observée.
