# Changelog

## À venir

- **Horloge MIDI externe** : le générateur reste calé sur la source. Un changement de tempo ou un tick perdu ne laisse plus de décalage durable.
- **[Vue Clock](docs/MIDI_PATCHBAY.md#vue-clock)** : l’horloge quitte la carte MIDI. Une vue séparée montre qui envoie, ce que suit le générateur et qui reçoit.
- **Câbles MIDI** : chaque liaison garde sa propre ligne et son étiquette. Survoler un bloc ou un câble estompe les autres.
- **[Tempo double ou moitié](docs/MIDI_PATCHBAY.md#tempo-double-ou-moitié)** : le générateur peut diviser ou multiplier par deux le tempo reçu.
- **Ableton Link** : les appareils MIDI reçoivent Start au début de la mesure et Stop à l’arrêt. Un menu les relance sur la mesure suivante.
- **Link clock** : une seconde horloge convertit Link en MIDI, en même temps que la source choisie pour **Clock out**.
- **Traktor** : les réglages d’envoi et de réception de l’horloge sont rappelés dans les fenêtres concernées.

## 1.17.2 · compilation de test

La [compilation Windows](https://github.com/timox/TimoxVasio/actions/runs/51609884703) actualise les numéros de version. La dernière [release publique 1.16.4](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4) reste disponible avec le pilote 1.2.9.

## 1.17.1 · brouillon

Même contenu que la 1.17.0, qui n’a pas été publiée.

- **[Dépôt APT](https://timox.github.io/apt/)** : `timoxvasio-pwar` et `timoxvasio-sdk` s’installent et se mettent à jour avec `apt`.

## 1.17.0

Pilote ASIO 1.2.10, inchangé.

- **[Accès distant](docs/FONCTIONS.md#accès-distant)** : une page web montre la configuration en direct sur téléphone, tablette ou ordinateur. QR code et code de connexion dans **Audio setup → Remote access**, désactivé par défaut. Un seul poste modifie à la fois, avec l’accord du PC TimoxVasio.
- **Logs** : une seule vue, avec un filtre par composant et par texte. Chaque modification y figure avec son auteur. Le journal de routage séparé disparaît.

## SDK 1.4.0

- **Linux** : `TimoxVasio::Control` et TimoxConsole lisent et modifient la configuration du moteur depuis Linux, par [un tunnel SSH](sdk/client/README.md#linux). Le son reste sur le PC Windows.
- **Paquet `timoxvasio-sdk`** (`.deb`) pour Debian 12 et 13 et Ubuntu 24.04 et 26.04, disponible sur le [canal unstable](https://timox.github.io/apt/#unstable).
- Sous Windows, l’interface du SDK ne change pas.

## PWAR 0.1.0-alpha.3

- **Relais Linux** : après un débordement de la file de réception, le son revient au lieu de rester remplacé par du silence jusqu’à l’arrêt du relais.
- **Nom du récepteur** : `--receive_name` choisit le nom affiché dans PipeWire.
- **Paquet `timoxvasio-pwar`** (`.deb`) pour Debian 12 et 13 et Ubuntu 24.04 et 26.04, disponible sur le [canal unstable](https://timox.github.io/apt/#unstable).
- **Documentation** : [recevoir sous Linux le son du PC Windows](docs/FONCTIONS.md#avec-pipewire-sous-linux).
- L’ancien relais `libpwar`, `pwar_cli` et l’interface Qt sont supprimés. `pwar_stream_cli` est le seul relais.

## 1.16.6

Pilote ASIO 1.2.10, inchangé.

- **Logs** s’ouvre sur les dernières lignes et affiche les nouvelles en direct. Remonter met le suivi en pause. Le journal de routage passe sous les logs, replié.
- **API** : événement `diagnostics.entry`.

## 1.16.5

Pilote ASIO 1.2.10. [Notes de version](docs/RELEASE_NOTES_v1.16.5.md).

- **Gain d’une connexion** : taper `-12.5` n’applique plus +12,5 dB en cours de frappe. La valeur part à la validation.
- **Audio** : les niveaux et le LUFS sont calculés hors du callback audio.
- **Pilote** : il attend le signal du moteur au lieu de se réveiller toutes les 250 ms. Le moteur le prévient quand la fréquence ou le tampon change.
- **MIDI** : les liens de sorties différentes suivent des voies séparées ; Auto-arrange réduit les croisements.
- **Interface** : même apparence des listes, champs, onglets et en-têtes dans toutes les vues, en clair et en sombre.
- **API** : événement `virtualSoundCard.changed`.

## [1.16.4](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4)

- Reconstruction de la 1.16.3 avec un nouveau numéro de version. Le code du moteur, du pilote et de l’interface est identique. [Notes de version](docs/RELEASE_NOTES_v1.16.4.md).

## [1.16.3](https://github.com/timox/TimoxVasio/releases/tag/v1.16.3)

Première version publique depuis la 1.5.17. Elle réunit les étapes 1.5.18 à 1.16.2, restées en brouillon ou sans release. Pilote ASIO 1.2.9, SDK 1.3.0, API 2.0 et transport v10.

**Audio**

- [Analysis → Signal quality](docs/FONCTIONS.md#vérifier-un-câble-avec-signal-quality) contrôle un câble actif pendant dix secondes et exporte un rapport JSON.
- Le moteur réveille les applications ASIO avant de calculer les vu-mètres et réduit les copies en mono et stéréo. Le pilote annonce la latence physique de la carte.
- **ASIO → Advanced → Try lower latency (experimental)** traite la réponse de l’application dans le même cycle. L’option est décochée par défaut. [Quand l’essayer](docs/ASIO_SYNC_DIAGNOSTIC.md).
- **Audio setup → Diagnostic** se limite au pilote. Les essais chronométrés et les relevés hors de l’onglet sont retirés.

**API et SDK**

- L’API distingue la publication d’un client, les canaux configurés, les buffers ouverts et l’activité audio. [Contrat](docs/API.md#configuration-et-activité-asio).
- `client.routing.publish` accepte un envoi sans identifiant ni réponse. Le SDK 1.3.0 ajoute `Control::publicationStatus`.

**MIDI**

- **Stop MIDI module…** arrête le module même si la carte reste bloquée ([1.16.0](docs/RELEASE_NOTES_v1.16.0.md)).
- Moniteur redimensionnable, traces par sens et export CSV ([1.16.1](docs/RELEASE_NOTES_v1.16.1.md)).
- [Conversations](docs/MIDI_PATCHBAY.md#conversations-et-filtres) entre plusieurs flux, enregistrées en CSV jusqu’à 5 Mo ([1.16.2](docs/RELEASE_NOTES_v1.16.2.md)).

## [1.5.17](https://github.com/timox/TimoxVasio/releases/tag/v1.5.17)

- Mémorisation des nombres de canaux ASIO par exécutable sans rétablissement des câbles. [Exemple SCMixer](docs/integrations/scmixer/README.md).
- Redémarrage de Windows MIDI Services avec confirmation séparée avant tout arrêt forcé. [Notes de version](docs/RELEASE_NOTES_v1.5.17.md).
- Le Setup propose le [module MIDI](docs/MIDI_PATCHBAY.md#groups). Pilote ASIO 1.2.9 et SDK 1.2.0.

## [1.4.5](https://github.com/timox/TimoxVasio/releases/tag/v1.4.5)

- L’interface et le moteur passent en 1.4.5. Le pilote ASIO reste en 1.2.8 et le SDK en 1.1.0.
- La [carte son virtuelle Windows](docs/FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct) est une option stable du Setup. Elle fournit des haut-parleurs et un microphone stéréo via USB/IP.

## [1.4.4](https://github.com/timox/TimoxVasio/releases/tag/v1.4.4)

- Le [monitoring direct](docs/FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct) permet de relier une entrée physique à une sortie physique via le moteur.
- Le [Setup](docs/INSTALL.md) propose la carte son virtuelle Windows et installe USBip 0.9.8.1 si nécessaire. Les haut-parleurs et le microphone TimoxVasio sont reliés au bloc Windows. La sortie « Retour micro » a été supprimée.
- Le graphe regroupe les canaux de chaque périphérique Windows dans un seul bloc.
- Interface et moteur 1.4.4, pilote ASIO 1.2.8, SDK 1.1.0, API 2.0 et transport v10.

## [1.3.12](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12)

- Au premier démarrage, l’[assistant](docs/FONCTIONS.md) propose l’unique pilote ASIO ou demande lequel utiliser. Sans pilote constructeur, l’utilisateur choisit une sortie Windows et confirme l’écoute de deux notes avant de créer le pont WASAPI principal.
- **Audio setup → Diagnostic** regroupe la réinitialisation du moteur et le diagnostic des pilotes ASIO.
- [TimoxConsole et le SDK C++ 1.1.0](examples/sdk-console/README.md) sont disponibles comme options indépendantes dans Setup et ensemble dans une archive Windows x64.
- Interface et moteur 1.3.12, pilote ASIO 1.2.8, API 2.0 et transport audio v10. Le Setup publié ne comprend pas Windows MIDI Services.

[Historique des versions intermédiaires jusqu’à la 1.3.11](https://github.com/timox/TimoxVasio/compare/v1.3.5...v1.3.11)

## 1.3.5

- Développement client : cible CMake `TimoxVasio::Client` dans `sdk/client`, compilant le transport canonique du moteur (v10), sans copie indépendante. Les clients peuvent épingler une révision du dépôt ; le contrôle HTTP/WebSocket reste décrit par le contrat API.

- Profils de graphe enregistrés et appliqués manuellement depuis un catalogue. Chaque nœud est associé explicitement à un processus actif ou à un pilote physique ; les nombres de canaux sont enregistrés avec le graphe. Les adaptations de canaux demandent validation et peuvent attendre une réinitialisation ASIO par l’application.
- Changement de compatibilité : les connexions appartiennent à un processus identifié par son PID et son instant de démarrage (`processStart`), plus à un nom d’exécutable. Les anciens profils et routes fondés sur le nom sont conservés à part et ne sont plus appliqués automatiquement. Recréer ces configurations sous forme de profils de graphe.
- Contrat API **2.0** : associations explicites des profils, canaux annoncés aux clients, état des points de connexion et diagnostics des connexions indisponibles, orphelines ou dupliquées. Détection des boucles et répétitions contradictoires de commandes de routage.
- Profileur de graphe inspiré de `pw-top` / `pw-profiler` : horloge maître et clients, budget de callback, attente, formats négociés et pertes de transport. La charge dépend du temps de callback ; les mesures écartées restent distinctes des pertes audio. Correction de l’import qui empêchait la compilation React.
- Client réseau : choix entre PWAR et **RTP L24** pour un correspondant PipeWire sans relais PWAR, avec commande de configuration proposée dans l’interface. Tampon d’envoi augmenté et nouvelle tentative après refus temporaire d’un datagramme.
- Interface : zone de dépôt étendue sur les ports de destination autorisés pendant le tracé d’un câble ; vu-mètres avec crête courante et crête mémorisée. L’état du moteur distingue l’attente sans client et les erreurs.
- CI : récupération des changements distants et rebase du commit de version avant le push, pour corriger le rejet lorsque la branche a avancé. Le pilote ASIO reste en **1.2.8** ; moteur et interface passent en **1.3.5**.

[Notes 1.3.5 en français](https://github.com/timox/TimoxVasio/blob/eb959be6c9ae2e751606cb5601f25750b62b90d1/docs/RELEASE_NOTES_v1.3.5.md) · [English release notes](https://github.com/timox/TimoxVasio/blob/eb959be6c9ae2e751606cb5601f25750b62b90d1/docs/RELEASE_NOTES_v1.3.5.en.md)


## 1.3.4

- Routage appliqué immédiatement : créer, modifier, reconnecter ou supprimer une connexion, ajouter un pont WASAPI ou transférer les connexions d'un processus envoie le changement au moteur, sans brouillon ni bouton **Apply configuration** (les réglages de périphérique et d'horloge restent dans **Audio setup**). La barre d'outils indique en cours, appliqué ou échec ; les changements concurrents sont conservés.
- Après chaque commande de routage, l'interface vérifie dans l'état du moteur que les liens touchés existent et signale un échec sinon. Le **Routing journal** (vue **Logs**) remplace l'historique des migrations et note aussi les commandes sans effet. Le moteur journalise les configurations refusées avant application.
- Client PWAR : adresse IPv4 et port locaux et port distant paramétrables (UDP, 8321 par défaut). Chaque échec de démarrage donne sa cause ; le superviseur écrit le lancement, les messages, les événements et le code de sortie dans le journal du moteur. `GET /api/v1/pwar/client` demande des compteurs frais au client. Une seule boîte de dialogue réunit les quatre champs UDP, l'état, les compteurs et le journal PWAR ; le bloc du client supervisé affiche son état et ses points de terminaison UDP.
- `vasio-probe cadence` relève le `systemTime` du pilote (callbacks `TimeInfo` et relevés `ASIOGetSamplePosition`) et signale `systemtime-backwards` dès qu'il recule (seuil `cadence.maxSystemTimeBackwardSteps`, 0 par défaut). Un hôte qui cumule ces écarts dans sa propre horloge prend un recul pour un rebouclage du minuteur : cpal 0.18.2 horodatait alors chaque buffer des siècles en avance au bout d'une dizaine de minutes avec le pilote Focusrite USB ASIO (RustAudio/cpal#1396, relevé dans SIDbase). Le pilote TimoxVasio tire son `systemTime` de QueryPerformanceCounter et doit passer ; sur un pilote physique, le constat indique quels hôtes il peut casser. Pas encore exécuté sur matériel.
- CI : workflow GitHub Actions manuel **Installeur Windows (manuel)** qui construit le Setup, l'archive du pilote et `SHA256SUMS.txt`, avec numéro de version saisi au lancement (`scripts/set-version.cjs`) et release brouillon en option ([build](docs/BUILD_UNIFIED_PREVIEW.md#build-on-github-actions)).
- Dépôt : suppression de l'instantané autonome `engine/` (ses scripts CMake, sources MIDI et tests utilisés par le build sont déplacés dans `cmake/`, `src/`, `include/` et `tests/`), de `patches/pwar` (déjà appliqué dans `pwar/`), des manifestes d'import, des plans d'agents et des documents obsolètes. README, guide des fonctions et descriptions des threads mis à jour.

[Notes 1.3.4 en français](https://github.com/timox/TimoxVasio/blob/eb959be6c9ae2e751606cb5601f25750b62b90d1/docs/RELEASE_NOTES_v1.3.4.md) · [English release notes](https://github.com/timox/TimoxVasio/blob/eb959be6c9ae2e751606cb5601f25750b62b90d1/docs/RELEASE_NOTES_v1.3.4.en.md) · [Comparaison v1.3.3…v1.3.4](https://github.com/timox/TimoxVasio/compare/v1.3.3...v1.3.4)
