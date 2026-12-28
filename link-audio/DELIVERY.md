# Clients Link Audio — transport sans synchronisation des applications

Ces clients constituent une alternative expérimentale à PWAR pour transmettre et recevoir du son sur le LAN. Le protocole est Ableton Link Audio 5 bêta ; ce n'est pas PWAR et les deux transports ne sont pas interopérables. Le participant Link et son temps musical sont nécessaires au protocole audio. Aucun client ne pilote ici le BPM, la phase, le démarrage ou l'arrêt de Mixxx, Traktor, Renoise ou SCMixer. Aucune analyse de morceau, grille rythmique ni étirement temporel n'est ajouté.

## Livrables de la PR

Dans Actions, ouvrir **Link Audio clients (transport only)** pour le SHA de la PR et télécharger les deux artefacts `Timox-Link-linux-SHA` et `Timox-Link-windows-SHA`. Ils contiennent les empreintes SHA-256 et la révision source. Aucun tag ni release n'est créé. Les versions de l'application et du pilote restent celles de `main` ; le SHA de l'artefact distingue ce build expérimental d'une release portant le même numéro.

Le workflow manuel habituel **Installeur Windows et paquets Linux (manuel)** propose aussi l'option **Ajouter le client Link Audio pour Linux/PipeWire**. Cocher cette option, puis décocher le mode aperçu pour construire. Il réutilise le même job Linux au SHA fixé par le plan et ajoute le paquet, les sources et leur provenance à ses livrables et à son fichier SHA256SUMS. Il ne lance pas un second build Windows : le Setup habituel contient déjà le compagnon Link lorsque les PR de base sont intégrées. Le choix de créer une release en brouillon reste celui du workflow existant ; cette PR ne le déclenche pas.

- **Linux amd64** : paquet `timox-link_*.deb`, construit sur Debian 13, installation et suppression vérifiées aussi sur Ubuntu 26.04. L'installation du paquet ne démarre pas le relais. Il expose ses ports PipeWire dans la session de l'utilisateur, sans modifier la fréquence, le quantum ou les liaisons existantes.
- **Windows x64** : Setup TimoxVasio reconstruit avec son moteur et son compagnon MIDI, qui héberge les ports Link Audio. Ce n'est pas un exécutable autonome remplaçant le moteur. Choisir le module MIDI optionnel et utiliser Windows MIDI Services. Le runtime Microsoft Visual C++ x64 doit être installé ; ce workflow ne l'ajoute pas au Setup. Le script de packaging existant vérifie la provenance du moteur et du pilote intégrés ; le pilote ASIO épinglé est conservé.
- **Sources correspondantes** : archive dans l'artefact Linux, incluant le SDK Ableton au commit de `cmake/MidiLink.cmake`, ses licences, son sous-module Asio et les métadonnées Git nécessaires aux contrôles de version existants. La CI construit le paquet uniquement depuis cette archive extraite, sans second chemin de compilation. Après extraction : `LINK="$PWD/link-sdk" make -C link-audio`. Pour le packaging Windows, utiliser le clone Git au SHA indiqué et `scripts/build-unified-preview.ps1 -Package -UsePinnedDriver` sur l'environnement Windows décrit dans le workflow.

Les jobs d'installation ne prouvent pas le passage de PCM : ils vérifient le paquet livré, ses dépendances et la CLI. Les mesures d'un ancien binaire ne qualifient pas automatiquement le nouveau SHA. La CI construit le Setup et exécute ses contrôles de provenance, mais ne prouve pas une installation interactive Windows ni une liaison audio matérielle.

## Utiliser le transport

Sous Linux : `sudo apt install ./timox-link_*.deb`, puis, sans sudo, `timox-link linux start Linux`. Dans un autre terminal, `timox-link linux list` donne les annonces avec leurs identifiants. `timox-link linux publish Mix 2 --share-session` crée une entrée PipeWire stéréo à relier explicitement à la sortie de l'application. `timox-link linux subscribe ID 2 80` crée une sortie PipeWire à relier à la destination ; remplacer ID par l'identifiant effectivement observé. Le décalage 80 ms est une valeur d'essai, pas une latence mesurée. Voir [README.md](README.md) dans les sources pour les commandes `pw-link` et le retrait des branches.

Sous Windows, activer le participant **Standalone Link**, ouvrir ses ports stéréo, puis câbler les entrées/sorties du compagnon dans Routing. Publier l'entrée choisie ou s'abonner à l'identifiant distant dans la page Link. Standalone désigne ici le propriétaire du participant, pas une synchronisation musicale de l'application source. Voir [WINDOWS.md](WINDOWS.md) dans les sources. Aucune application Linux n'a besoin d'un support Link natif pour fournir du PCM à PipeWire. La disponibilité de l'application sur Linux et sa compatibilité PipeWire restent à vérifier séparément.

Format actuel : 48 kHz, PCM16 sur Link, F32 local, mono ou stéréo sous Linux, stéréo sous Windows. Une émission et une réception indépendantes par instance. Utiliser un LAN de confiance : noms et identifiants de canal ne sont pas des identités authentifiées. Une publication rend son audio accessible aux abonnés de la session.

## Pertes et limites

Les trous temporels sont rendus silencieux, les données périmées sont écartées et les données suivantes continuent à être traitées. Les compteurs existants restent distincts : `missingSequences` (séquences, pas trames), `lateFrames`, `rejectedBlocks`, `silencedFrames`. Leur somme n'est pas un taux de perte réseau. Aucun seuil de récurrence ni arrêt fondé sur ces compteurs n'est ajouté. Un retrait de canal, un format incompatible ou une horloge locale arrêtée reste un défaut distinct exigeant une nouvelle demande explicite.

Cette livraison réutilise `Receive::ingest/process`, `Send::process`, le relais PipeWire et `LinkPorts` des PR #170 et #171. Les contrats et commits amont sont dans [REFERENCES.md](REFERENCES.md). Aucun DSP ni protocole n'est réimplémenté. L'analyse et le calage rythmique d'un lecteur SCMixer sont hors périmètre.

Les revues des PR de base et [QUALIFICATION.md](QUALIFICATION.md) distinguent les corrections de code, les contrôles CI et les mesures audio réelles. Un succès de compilation ne prouve ni continuité matérielle, ni compensation de dérive, ni latence physique, ni parité avec PWAR. Vérifier les réserves ouvertes sur les révisions choisies avant de déployer.
