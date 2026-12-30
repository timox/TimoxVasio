# Métadonnées Link avant le rendu

**Mise à jour :** les essais avec signal et les comparaisons Link/PWAR en Wi-Fi
et Ethernet sont dans [le rapport comparatif](comparaison.md). Ils reproduisent
des erreurs, y compris à 160 ms en Ethernet : l'origine reste non isolée.
Le récit ci-dessous conserve la première capture silencieuse et la tentative
interrompue, sans les confondre avec ces mesures ultérieures.

**Les coupures précédentes ne sont pas reproduites dans cette capture : le flux publié semble silencieux. L'origine du problème reste non isolée.** Le compteur Linux de trames appartenant à des blocs contenant du signal n'augmente pas. Les 31 instantanés Linux, du 29 décembre 2026 à 18:59:29 UTC jusqu'à 19:04:29 UTC, donnent zéro augmentation de retard, silence de remplissage, rejet et lacune de séquence. Le récepteur rend 14 399 488 trames pendant cette fenêtre.

| Observation SDK avant rendu | Windows | Linux |
| --- | ---: | ---: |
| Chunks conservés | 127 053 | 129 205 |
| Durée du premier au dernier callback | 294,989 s | 299,961 s |
| Lacunes / séquences non croissantes | 0 / 0 | 0 / 0 |
| Écart temporel négatif / positif maximal entre chunks | -25,33 / +39,00 µs | -25,33 / +39,00 µs |
| Âge maximal du début du chunk au callback selon Link local | 34,231 ms | 81,054 ms |
| Chunks arrivés après 160 ms selon ce mapping | 0 | 0 |

Les **127 053 séquences communes ont exactement les mêmes métadonnées** de format, durée, tempo, session et début de chunk. Les écarts supérieurs au seuil d'analyse de 0,1 trame sont petits (au maximum 1,872 trame positive). Ils ne sont pas assimilés aux incidents cumulés de plusieurs centaines de millisecondes des essais précédents. Leur présence commune situe ces petits écarts dans les métadonnées transmises, avant les rendus Timox ; elle n'en fait pas la cause des coupures non reproduites ici. Un âge négatif signifie que le mapping Link local place le début dans le futur ; ce n'est pas une latence réseau négative.

![Repères des chunks, intervalles de callbacks et âge selon les mappings Link locaux.](metadata-timeline.png)

**La comparaison complète sur cinq minutes n'est pas qualifiée.** La première version de la sonde faisait démarrer son délai à la création de l'abonnement. Windows a reçu son premier bloc environ cinq secondes plus tard : sa trace contient donc seulement 295 secondes de callbacks. L'analyse a d'abord signalé cette couverture insuffisante ; le résumé conserve explicitement `callbackWindowComplete: false` et `fiveMinuteComparisonQualified: false`. Les données sont présentées comme observations partielles, sans extrapolation. Aucune seconde capture automatique n'a été effectuée.

Le source proposé attend maintenant le premier callback avec une échéance unique de dix secondes avant de commencer les cinq minutes. Il synchronise aussi le signalement d'erreur avec l'attente de diagnostic et libère son mutex avant la destruction de l'abonnement en cas d'échec initial. Ces changements concernent la sonde, pas le moteur ou le traitement audio. Les binaires de cette première capture correspondent au SHA-256 source conservé dans `metadata.json` ; ils précèdent ces ajustements. Le source ajusté a été compilé séparément, sans être présenté comme le binaire de cette capture. Une nouvelle capture avec la lecture sonore active reste nécessaire pour qualifier la durée corrigée et tenter de reproduire les coupures.

## Tentative après remise en lecture signalée

Une seconde capture a été lancée après la confirmation utilisateur de remise en lecture. Les premiers relevés montrent cependant toujours zéro augmentation de `signalBlockFrames`. Un instantané unique de l'état moteur a identifié les entrées 1 et 2 du client `TimoxLinkClient` PID 6964 comme disponibles, mais sans route entrante ; les trois routes configurées ne desservent que la sortie physique. **Cette absence d'alimentation explique le flux silencieux actuel, pas les coupures des campagnes précédentes.** Le choix entre Renoise et les deux instances SCMixer présentes n'a pas été inventé : il reste à confirmer par l'utilisateur avant toute reconnexion.

La seconde tentative a donc été interrompue, sans être assimilée à une mesure valide du problème sonore. `playback-attempt/` conserve les compteurs partiels, l'extrait d'état moteur et le motif d'arrêt. Les sondes Windows et Linux sont terminées ; l'unité du récepteur Linux reste `active`, PID 1313534. La commande distante d'arrêt a bien envoyé SIGTERM au PID de la sonde, puis son enveloppe Python a échoué sur un délimiteur de script mal transmis ; cette erreur de nettoyage est consignée séparément dans `abort.json`. L'absence du PID ciblé et le maintien du récepteur ont ensuite été vérifiés. Aucune route n'a été ajoutée automatiquement, aucun nouveau test n'a été rejoué sans demande.

