# TimoxVasio

**Français** · [English](README.en.md)

**TimoxVasio est un logiciel libre de virtualisation et de routage des flux audio sous Windows.**

Il unifie les environnements ASIO et WASAPI au sein d’un même graphe de routage, avec une gestion individuelle des canaux et une faible latence additionnelle.

Grâce à son pilote ASIO virtuel, plusieurs applications peuvent partager une même interface audio et échanger leurs flux sonores en temps réel.

Son architecture modulaire permet également de contrôler le routage par API et de transporter le son sur le réseau, notamment vers PipeWire sous Linux.

[**Télécharger TimoxVasio 1.17.2 pour Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.17.2/TimoxVasio-1.17.2-Setup.exe) · [Installation](#installation) · [Guide illustré](docs/guide-illustre.md) · [Limites](#limites-connues)

**Linux amd64** · [Configurer APT](https://timox.github.io/apt/#stable) · [Recevoir le son dans PipeWire](docs/FONCTIONS.md#avec-pipewire-sous-linux) · [Piloter le moteur depuis Linux](sdk/client/README.md#linux)

## Fonctionnalités principales

- **ASIO multiclient** pour partager une interface entre plusieurs applications.
- **Ponts ASIO et WASAPI** pour relier les deux environnements audio.
- **Routage et mixage canal par canal** pour créer des mixages distincts.
- **Capture audio par application** pour isoler le son d’un logiciel.
- **[Routage MIDI](docs/MIDI_PATCHBAY.md)** entre applications et périphériques.
- **[Link Audio](docs/FONCTIONS.md#link-audio)** pour envoyer et recevoir le son à la cadence de chaque sortie. [Schéma interactif des horloges et des latences](docs/horloges.html).
- **Transport audio en réseau** avec [PWAR et PipeWire sous Linux](docs/FONCTIONS.md#avec-pipewire-sous-linux).
- **[API de contrôle](docs/API_QUICKSTART.md) et [SDK C++](sdk/client/README.md)** pour automatiser le routage.
- **[Administration à distance par navigateur](docs/FONCTIONS.md#accès-distant)**, désactivée par défaut.

## Usage

Exemples de routages interapplicatifs

![TimoxVasio](docs/images/timoxvasio-exemple-complet-fr.svg)

![Graphe de routage de TimoxVasio avec le serveur audio scsynth.exe utilisé par SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Guide illustré](docs/guide-illustre.md) · [Toutes les fonctions](docs/FONCTIONS.md)

## Routage des canaux sonores

Sous Windows, les logiciels passent par ASIO ou par WASAPI, et ces deux mondes ne communiquent pas entre eux. Sous Linux, PipeWire réunit tout dans un même graphe. TimoxVasio apporte ce principe à Windows : une surcouche reçoit le son des applications, le route, puis le confie aux périphériques.

![Schéma du trajet du son : les colonnes ASIO et WASAPI de Windows traversent la surcouche TimoxVasio, reliée par le réseau à PipeWire sous Linux](docs/images/timoxvasio-circulation-fr.svg)

| Composant | Rôle |
|---|---|
| **Moteur audio** | Assure le routage, le mixage et la gestion des périphériques. |
| **Pilote ASIO virtuel** | Permet à plusieurs applications de partager une interface audio. |
| **Carte son virtuelle** (option) | Ajoute des haut-parleurs et un microphone TimoxVasio dans Windows. |
| **PWAR** (option, alpha) | Transporte le son sur le réseau entre deux PC Windows ou entre Windows et PipeWire sous Linux. |
| **Interface, TimoxConsole, API et SDK** | Permettent de piloter le moteur et d’automatiser le routage. |

D’autres options gèrent le [MIDI](docs/MIDI_PATCHBAY.md) et les réglages d’une [SSL 12](docs/MODULES.md).

Pour aller plus loin : [architecture](docs/ARCHITECTURE.md) · [fonctionnement interne et état du code](docs/IMPLEMENTATION.md) · [ASIO et WASAPI](docs/ASIO_WASAPI_GUIDE.md) · [modules](docs/MODULES.md)

## Motivations

Pour d'obscures raisons, je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. **JACK** était instable sur ma configuration, **ReaRoute** oblige à laisser Reaper ouvert, et les outils **VB-Audio** ne me donnaient pas d’API de routage. J’ai donc écrit un pilote que chaque application voit comme un périphérique ASIO classique, et un moteur dont je pilote les routes par API. Le modèle de routage s’inspire de [PipeWire](https://pipewire.org/) sous Linux.

## Projets associés

![Écosystème TimoxVasio : SC-DSP alimente SC-VST et SCMixer, SCMixer-Builder compile une application autonome, TimoxVasio relie les logiciels, la carte son, Windows et Linux](docs/images/timoxvasio-ecosysteme-fr.svg)

| Besoin | Projet | Prérequis |
|---|---|---|
| Mixer plusieurs applications et traiter leurs pistes | [SCMixer](https://github.com/timox/SCMixer) · [0.2.49 Windows](https://github.com/timox/SCMixer/releases/tag/v0.2.49-windows) · [0.2.44 Linux](https://github.com/timox/SCMixer/releases/tag/v0.2.44-windows-linux) | Node.js ≥ 22. SuperCollider inclus sous Windows. TimoxVasio ≥ 1.3.5 pour le routage entre applications. |
| Traiter une piste dans un hôte VST3 | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.7](https://github.com/timox/SC-VST/releases/tag/v1.2.7) | Fonctionne sans TimoxVasio. |
| Relier un insert VST3 à d’autres applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.7](https://github.com/timox/SC-VST/releases/tag/v1.2.7) | TimoxVasio ≥ 1.3.5. |
| Consulter les effets partagés par SCMixer et SC-VST | [SC-DSP](https://github.com/timox/SC-DSP) · [dictionnaire](https://timox.github.io/sc-dsp/) | Déjà intégré aux deux logiciels. |
| Compiler un modèle SCMixer en application Windows autonome (expérimental) | [SCMixer-Builder](https://github.com/timox/SCMixer-Builder) | Compte GitHub avec Actions. |

Les deux effets SC-VST demandent **SuperCollider 3.14.1 x64** installé séparément.

## Installation

Windows 10 ou 11 x64, avec des logiciels ASIO 64 bits. Un assistant aide à choisir la sortie au premier lancement. [Guide d’installation](docs/INSTALL.md) · [Version 1.17.2 et empreintes](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) · [Changelog](CHANGELOG.md)

## Limites connues

- Une sortie physique reste nécessaire pour écouter le mix. La carte son virtuelle facultative relie les logiciels Windows au graphe.
- Après la relance d’une application, réappliquez le profil.
- Une seule fréquence et une seule taille de tampon pour tout le graphe, imposées par la sortie principale. Les clients ASIO doivent respecter ce format.
- Essais matériels sur la **SSL 12** uniquement, avec Ableton Live, Renoise et Mixxx. [Mesures de latence sur SSL 12 à 48 kHz](https://timox.github.io/timoxvasio/latency/fr.html), [protocole et kit Windows](docs/ssl12-rtl/).
- Binaires non signés : SmartScreen peut avertir.

## API et SDK

Pour automatiser le routage ou écrire un logiciel qui échange du son avec TimoxVasio. [API](docs/API_QUICKSTART.md) · [SDK C++](sdk/client/README.md) · [TimoxConsole](examples/sdk-console/README.md)

## Compiler à partir des sources

[Compilation sous Windows](docs/COMPILATION.md) · [Pilote ASIO](docs/BUILD_DRIVERS.md) · [Build de l’installateur](docs/BUILD_UNIFIED_PREVIEW.md)

## Contribuer

Les **essais sur d’autres interfaces audio** sont les plus utiles. [Ouvrez un ticket](https://github.com/timox/TimoxVasio/issues/new), même si tout fonctionne, en précisant le modèle de l’interface et la version de son pilote ASIO, la fréquence et la taille de tampon, et les applications connectées. Rapports de bugs et idées de routage sont aussi bienvenus.

## Licence

Code original sous GPL-3.0-only. Le SDK ASIO et les dépendances tierces gardent leurs licences. [Détails](docs/LICENSING.md).
