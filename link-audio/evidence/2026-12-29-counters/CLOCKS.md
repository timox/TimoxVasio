# Horloges, horodatage et protocole de mesure

## Référence du flux

L'horloge audio de l'émetteur est la référence du flux transmis. Chaque récepteur doit compenser l'écart de son oscillateur local pour suivre ce flux. Son matériel cadence ses propres appels de sortie ; cela ne lui donne pas autorité sur le rythme de l'émetteur.

| Domaine | Windows | Linux | Rôle |
| --- | --- | --- | --- |
| Échantillonnage audio | Pilote ASIO du graphe | Pilote ALSA/PipeWire | Cadence physique ou logique du graphe local |
| Temps monotone du SDK Link | QPC, converti en microsecondes | `CLOCK_MONOTONIC_RAW`, converti en microsecondes | Datation locale et synchronisation de session Link |
| Temps de cycle PipeWire | Sans objet dans ce trajet | `CLOCK_MONOTONIC` | Position et instant logique des cycles du graphe |
| Heure civile UTC | Service W32Time/NTP | ntpsec/NTP | Journalisation et alignement approximatif des campagnes |

L'alignement NTP ne synchronise ni les oscillateurs des cartes son, ni l'origine de QPC et de `CLOCK_MONOTONIC_RAW`. Les dates des journaux ne sont pas des horodatages audio à la précision d'un échantillon.

## Contrat vérifié dans le source actuel

