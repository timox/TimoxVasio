# Changelog

## 1.3.4

- Routage appliqué immédiatement : créer, modifier, reconnecter ou supprimer une connexion, ajouter un pont WASAPI ou transférer les connexions d'un processus envoie le changement au moteur, sans brouillon ni bouton **Apply configuration** (les réglages de périphérique et d'horloge restent dans **Audio setup**). La barre d'outils indique en cours, appliqué ou échec ; les changements concurrents sont conservés.
- Après chaque commande de routage, l'interface vérifie dans l'état du moteur que les liens touchés existent et signale un échec sinon. Le **Routing journal** (vue **Logs**) remplace l'historique des migrations et note aussi les commandes sans effet. Le moteur journalise les configurations refusées avant application.
- Client PWAR : adresse IPv4 et port locaux et port distant paramétrables (UDP, 8321 par défaut). Chaque échec de démarrage donne sa cause ; le superviseur écrit le lancement, les messages, les événements et le code de sortie dans le journal du moteur. `GET /api/v1/pwar/client` demande des compteurs frais au client. Une seule boîte de dialogue réunit les quatre champs UDP, l'état, les compteurs et le journal PWAR ; le bloc du client supervisé affiche son état et ses points de terminaison UDP.
- `vasio-probe cadence` relève le `systemTime` du pilote (callbacks `TimeInfo` et relevés `ASIOGetSamplePosition`) et signale `systemtime-backwards` dès qu'il recule (seuil `cadence.maxSystemTimeBackwardSteps`, 0 par défaut). Un hôte qui cumule ces écarts dans sa propre horloge prend un recul pour un rebouclage du minuteur : cpal 0.18.2 horodatait alors chaque buffer des siècles en avance au bout d'une dizaine de minutes avec le pilote Focusrite USB ASIO (RustAudio/cpal#1396, relevé dans SIDbase). Le pilote TimoxVasio tire son `systemTime` de QueryPerformanceCounter et doit passer ; sur un pilote physique, le constat indique quels hôtes il peut casser. Pas encore exécuté sur matériel.
- CI : workflow GitHub Actions manuel **Installeur Windows (manuel)** qui construit le Setup, l'archive du pilote et `SHA256SUMS.txt`, avec numéro de version saisi au lancement (`scripts/set-version.cjs`) et release brouillon en option ([build](docs/BUILD_UNIFIED_PREVIEW.md#build-on-github-actions)).
- Dépôt : suppression de l'instantané autonome `engine/` (ses scripts CMake, sources MIDI et tests utilisés par le build sont déplacés dans `cmake/`, `src/`, `include/` et `tests/`), de `patches/pwar` (déjà appliqué dans `pwar/`), des manifestes d'import, des plans d'agents et des documents obsolètes. README, guide des fonctions et descriptions des threads mis à jour.

[Notes 1.3.4 en français](docs/RELEASE_NOTES_v1.3.4.md)  [English release notes](docs/RELEASE_NOTES_v1.3.4.en.md) · [Comparaison v1.3.23…v1.3.4](https://github.com/timox/TimoxVasio/compare/v1.3.3...v1.3.4)

## 1.3.3

- Pilote ASIO 1.2.8, installé dans `C:\Program Files\Steinberg\VirtualASIO\1.2.8\TimoxVasio.dll`. Le pilote signale chaque changement d'état ASIO (init, createBuffers, start, stop, release) au moteur, qui ne balaie plus les clients toutes les 250 ms. Le Setup retire l'enregistrement et la DLL 1.2.7 d'une installation 1.3 précédente ; une application qui garde l'ancienne DLL ouverte doit être redémarrée.
- Moteur piloté par événements : le contrôleur audio, les ponts WASAPI, l'audio natif et les horloges réagissent aux événements Windows (périphériques, sessions, fin de processus) au lieu de boucles et de reprises temporisées. Les échecs sont signalés tels quels.
- WebSocket : les événements sont poussés à chaque changement, avec abonnement par `?events=`. Nouveaux événements `audio.performance` et `connection.recovery.changed`. La liste des pilotes ASIO suit les changements du registre.
- Interface : l'état, la reprise de connexion et PWAR suivent les événements du moteur ; plus de lecture d'état toutes les 5 s.
- Un client qui crée lui-même son transport, sans passer par le pilote (relais de plug-in), doit publier son état dès la création : c'est ce qui signale le moteur (`Local\VASIO-EngineChange-v9`). Sans ce signal, le moteur ne le voit pas. Les plug-ins Timox SC FX le font à partir de la version 1.2.2.
- `retryInMs`, `retryAttempt` et l'état « retrying » sont retirés.
- Patchbay : chaque plug-in rattaché à une application est une carte RELAI dans une zone translucide qui entoure le bloc de l'application hôte. Le relais n'a pas de bloc propre. IN et OUT sont routés par TimoxVasio ou restent sur la piste de l'hôte, indépendamment (points gris en pointillés, non connectables). Les câbles d'une carte n'ont pas d'étiquette par défaut ; une étiquette donnée dans « Appearance… » s'affiche. Les étiquettes des câbles passent au-dessus des câbles.
- PWAR : le client démarre de nouveau depuis une version installée. Le moteur calculait l'empreinte du client en majuscules et la comparait à l'empreinte figée en minuscules.
- Les plug-ins comparent les versions sans leur suffixe ; un numéro supérieur à 1.3.2 permet d'exiger le rattachement vérifié.
- Intégration de `release/1.3.2` dans `main` : routage de plusieurs clients ASIO de même nom par emplacement (`routingInstance`, `routingProcessStart`, API `application-instances`, routes enregistrées par `slotN`).
- Cohérence des versions : `artifacts.lock.json` (`release.engine.version`) et l'écran À propos indiquent la version du moteur figé (ils indiquaient encore `1.3.0-alpha.2`).
- Journal du moteur : une ligne `info` (composant `clients`) à chaque arrivée ou départ d'un client virtuel, avec le PID, le nom, l'instance et le motif (processus terminé, PID réutilisé, pilote libéré).
- Patchbay : « Remove this block… » dans le menu contextuel des blocs « Process not open » et « Saved profile ».
- API, rattachement d'un plug-in inséré : le client envoie `attachment` avec `kind` (`pluginInsert`), `label` et `transport`. Le processus du plug-in est le parent du client, ou l'ancêtre désigné par `pluginProcess` (facultatif). Le moteur le résout, ainsi que l'hôte (`hostApplication`, parent du processus du plug-in), une seule fois à la publication, et complète leurs noms. Il refuse un processus absent ou un PID réutilisé (`ATTACHMENT_PROCESS_NOT_RUNNING`) et retire le rapport dès que le client, le processus du plug-in ou l'hôte se termine. `pluginFormat` et `latency` sont facultatifs. L'ancienne forme (`hostProcessId`/`hostProcessName`) n'est plus acceptée. Schéma, Swagger (`ClientRoutingReport`, `AttachedProcess`) et `docs/API*.md` à jour.
- Les clients publiés sans `attachment` (SCMixer) restent affichés comme avant.

- Nouvel outil `vasio-bench.exe` (`tools/vasio-bench`) : en une commande, mesure la latence aller-retour réelle à travers une route temporaire, la compare à la latence déclarée par `getLatencies`, et relève la cadence et le jitter des callbacks, la dérive d’horloge, l’intégrité des échantillons, la durée du callback sous charge simulée et les compteurs de performance du moteur. Chaque rapport décrit la machine (processeur, Windows, mode d’alimentation) et la configuration audio (interface, horloge, versions). `--buffers` et `--rates` mesurent plusieurs formats en un lancement, et `vasio-bench summarize` réunit les rapports de plusieurs machines dans un tableau ou un CSV. Le format, la configuration et les profils d’origine sont restaurés à la fin. Pas encore exécuté sur matériel.

[Notes 1.3.3 en français](docs/RELEASE_NOTES_v1.3.3.md) · [English release notes](docs/RELEASE_NOTES_v1.3.3.en.md) · [Comparaison v1.3.2…v1.3.3](https://github.com/timox/TimoxVasio/compare/v1.3.2...v1.3.3)

## 1.3.2

- Routage multi-instance : deux clients ASIO de même nom ont des routes distinctes. Fermer un client conserve l'index des clients encore connectés ; les anciennes routes par nom visent la première instance.
- Un lanceur peut réserver un index logique pour son serveur avec `PUT /api/v1/application-instances` (PID, `routingProcessStart`, index), puis appliquer ses routes aux ports de ce PID.
- Version issue de la branche stable 1.3.1, sans le candidat MIDI ; pilote ASIO 1.2.7.

[Notes 1.3.2 en français](docs/RELEASE_NOTES_v1.3.2.md) · [English release notes](docs/RELEASE_NOTES_v1.3.2.en.md) · [Comparaison v1.3.1…v1.3.2](https://github.com/timox/TimoxVasio/compare/v1.3.1...v1.3.2)

## 1.3.2-alpha.2 — candidat MIDI, non publié

- Installeur alpha avec le pilote ASIO 1.2.7 vérifié, le moteur compilé avec MIDI et son runtime SDK local.
- Le moniteur MIDI affiche les messages décodés, l’heure à la milliseconde et les canaux. L’hexadécimal et le regroupement des répétitions sont des options d’affichage.

## 1.3.2-alpha.1 — candidat MIDI, développement local

- Raccordement du patchbay MIDI existant à l’interface et aux commandes Electron dédiées. L’onglet apparaît quand le moteur annonce la capacité `midiPatchbay` dans l’API 1.1.
- Graphe MIDI aligné sur le système de design du routage audio. Chaque connexion filtre séparément les canaux et les types de messages MIDI 1.0, y compris Clock, Start, Continue, Stop, RPN et NRPN.
- Sélection des endpoints MIDI depuis la barre d’outils, placement automatique en cas d’activité, réorganisation du graphe, profils de vue et personnalisation des blocs et câbles.
- Le build standard conserve MIDI désactivé. La qualification du routage et de l’horloge sur des périphériques réels reste à effectuer.

## 1.3.1

### Interface, routage et mesures

- Interface Atelier avec navigation par icônes, barre d’outils du graphe regroupée, minicarte, thèmes clair et sombre, et nouvelle icône d’application.
- Un bloc par interface ASIO, avec les sorties physiques au-dessus des entrées. Chaque section occupe toute la largeur du bloc.
- **Expand all** ouvre tous les blocs et révèle les ports inutilisés. La flèche du bloc le rouvre sur les ports connectés et le pied du bloc permet d’afficher les autres ports. Les blocs ASIO réunis reprennent les réglages de disposition et de palette enregistrés.
- Tracé **Circuit** à angles arrondis, avec contournement des blocs selon l’espace disponible. Le placement des libellés de câble tient compte des autres libellés et des vu-mètres pour réduire les chevauchements.
- Voyant de callbacks ASIO sur les blocs d’application. Un clic ouvre **Performance → Applications** sur le client concerné, avec les compteurs cumulés et les débits de callbacks et de trames. Les graphiques signalent les interruptions de mesure.
- Boutons de démarrage et d’arrêt du moteur dans l’en-tête. L’arrêt est désactivé tant que des clients ASIO sont connectés.
- Conservation de la session SSL 12 Direct Control lors des changements d’onglet. Contraste corrigé des cartes **À propos** et des états SSL 12.

### Moteur et API 1.1

- Le moteur conserve le plan de récupération des connexions après un changement de pilote et le journal des migrations. L’interface importe une fois les données locales existantes et les retire après confirmation du moteur. L’API `GET` et `PUT /api/v1/connection-recovery` permet de partager ces données entre interfaces et signale les mises à jour concurrentes.
- `GET /api/v1/state` expose les limites d’horloge logicielle, les tailles de tampon proposées, la compatibilité des routes et les échelles de niveau. Les ports publient leur type, leur pilote, leur sens, leur canal et leur paire stéréo, avec leurs identifiants historiques. `routeEndpoints` décrit aussi les ports des routes sauvegardées lorsque leur source ou leur destination est absente.
- Les mesures de performance publient la part du bloc occupée par les callbacks, en complément des durées en nanosecondes. La validation de l’horloge logicielle utilise les mêmes bornes dans le moteur, le stockage et la configuration. L’interface conserve des valeurs de repli pour les anciens moteurs API 1.1.

### Application et maintenance

- La couche cliente partage l’état du moteur, le brouillon de configuration et l’application des changements entre les vues. Les commandes de l’interface passent par des méthodes Electron dédiées. Les requêtes génériques restent disponibles dans la console API. L’arbitrage entre SSL 12 Direct Control et SSL 360° est isolé dans un module Electron.
- Registre de navigation et composants distincts pour le menu du graphe, les blocs, les ports, les câbles et la persistance de la disposition. Les couleurs, les palettes et les dimensions passent par des tokens de thème communs.
- Migration des tests de l’interface vers les rôles et les libellés accessibles. Ajout de vérifications pour les capacités audio, la récupération des routes, l’arbitrage SSL 12 et la projection du contrat OpenAPI sans MIDI. Le sous-arbre moteur autonome est documenté séparément du moteur construit depuis la racine.

### Installation et empaquetage

- Setup et désinstalleur limitent l’arrêt des processus aux chemins des exécutables appartenant à l’installation TimoxVasio ciblée. Le contrôle a lieu avant le remplacement des fichiers lors d’une mise à niveau.
- Les métadonnées de release sont dérivées de la version cible. La vérification du paquet contrôle les révisions et empreintes des composants ainsi que les copies du contrat API. Le pilote ASIO reste en 1.2.7 et le module MIDI est désactivé dans le paquet Windows.

[Notes 1.3.1 en français](docs/RELEASE_NOTES_v1.3.1.md) · [English release notes](docs/RELEASE_NOTES_v1.3.1.en.md)

[Comparaison du code entre v1.3.0 et v1.3.1](https://github.com/timox/TimoxVasio/compare/v1.3.0...v1.3.1)

## 1.3.0

- API moteur 1.1, ponts WASAPI et modules optionnels SSL 12 Direct Control et PWAR.
- Recherche et apparence persistante dans le graphe, avec personnalisation par connexion.
- Générateur de signal depuis le graphe et enregistrement WAV stéréo float32.

[Notes 1.3.0 en français](docs/RELEASE_NOTES_v1.3.0.md) · [English release notes](docs/RELEASE_NOTES_v1.3.0.en.md)

## Versions précédentes

[Notes 1.2.7](docs/RELEASE_NOTES_v1.2.7.md) · [Historique des versions](https://github.com/timox/TimoxVasio/releases)
