# Clients Link Audio — transport sans synchronisation des applications

Ces clients constituent une alternative expérimentale à PWAR pour transmettre et recevoir du son sur le LAN. Le protocole est Ableton Link Audio 5 bêta ; ce n'est pas PWAR et les deux transports ne sont pas interopérables. Le participant Link et son temps musical sont nécessaires au protocole audio. Aucun client ne pilote ici le BPM, la phase, le démarrage ou l'arrêt de Mixxx, Traktor, Renoise ou SCMixer. Aucune analyse de morceau, grille rythmique ni étirement temporel n'est ajouté.

## Livrables de la PR

Dans Actions, ouvrir **Link Audio clients (transport only)** pour le SHA de la PR et télécharger les deux artefacts `Timox-Link-linux-SHA` et `Timox-Link-windows-SHA`. Ils contiennent les empreintes SHA-256 et la révision source. Aucun tag ni release n'est créé. Les versions de l'application et du pilote restent celles de `main` ; le SHA de l'artefact distingue ce build expérimental d'une release portant le même numéro.

Le workflow manuel habituel **Installeur Windows et paquets Linux (manuel)** propose **Link Audio : ZIP Windows et .deb Linux/PipeWire**, avec les choix automatique/régénérer/reprendre. La version Link X.Y.Z est commune aux deux plateformes ; vide, le champ propose un correctif après modification du code publié. Le plan fixe les versions avant les builds et rassemble paquets, sources, provenance et SHA256SUMS. Un paquet repris conserve les fichiers de sa release. Décocher le mode aperçu pour construire. La création éventuelle du brouillon reste un choix du formulaire.

- **Linux amd64** : paquet `timox-link_*.deb`, construit sur Debian 13, installation et suppression vérifiées aussi sur Ubuntu 26.04. L'installation du paquet ne démarre pas le relais. Il expose ses ports PipeWire dans la session de l'utilisateur, sans modifier la fréquence, le quantum ou les liaisons existantes.
- **Windows x64** : ZIP versionné `Timox-Link-X.Y.Z-win-x64.zip`, avec `TimoxLinkClient.exe`, licences et provenance. Client externe au moteur TimoxVasio, sans module MIDI ni Windows MIDI Services. Il ne remplace ni n’installe le moteur ou son pilote. Le runtime MSVC est statique. Le compagnon MIDI intégré reste disponible dans le Setup habituel.
- **Sources correspondantes** : archive dans l'artefact Linux, incluant le SDK Ableton au commit de `cmake/MidiLink.cmake`, ses licences, son sous-module Asio et les métadonnées Git nécessaires aux contrôles de version existants. La CI construit le paquet uniquement depuis cette archive extraite, sans second chemin de compilation. Après extraction : `LINK="$PWD/link-sdk" make -C link-audio`. Pour construire le client Windows, voir [WINDOWS-CLIENT.md](WINDOWS-CLIENT.md).

Les jobs d’installation ne prouvent pas le passage de PCM : ils vérifient le paquet livré, ses dépendances et la CLI. La CI Windows vérifie le cycle SDK simulé et la provenance du ZIP extrait ; elle ne prouve pas une liaison audio matérielle.

## Utiliser le transport

Sous Linux : installer le `.deb`, puis, sans sudo, ouvrir `timox-link`. Dans la même console `timox-link>`, saisir `start linux "Linux"`, puis `status` et `list`. Pour émettre : `publish "Mix" 2 --share-session` ; pour recevoir : `subscribe ID 2 160`, avec l'identifiant réellement annoncé par `list`. Relier les ports dans le graphe PipeWire. `unsubscribe` coupe notre réception, `unpublish` retire notre émission et `quit` quitte Link sans arrêter les autres participants. L'aide `help` et **`man timox-link`**, inclus dans le paquet, expliquent le parcours, les réglages et les erreurs. Les commandes directes restent disponibles ; les scripts/services doivent demander `--json INSTANCE COMMANDE` explicitement. Les marges indiquées sont des exemples, pas des latences mesurées.

Sous Windows, ouvrir `TimoxLinkClient.exe`, puis saisir `start 256 "Windows"` avec la taille de bloc réelle du moteur. `status`, `list`, `publish "Mix" --share-session` et `subscribe ID 160` contrôlent les branches dans cette même console, en texte lisible. Câbler les entrées/sorties dans Routing. Le lancement direct avec `--frames` et `--name` reste disponible ; Electron conserve son protocole `--managed`. Voir [WINDOWS-CLIENT.md](WINDOWS-CLIENT.md). Le ZIP contient aussi `man/man1/timox-link.1` ; son routage PipeWire concerne Linux.

Link découvre automatiquement les participants sur le réseau local. Il n'y a pas ici de catalogue de sessions nommées à sélectionner ou à fermer à distance. `status` compte les pairs ; `list` énumère uniquement les canaux audio annoncés. Rejoindre ne démarre pas un morceau et quitter ne ferme pas la participation des autres. Voir le contrat du SDK dans [REFERENCES.md](REFERENCES.md).

Format actuel : 48 kHz, PCM16 sur Link, F32 local, mono ou stéréo sous Linux, stéréo sous Windows. Une émission et une réception indépendantes par instance. Utiliser un LAN de confiance : noms et identifiants de canal ne sont pas des identités authentifiées. Une publication rend son audio accessible aux abonnés de la session.

## Pertes et limites

Les trous temporels sont rendus silencieux, les données périmées sont écartées et les données suivantes continuent à être traitées. Les compteurs existants restent distincts : `missingSequences` (séquences, pas trames), `lateFrames`, `rejectedBlocks`, `silencedFrames`. Leur somme n'est pas un taux de perte réseau. Aucun seuil de récurrence ni arrêt fondé sur ces compteurs n'est ajouté. Un retrait de canal, un format incompatible ou une horloge locale arrêtée reste un défaut distinct exigeant une nouvelle demande explicite.

Cette livraison réutilise `Receive::ingest/process`, `Send::process`, le relais PipeWire et `LinkPorts` des PR #170 et #171. Les contrats et commits amont sont dans [REFERENCES.md](REFERENCES.md). Aucun DSP ni protocole n'est réimplémenté. L'analyse et le calage rythmique d'un lecteur SCMixer sont hors périmètre.

Les revues des PR de base et [QUALIFICATION.md](QUALIFICATION.md) distinguent les corrections de code, les contrôles CI et les mesures audio réelles. Un succès de compilation ne prouve ni continuité matérielle, ni compensation de dérive, ni latence physique, ni parité avec PWAR. Vérifier les réserves ouvertes sur les révisions choisies avant de déployer.
