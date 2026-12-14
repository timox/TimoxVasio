# Modules facultatifs de TimoxVasio

Le cœur installe le pilote ASIO, le moteur audio et l’interface de contrôle. Il doit démarrer, conserver ses routes et traiter l’audio avec les trois modules absents. SSL 12 sert de référence pour le cycle de vie des modules.

## Installation et mise à niveau

- Chaque module a sa propre option dans l’installeur. Elle est décochée sur une installation neuve.
- Avant de remplacer une ancienne installation, détecter les modules présents dans le dossier d’installation enregistré. Proposer de les conserver. Décocher un module retire ses fichiers et ses points de démarrage, tout en conservant ses préférences locales. Pour PWAR, la détection inclut le client livré systématiquement par les premières alphas.
- Le paquet identifie pour chaque module livré sa version, sa révision source et l’empreinte SHA‑256 de sa charge utile. Vérifier les fichiers réellement installés dans chaque combinaison testée.

## Exécution

- Un module possède son processus et ses dépendances spécifiques. Le cœur peut exposer des données ou superviser le processus par un contrat local versionné. Le pilote ASIO et le moteur audio demeurent utilisables si le module est absent, arrêté, incompatible ou en échec.
- Distinguer quatre états dans l’interface et les diagnostics : absent, installé et arrêté, actif, indisponible avec une cause. Autoriser les commandes uniquement quand le module et le contrat requis sont disponibles. La désactivation arrête l’activité du module. Elle ne modifie ni les périphériques ni les routes du cœur.
- Le chargement, les appels de contrôle et les échanges entre processus se déroulent hors du callback audio. Ne lancer que les binaires attendus et vérifiés de l’installation. Une version installée ne cherche pas un exécutable de développement en cas d’absence.

## Application par module

**SSL 12.** Le compagnon `TimoxSsl12Module.exe` conserve son API locale et la communication D2XX. Le démarrage de son processus et l’activation du contrôle direct restent deux opérations distinctes. L’exclusivité entre le contrôle direct et SSL 360° reste en vigueur.

**PWAR.** Chaque module assure les rôles de client et de serveur. Pour [relier deux PC Windows](FONCTIONS.md#pwar-entre-deux-pc-windows), saisir sur chacun l’adresse de l’autre. Un relais PipeWire sous Linux peut également servir de correspondant. Réutiliser `PwarAsioClient.exe` et son protocole de contrôle local v1. Le moteur peut superviser le client. Le flux part sur demande explicite. L’option d’installation détermine si le client est disponible, et le module conserve son propre numéro de version. [Contrat de contrôle PWAR](../pwar/client/CONTROL.md).

**MIDI.** Cibler un compagnon distinct qui possède les ports, le routage MIDI et l’accès à Windows MIDI Services. Le moteur reste la référence audio et publie vers le compagnon des ancres d’horloge locales et versionnées. Le contrat porte la position en échantillons, le taux, l’instant monotone commun, la génération et l’état de l’horloge. Le compagnon refuse de produire une horloge ou des événements annoncés comme synchronisés quand les ancres manquent, sont périmées ou changent de génération. Le MIDI reste exclu des paquets qui ne disposent pas de ce contrat et de sa validation.

Le moteur associe chaque ancre au QPC du début du callback ASIO ou à l’échéance planifiée de l’horloge logicielle. La transmission locale se fait hors du callback. Elle identifie la session, la source et la génération de l’horloge et précise les unités QPC. Le compagnon calcule la correspondance échantillons–QPC. Le test doit démontrer qu’après la perte du moteur, les ticks générés cessent dès la fin des événements déjà planifiés et qu’une nouvelle génération repart sans réutiliser les anciens horodatages.

Pour le développement, le patchbay existant sert de banc de qualification lorsqu’il est compilé avec `TIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON` et les métadonnées SDK exigées par CMake. L’interface l’affiche si le moteur annonce `capabilities.midiPatchbay` dans `GET /api/v1/state`. Le build standard reste sans MIDI. La séparation en compagnon et la qualification des ancres précèdent son intégration à Setup. [Patchbay et prérequis](MIDI_PATCHBAY.md)

Le lanceur de développement [start-midi-preview.ps1](../gui/scripts/start-midi-preview.ps1) utilise le moteur MIDI construit dans `build/midi-132/Release` et l’interface compilée dans `gui/build`. Il vérifie l’empreinte du moteur et utilise un profil de test. L’option `-PrepareOnly` vérifie les fichiers et extrait Electron depuis le cache sans démarrer le moteur. Le lancement s’interrompt si un autre moteur occupe déjà la session.

## Validation et publication

Vérifier une installation neuve, la conservation et le retrait en mise à niveau, le redémarrage avec les préférences conservées et les scénarios d’absence ou d’échec de chaque module. Qualifier séparément le contrôle matériel SSL 12, la continuité audio PWAR et la synchronisation MIDI avec l’horloge audio. Une préversion peut livrer des modules expérimentaux si les limites observées sont indiquées.

La qualification décrit séparément le cœur et chaque module livré. En 1.3.0, l’absence du compagnon MIDI et de Windows MIDI Services dans le moteur est déclarée dans les métadonnées du paquet. Le canal de publication du cœur est indépendant de cette capacité et de la qualification de chaque module.

Le suffixe `-alpha.N` identifie une version de build. Sur GitHub Releases, l’option **Pre-release** identifie sa publication comme préversion. Construire un installeur alpha ne crée ni tag ni release GitHub. [Documentation GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

## Sources et provenance

- **SSL 12.** Le protocole public et les captures de Douze sont publiés sous CC0 1.0. Le code de Douze est sous AGPL-3.0-or-later. Le fichier `include/ssl12_protocol.h` cite `tools/sslctl.py` comme source d’adaptation. L’inventaire de publication doit distinguer les faits du protocole et les éventuels éléments de code adaptés, avec leur provenance et leurs avis de licence. [Projet Douze](https://github.com/xenicle/douze) · [Protocole SSL 12](https://github.com/xenicle/douze/blob/main/PROTOCOL.md) · [Avis de licence Douze](https://github.com/xenicle/douze/blob/main/COPYING.md).
- **PWAR.** L’amont est PipeWire ASIO Relay de `ripxorip`. Les sources de `pwar/` partent du commit amont `ed5b07c44c7635d006422d646d56368600504b3f` ; les modifications de Timox sont dans [`pwar/patches`](../pwar/patches). Conserver les avis et les licences qui accompagnent les sources. [Projet PWAR](https://github.com/ripxorip/PWAR) · [Licence importée](../pwar/LICENSE).
- **MIDI.** Le service et le SDK Windows MIDI Services viennent de Microsoft. Documenter la version effectivement requise quand le compagnon sera livré. [Projet Windows MIDI Services](https://github.com/microsoft/MIDI).