La sonde `link-audio/metadata_probe.cpp` observe les callbacks du SDK officiel sur deux abonnements de diagnostic, Windows et Linux. Elle n'émet aucun son, ne crée aucune sortie audio et ne remplace ni la file ni le rééchantillonneur du récepteur. Les compteurs du récepteur Linux existant sont relevés séparément toutes les dix secondes. Les sondes ajoutent deux abonnements et donc une charge réseau supplémentaire.

Les métadonnées conservent le numéro de chunk, son nombre de trames, sa fréquence, ses canaux, son tempo, son repère de session et son identité de session. L'instant du callback et le début du chunk traduit par le SDK dans l'horloge locale sont distincts. La capture garde les métadonnées en mémoire (300 000 entrées maximum, erreur explicite si dépassé) puis écrit le CSV à la fin ; aucun PCM n'est enregistré. Un changement de format, session ou identité invalide la capture, sans nouvel abonnement automatique.

Les fichiers `windows.csv.gz`, `linux.csv.gz`, `linux.jsonl`, `metadata.json` et les journaux conservent les observations et leur couverture. Les sondes sont terminées ; le récepteur physique Linux existant n'a pas été arrêté par ce diagnostic. Les empreintes des binaires et du SDK transféré figurent dans `provenance.json`.

## Réutilisation et références étudiées

- TimoxVasio `62e385c`, `link-audio/probe.cpp::main` et `windows_tests.cpp::selfSubscription` : abonnement via `LinkAudioSource` au canal explicitement découvert. La sonde reprend ce contrat, sans source synthétique, boucle audio ni transport parallèle. Les compteurs existants de `audio.h::Receive::ingest/process/status` restent la seule mesure du rendu Linux. Ni ces compteurs ni la sonde existante ne conservent les repères de chaque chunk : la nouvelle observation comble cette lacune de diagnostic.
- SCMixer `41e3a01065e01433205896594ad3e185940778a6`, recherche dans `engine/` et `desktop/` des observations `LinkAudioSource` / `sessionBeatTime` : aucune trace équivalente trouvée. Le lecteur de fichiers expérimental référencé dans `link-audio/REFERENCES.md` n'est pas un observateur de ce flux moteur.
- Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f`, `include/ableton/LinkAudio.ipp::LinkAudioSource` : les métadonnées du callback sont reprises du chunk décodé. `Info::beginBeats` vérifie la session avant de traduire le repère. `link_audio/PCMCodec.hpp::PCMDecoder::operator()` restitue les chunks reçus sans fabriquer leur repère temporel ; `Resizer.hpp::newChunk/operator()` attribue la séquence à l'émission et crée un nouveau chunk en cas de discontinuité de repère ou de tempo. Le calcul d'écart utilise la durée et le tempo du chunk précédent, sans supposer qu'un chunk correspond à un callback ASIO. Le SDK local a été vérifié à ce commit, sans modification de son arbre.
- PipeWire, référence existante `d20a1523` (`src/pipewire/stream.c::impl_node_process_input`) et [contrat `spa_io_clock`](https://docs.pipewire.org/structspa__io__clock.html) consulté : position de graphe et référence CLOCK_MONOTONIC ne constituent pas une capture du callback de réception SDK. Cette sonde garde donc les observations du SDK et les compteurs PipeWire séparés ; aucune nouvelle conversion d'horloge ou régulation n'est introduite.

## Reproduction et portée

Sous Windows : construire `LinkMetadataProbe` dans le projet CMake existant de `link-audio`. Sous Linux : `make -C link-audio metadata-probe LINK=/chemin/du/sdk` avec le SDK épinglé et son sous-module Asio. Exécuter `LinkMetadataProbe CHANNEL_ID PEER_ID OUTPUT.csv` (ou `metadata-probe`), après lecture des identifiants réels. Durée fixe : cinq minutes ; un fichier de sortie non vide est refusé. Les sorties physiques et la publication existante restent inchangées.

`python analyze.py --self-test` vérifie les cas continus, trou temporel, recouvrement, lacune et séquence répétée. `python analyze.py` utilise les deux CSV compressés pour calculer les écarts et comparer les métadonnées des séquences communes ; NumPy n'est pas nécessaire, Matplotlib sert au graphique. Un écart temporel supérieur à 0,1 trame est retenu pour dépasser l'arrondi du microbeat SDK au tempo observé de 120 BPM. Le seuil ne mesure pas un seuil d'audibilité.

Il s'agit de deux abonnements supplémentaires, pas d'une instrumentation du commit dans le processus émetteur ni du callback exact qui alimente le récepteur physique. Une discontinuité de repère identique à séquences consécutives sur les deux sondes situerait le défaut avant le rendu Timox. Une absence de défaut sur les sondes ne prouverait pas à elle seule que le trajet du récepteur existant est sans défaut. Un retard de callback mesure disponibilité et mapping local, pas une latence acoustique indépendante. Aucune conclusion de phase analogique n'en est tirée.