Référence locale : TimoxVasio `c6e65cfc57238eddda2a010546ffce1f9ed16d85`. SDK : Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f`.

### Émission Windows

`src/physical_asio_host.cpp`, callback de rendu : le moteur associe une position en échantillons au QPC pris au début du callback. La position provient des informations ASIO quand elles sont valides, sinon d'un appel `getSamplePosition` réussi. Le code courant comporte aussi une continuation par compteur local si ces informations manquent : cette branche n'a pas été instrumentée pendant la campagne et ne prouve pas une observation matérielle. Ce rapport ne la corrige pas et ne la présente pas comme une précision garantie.

`AudioTimebase::Publish/Update` conserve les couples position/temps hôte et ajuste leur correspondance. `link-audio/block_clock.h::BlockClock::advance` consomme les ancres attachées aux blocs du SDK, vérifie génération et progression, et calcule les instants de capture et de présentation. Le réveil du processus client n'est pas utilisé comme instant de capture. Le callback ASIO reste une observation logicielle : aucun décalage entre ce callback et le convertisseur physique n'a été calibré ici.

`Send::process` convertit l'instant de capture en repère musical de session avec `beatAtTime`. `LinkAudioSink::BufferHandle::commit` le traduit dans la timeline de session. Le bloc n'est donc pas daté avec `DateTime.UtcNow` ni avec l'instant auquel UDP termine son envoi.

### Métadonnées du paquet Link Audio

Le source officiel `include/ableton/link_audio/AudioBuffer.hpp::toNetworkByteStream` sérialise notamment l'ID de canal, l'ID de session, les chunks, le codec, la fréquence et le nombre de voies. Chaque chunk porte `count`, `numFrames`, `beginBeats` et `tempo`. `LinkAudioSource::BufferHandle::Info::beginBeats/endBeats` vérifie la session et fournit la conversion vers la timeline locale.

Le chemin audio étudié ne transmet pas un timestamp UTC brut dans ces champs. Aucune utilisation de `SO_TIMESTAMP`, `SCM_TIMESTAMP` ou d'horodatage matériel de carte réseau n'a été retrouvée dans les en-têtes du SDK épinglé. Cela ne constitue pas un audit complet des pilotes réseau du système. Une date affichée par une capture réseau est une observation de la capture, distincte du repère audio porté par Link.

### Réception Windows

`LinkPorts::Render` utilise l'instant de présentation issu du graphe moteur. `Receive::process` convertit le repère du bloc reçu vers le temps local Link, applique la marge choisie et fait suivre le flux reçu par le rééchantillonneur et le régulateur existants. `correctionPpm` décrit cet ajustement de consommation ; ce n'est pas, à lui seul, une mesure indépendante de la différence physique entre les cartes.

Le récepteur n'impose aucun changement à l'horloge de l'émetteur. Il adapte sa lecture du flux à sa propre sortie pour suivre la référence émise. Les retards et trous restent comptés séparément de la correction.

### Réception Linux : source courant et binaire installé

Dans le source courant, `firstSampleNs` exploite le temps du tampon et les délais de graphe/file pour estimer le premier échantillon. `Endpoint::process` traduit ensuite cet instant de `CLOCK_MONOTONIC` vers `CLOCK_MONOTONIC_RAW`, domaine du SDK Link. Le rendu utilise cet instant de présentation, pas l'arrivée du paquet UDP.

Le binaire Linux mesuré est plus ancien : paquet 0.1.0~beta1, timestamp du 27 décembre 2026 à 20:28:17 +01:00. Il ne publie ni `timestamp`, ni `correctionPpm`, ni `filterDelayUs` dans ses états. Le source de l'introduction du relais (`0d7b75e`) a le même timestamp de commit et un état de cette forme ; il utilisait `pw_time.now` pour dater le cycle et ne comportait pas la correction de dérive actuelle. Cette concordance est une piste de provenance, pas la preuve du commit de compilation du binaire installé.

Les évolutions de datation (`73185a3`, 28 décembre) et d'adaptation de débit (`faef826`) existent déjà dans le dépôt. La campagne avec l'ancien paquet ne qualifie pas ces évolutions. Aucun relais Linux n'a été remplacé ou recompilé pendant la campagne.

## Alignement UTC effectué après la première campagne

Le premier relevé NTP direct, le 29 décembre à 17:40:09–17:40:13 CET, indiquait que Windows avançait sur Linux de 83,4 à 86,9 ms. Linux était synchronisé ; le service W32Time Windows était arrêté.

À la demande de l'utilisateur, W32Time a été activé en démarrage automatique et configuré sur le même serveur que celui sélectionné par Linux : `82.66.203.162`, mode client NTP. Une stratégie locale imposait `NT5DS` sur ce poste hors domaine ; les paramètres locaux de stratégie ont été corrigés en `Type=NTP` et `NtpServer=82.66.203.162,0x8`. La configuration antérieure a été sauvegardée localement. Le premier essai, avant cette correction de stratégie, a échoué et n'a pas été considéré comme une synchronisation réussie.

La synchronisation corrigée a réussi à 17:42:39 CET, avec correction progressive. À 17:44:13–17:44:16 CET, les trois écarts mesurés Linux moins Windows étaient -0,929 ms, +1,119 ms et +2,710 ms. Ces points prouvent une réduction de l'écart UTC, pas une synchronisation audio. Linux peut ultérieurement changer son serveur sélectionné dans son pool ; Windows conserve ici le serveur explicitement demandé.

La nouvelle campagne enregistre aussi un relevé proche du début et un autre à la fin : l'incertitude réseau et les corrections NTP résiduelles font partie des limites de la comparaison.

## Mesurer une dérive sans acquisition matérielle commune

La mesure doit distinguer offset, variation lente et gigue. Pour une différence de fréquence relative `e`, la pente d'écart vaut `e × 10⁶` ppm. À 48 kHz, une accumulation de 48 échantillons par seconde vaut 1 000 ppm ; un retard fixe ne prouve aucune dérive.

Les instruments réutilisés pour la nouvelle campagne de cinq minutes sont :

- Les événements du client Windows installé, toutes les environ 0,5 s : `clockRateHz`, `clockDriftPpm`, `clockSpanSeconds`, `missedFrames`, correction et compteurs de réception. La fréquence résulte de l'ajustement existant de l'AudioTimebase, sur une fenêtre glissante ; ce ne sont pas des ancres brutes à chaque callback.
- `pw-profiler -J` : les cycles du driver ALSA sélectionné, `clock.nsec`, `clock.position`, `duration`, `rate`, `diff`, `delay` et xruns. La documentation officielle définit `nsec` contre `CLOCK_MONOTONIC` et `rate_diff` comme le rapport entre cadence du driver et temps monotone. `rate=1/48000` est une unité déclarée, pas une mesure de fréquence réelle.
- Les instantanés Linux toutes les 10 s, avec couples `CLOCK_MONOTONIC` / `CLOCK_MONOTONIC_RAW` et dates UTC. Ils permettent de caractériser la conversion de domaines locaux sans assimiler les origines monotones des deux postes.

Pour Linux, la pente de `position` en fonction de `nsec` caractérise la cadence observée du graphe contre son temps monotone ; `diff` fournit l'estimation du driver correspondante. Une régression sur les couples monotone/raw permet de rapporter cette cadence au domaine raw local. Les deux restent des observations logicielles du driver et de son estimateur, pas une mesure indépendante des convertisseurs.

Pour Windows, la fréquence est mesurée contre QPC. Comparer directement sa valeur en ppm à celle de Linux contre un autre oscillateur monotone ne fournit pas une preuve de dérive relative entre cartes. Une référence commune et son incertitude doivent être établies pour cette conclusion. L'heure UTC rapprochée par NTP fournit seulement un repère logiciel de précision limitée ; la campagne conserve ses écarts résiduels et ne revendique pas une synchronisation à l'échantillon près.

La campagne ne désactive pas la compensation pour fabriquer une dérive : elle mesure le fonctionnement réel et ses corrections. Les compteurs de silence n'en sont pas utilisés comme substitut. Tout changement de référence, de fréquence, de quantum, d'identité du flux ou remise à zéro des compteurs interrompt l'acquisition avec une erreur explicite.

L'utilisateur ne peut pas raccorder les deux postes à une acquisition commune. Le test physique indépendant par impulsions n'est donc pas réalisé ; aucune conclusion de phase analogique n'est revendiquée.

## Sources

- [SDK Link épinglé : métadonnées audio](https://github.com/Ableton/link/blob/fd3cc12552995f16dd91109b4122fd02d8594f9f/include/ableton/link_audio/AudioBuffer.hpp), [conversions de session](https://github.com/Ableton/link/blob/fd3cc12552995f16dd91109b4122fd02d8594f9f/include/ableton/LinkAudio.ipp), `platforms/windows/Clock.hpp`, `platforms/linux/Clock.hpp` et `platforms/Config.hpp` consultés au même commit.
- [PipeWire : `spa_io_clock`](https://docs.pipewire.org/structspa__io__clock.html) et [architecture du driver](https://docs.pipewire.org/page_driver.html), documentation consultée le 29 décembre 2026 ; version d'exécution de cette campagne : PipeWire 1.6.2. Les champs sont utilisés avec le contrat décrit, sans nouveau pilote ni estimateur dans le rendu.
- [Microsoft : service de temps Windows et paramètres NTP](https://learn.microsoft.com/en-us/windows-server/networking/windows-time-service/windows-time-service-tools-and-settings), consulté pour distinguer `NTP`, `NT5DS`, configuration locale et stratégie effective.
