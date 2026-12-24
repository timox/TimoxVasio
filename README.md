# TimoxVasio

**Français** · [English](README.en.md)

**TimoxVasio fait passer le son d’un logiciel à un autre sous Windows.**

![Le son de Firefox, de Renoise et de Mixxx arrive par TimoxVasio sur trois pistes séparées d’Ableton Live, puis le mix de Live repart vers la carte son et les enceintes](docs/images/timoxvasio-usage-fr.svg)

[**Télécharger TimoxVasio 1.16.4 pour Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Installation](#installation) · [Guide illustré](docs/guide-illustre.md) · [Limites](#limites-connues)

**Linux amd64** · [Configurer APT, canal unstable](https://timox.github.io/apt/#unstable) · [Recevoir le son dans PipeWire](docs/FONCTIONS.md#avec-pipewire-sous-linux) · [Piloter le moteur depuis Linux](sdk/client/README.md#linux)

## Usage

Une carte son n’accepte souvent qu’un logiciel ASIO à la fois, et Windows n’offre pas de moyen simple d’envoyer le son d’un logiciel dans un autre. TimoxVasio lève ces deux limites.

- **Jouer avec deux logiciels** : Mixxx et Renoise ouvrent chacun le pilote virtuel, et le moteur mélange leurs sorties vers les mêmes enceintes.
- **Sampler ce qui passe dans le navigateur** : la capture de Firefox alimente une piste d’Ableton Live.
- **Diffuser son set** : le mix part dans le microphone virtuel que reçoit OBS.
- **Composer sans carte son** : Renoise joue dans le casque du portable, par la sortie Windows.
- **Jouer à deux ordinateurs** : PWAR amène le son d’un PC sous Linux dans le mix du PC Windows, par le réseau.

![Graphe de routage de TimoxVasio avec le serveur audio scsynth.exe utilisé par SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Guide illustré](docs/guide-illustre.md) · [Toutes les fonctions](docs/FONCTIONS.md)

## Exemple complet

![Sur le PC Windows, TimoxVasio relie Firefox, Renoise, Mixxx, Ableton Live, SCMixer, un synthé et la carte son. Sur le PC Linux, le relais PWAR donne le mix à PipeWire, qui le passe à la version Linux de SCMixer](docs/images/timoxvasio-exemple-complet-fr.svg)

- Le son de Firefox est une copie. Firefox continue de jouer dans Windows : si Live renvoie sa piste vers les mêmes enceintes, vous l’entendez en double.
- Dans Live, chaque piste doit sortir sur ses propres canaux. Sinon, SCMixer reçoit un son déjà mélangé.
- Le [MIDI](docs/MIDI_PATCHBAY.md) et PWAR (alpha) sont des options de l’installateur.

**Ce qui fonctionne sous Linux**

| Composant | Windows | Linux |
|---|---|---|
| Moteur, pilote ASIO, interface, MIDI | Oui | Non. PipeWire relie les logiciels. |
| PWAR | Module en option | Relais pour PipeWire, paquet `timoxvasio-pwar`, canal unstable |
| TimoxConsole et SDK C++ | Commande ; le SDK échange aussi du son | Commande seule, par un tunnel SSH vers le PC Windows, paquet `timoxvasio-sdk`, canal unstable |
| SCMixer | Installeur | Version PipeWire expérimentale, paquet `scmixer`, canal stable |

[Installer ces paquets avec APT](https://timox.github.io/apt/)

## Routage des canaux sonores

Sous Windows, les logiciels passent par ASIO ou par WASAPI, et ces deux mondes ne communiquent pas entre eux. Sous Linux, PipeWire réunit tout dans un même graphe. TimoxVasio apporte ce principe à Windows : une surcouche reçoit le son des applications, le route, puis le confie aux périphériques.

![Schéma du trajet du son : les colonnes ASIO et WASAPI de Windows traversent la surcouche TimoxVasio, reliée par le réseau à PipeWire sous Linux](docs/images/timoxvasio-circulation-fr.svg)

| Architecture
|---|---|
| **Moteur** | Relie les entrées aux sorties. Lui seul ouvre la carte son et les périphériques Windows choisis. |
| **Pilote virtuel** | Apparaît comme une carte ASIO nommée **TimoxVasio** dans vos applications. |
| **Carte son virtuelle** (option) | Ajoute des haut-parleurs et un microphone TimoxVasio dans Windows. |
| **PWAR** (option, alpha) | Échange du son par le réseau avec un autre PC Windows ou avec PipeWire sous Linux. |
| **Interface, TimoxConsole, API** | Commandent le moteur. Le son ne passe pas par elles. |

D’autres options gèrent le [MIDI](docs/MIDI_PATCHBAY.md) et les réglages d’une [SSL 12](docs/MODULES.md).

Pour aller plus loin : [architecture](docs/ARCHITECTURE.md) · [fonctionnement interne et état du code](docs/IMPLEMENTATION.md) · [ASIO et WASAPI](docs/ASIO_WASAPI_GUIDE.md) · [modules](docs/MODULES.md)

## Motivations

Pour d'obscures raisons, je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. **JACK** était instable sur ma configuration, **ReaRoute** oblige à laisser Reaper ouvert, et les outils **VB-Audio** ne me donnaient pas d’API de routage. J’ai donc écrit un pilote que chaque application voit comme un périphérique ASIO classique, et un moteur dont je pilote les routes par API. Le modèle de routage s’inspire de [PipeWire](https://pipewire.org/) sous Linux.

## Projets associés

| Besoin | Projet | Prérequis |
|---|---|---|
| Mixer plusieurs applications et traiter leurs pistes | [SCMixer](https://github.com/timox/SCMixer) · [0.2.44](https://github.com/timox/SCMixer/releases/tag/v0.2.44-windows-linux) | Windows : TimoxVasio ≥ 1.3.5 pour relier les applications, Node.js ≥ 22, SuperCollider inclus. [Linux](https://github.com/timox/SCMixer/blob/main/installer/linux/README.md) : PipeWire, sans TimoxVasio, Debian 13 ou Ubuntu 26.04. |
| Traiter une piste dans un hôte VST3 | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Fonctionne sans TimoxVasio. |
| Relier un insert VST3 à d’autres applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5. |

Les deux effets SC-VST demandent **SuperCollider 3.14.1 x64** installé séparément.

## Installation

Windows 10 ou 11 x64, avec des logiciels ASIO 64 bits. Un assistant aide à choisir la sortie au premier lancement. [Guide d’installation](docs/INSTALL.md) · [Version 1.16.4 et empreintes](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4) · [Changelog](CHANGELOG.md)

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
