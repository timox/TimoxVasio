# TimoxVasio

**Français** · [English](README.en.md)

**TimoxVasio relie vos logiciels audio entre eux et à vos périphériques sous Windows, comme avec des câbles, qu’ils passent par ASIO ou par WASAPI.**

[**Télécharger TimoxVasio 1.16.4 pour Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Installation](#installation) · [Guide illustré](docs/guide-illustre.md) · [Limites](#limites-connues)

## Comment le son circule

Sous Windows, les logiciels passent par ASIO ou par WASAPI, et ces deux mondes ne communiquent pas entre eux. Sous Linux, PipeWire réunit tout dans un même graphe. TimoxVasio apporte ce principe à Windows : une surcouche reçoit le son des applications, le route, puis le confie aux périphériques.

![Schéma du trajet du son : les colonnes ASIO et WASAPI de Windows traversent la surcouche TimoxVasio, reliée par le réseau à PipeWire sous Linux](docs/images/timoxvasio-circulation-fr.svg)

| Composant | Ce qu’il fait |
|---|---|
| **Moteur** | Relie les entrées aux sorties. Lui seul ouvre la carte son et les périphériques Windows choisis. |
| **Pilote virtuel** | Apparaît comme une carte ASIO nommée **TimoxVasio** dans vos applications. |
| **Carte son virtuelle** (option) | Ajoute des haut-parleurs et un microphone TimoxVasio dans Windows. |
| **PWAR** (option, alpha) | Échange du son par le réseau avec un autre PC Windows ou avec PipeWire sous Linux. |
| **Interface, TimoxConsole, API** | Commandent le moteur. Le son ne passe pas par elles. |

D’autres options gèrent le [MIDI](docs/MIDI_PATCHBAY.md) et les réglages d’une [SSL 12](docs/MODULES.md).

Pour aller plus loin : [architecture](docs/ARCHITECTURE.md) · [fonctionnement interne et état du code](docs/IMPLEMENTATION.md) · [ASIO et WASAPI](docs/ASIO_WASAPI_GUIDE.md) · [modules](docs/MODULES.md)

## Usages

- **Plusieurs applications ASIO en même temps**, chacune avec ses propres canaux (jusqu’à 256 entrées et 256 sorties), même si la carte n’a que deux prises.
- **Brancher les applications entre elles** : la sortie de Renoise vers une entrée de SuperCollider, par exemple.
- **Utiliser une sortie Windows ordinaire** (casque, haut-parleurs) comme sortie principale, sans pilote ASIO du fabricant. Un micro ou le son d’une application Windows (Firefox…) peut aussi entrer dans le graphe : ce sont les **ponts WASAPI**.
- **Enregistrer le mix dans OBS** ou écouter une application Windows dans votre casque, avec la [carte son virtuelle](docs/FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct).
- **Contrôler un câble en dix secondes** avec **Analysis → Signal quality**. [Mode d’emploi](docs/FONCTIONS.md#vérifier-un-câble-avec-signal-quality).
- **Suivre une conversation MIDI** entre plusieurs ports et l’enregistrer. [Moniteurs et filtres](docs/MIDI_PATCHBAY.md#conversations-et-filtres).
- **Enregistrer un câblage** comme profil et le réappliquer.

Exemple : je veux traiter Mixxx et Renoise dans SuperCollider, chacun sur ses canaux. Les trois applications choisissent **TimoxVasio** comme périphérique ASIO. Le moteur ouvre la SSL 12. Dans l’interface, je relie Mixxx aux entrées 1-2 de SuperCollider, Renoise aux entrées 3-4, et les sorties de SuperCollider à la carte.

```mermaid
flowchart LR
    X["Mixxx"] -->|1-2| SC["SuperCollider"]
    R["Renoise"] -->|3-4| SC
    SC --> C["SSL 12"]
```

![Graphe de routage de TimoxVasio avec le serveur audio scsynth.exe utilisé par SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

[Guide des fonctions](docs/FONCTIONS.md) · [Guide illustré](docs/guide-illustre.md)

## Origine du projet

Je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. **JACK** était instable sur ma configuration, **ReaRoute** oblige à laisser Reaper ouvert, et les outils **VB-Audio** ne me donnaient pas d’API de routage. J’ai donc écrit un pilote que chaque application voit comme un périphérique ASIO classique, et un moteur dont je pilote les routes par API. Le modèle de routage s’inspire de [PipeWire](https://pipewire.org/) sous Linux.

## Projets associés

| Besoin | Projet | Prérequis |
|---|---|---|
| Mixer plusieurs applications et traiter leurs pistes | [SCMixer](https://github.com/timox/SCMixer) · [0.2.28](https://github.com/timox/SCMixer/releases/tag/v0.2.28-windows) | TimoxVasio ≥ 1.3.5, Node.js ≥ 22. SuperCollider inclus. |
| Traiter une piste dans un hôte VST3 | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Fonctionne sans TimoxVasio. |
| Relier un insert VST3 à d’autres applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5. |

Les deux effets SC-VST demandent **SuperCollider 3.14.1 x64** installé séparément.

## Installation

**Prérequis**

- Windows 10 ou 11 x64, des applications ASIO 64 bits et des droits administrateur.
- [Microsoft Visual C++ Redistributable v14 x64](https://aka.ms/vc14/vc_redist.x64.exe), requis par le pilote.
- Pour passer par le pilote ASIO de votre carte : ce pilote, version x64. Sinon, une sortie Windows suffit.

**Étapes**

1. Téléchargez l’installateur et `SHA256SUMS.txt` depuis la [page de la version 1.16.4](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4), et vérifiez l’empreinte.
2. Fermez les applications ASIO. Si **Timox VASIO Control 1.2.7** est installé, désinstallez-le d’abord.
3. Lancez l’installateur. Il installe l’interface, le moteur et le pilote, et enregistre le pilote dans `C:\Program Files\Steinberg\VirtualASIO\1.2.9\`. Cochez les modules voulus.
4. Au premier lancement, l’assistant vous fait choisir la sortie : le pilote ASIO de la carte, ou une sortie Windows avec un test sonore.
5. Dans chaque application ASIO, choisissez **TimoxVasio** comme périphérique ASIO, puis reliez ses canaux dans **Routing**.

[Guide d’installation](docs/INSTALL.md) · [Premier démarrage pas à pas](docs/FONCTIONS.md) · [Changelog](CHANGELOG.md)

## Limites connues

- Une sortie physique reste nécessaire pour écouter le mix. La carte son virtuelle facultative relie les logiciels Windows au graphe.
- Après la relance d’une application, réappliquez le profil.
- Une seule fréquence et une seule taille de tampon pour tout le graphe, imposées par la sortie principale. Les clients ASIO doivent respecter ce format.
- Essais matériels sur la **SSL 12** uniquement, avec Ableton Live, Renoise et Mixxx. [Mesures de latence sur SSL 12 à 48 kHz](https://timox.github.io/timoxvasio/latency/fr.html), [protocole et kit Windows](docs/ssl12-rtl/).
- Binaires non signés : SmartScreen peut avertir.

## API et SDK

Tout ce que fait l’interface, un script ou un programme peut le faire par l’API locale ou le SDK C++.

```powershell
.\bin\TimoxConsole.exe show devices
.\bin\TimoxConsole.exe setup
```

[Prise en main de l’API](docs/API_QUICKSTART.md) · [Référence](docs/API.md) · [Contrat OpenAPI](api/openapi-v1.json) · [SDK client](sdk/client/README.md) · [TimoxConsole](examples/sdk-console/README.md)

## Compiler à partir des sources

[Compilation sous Windows](docs/COMPILATION.md) · [Pilote ASIO](docs/BUILD_DRIVERS.md) · [Build de l’installateur](docs/BUILD_UNIFIED_PREVIEW.md)

## Contribuer

Les **essais sur d’autres interfaces audio** sont les plus utiles. [Ouvrez un ticket](https://github.com/timox/TimoxVasio/issues/new), même si tout fonctionne, en précisant le modèle de l’interface et la version de son pilote ASIO, la fréquence et la taille de tampon, et les applications connectées. Rapports de bugs et idées de routage sont aussi bienvenus.

## Licence

Code original sous GPL-3.0-only. Le SDK ASIO et les dépendances tierces gardent leurs licences. [Détails](docs/LICENSING.md).
