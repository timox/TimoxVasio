# TimoxVasio

**Français** · [English](README.en.md)

TimoxVasio est un pilote ASIO virtuel et un moteur de routage audio pour Windows x64.

## Capacités et fonctionnalités

- **ASIO** — Routage canal par canal entre applications et interfaces physiques, avec gain et sourdine par connexion. Le pilote expose jusqu’à 256 canaux dans chaque sens par application. Un profil permet d’en déclarer moins. [Compatibilité Mixxx](docs/mixxx-256-channel-compatibility.md)
- **WASAPI** — Capture d’une entrée Windows, copie du son partagé d’une application ou d’une sortie, et lecture vers une sortie Windows.
- **Horloge** — Les applications ASIO utilisent la fréquence et la taille de bloc du moteur, cadencé par un pilote physique ou par l’horloge logicielle.
- **Mesure et enregistrement** — Vu-mètres, générateur de signal de test et enregistrement de deux canaux en WAV stéréo float32.
- **Contrôle** — Configuration des routes dans l’interface ou par l’API locale HTTP et WebSocket.

## Installation

Windows 10 ou 11 x64 et droits administrateur.

1. Télécharger le [Setup Windows](https://github.com/timox/TimoxVasio/releases/latest).
2. Fermer les applications ASIO. Si **Timox VASIO Control 1.2.7** est installé, le désinstaller depuis les paramètres Windows.
3. Exécuter le Setup. Il installe l’interface, le moteur et le pilote ASIO. Les modules SSL 12 et PWAR sont facultatifs.

[Guide d’installation](docs/INSTALL.md) · [Notes de version 1.3.1](docs/RELEASE_NOTES_v1.3.1.md) · [Changelog](CHANGELOG.md)

## Routage

1. Démarrer TimoxVasio. Dans **Audio setup**, choisir un pilote ASIO physique ou l’horloge logicielle, puis régler la fréquence et la taille de bloc.
2. Ouvrir les applications audio et y sélectionner le pilote ASIO **TimoxVasio**.
3. Dans **Routing → Graph**, relier les ports et cliquer sur **Apply configuration**.

Les entrées et sorties d’une interface ASIO sont regroupées dans un seul bloc. **Expand all** affiche les ports inutilisés.

![Graphe de routage TimoxVasio 1.3.1 en thème sombre](docs/images/routing-1.3.1-dark.png)

Les captures utilisent une configuration d’exemple. [Graphe en thème clair](docs/images/routing-1.3.1-light.png) · [Configuration audio Windows](docs/images/audio-setup-1.3.1-wasapi.png) · [SSL 12 Direct Control](docs/images/ssl12-direct-control-1.3.1.png)

[Menu d’une connexion](docs/images/connection-menu-1.3.1.png) · [Performances par application](docs/images/performance-1.3.1.png) · [Enregistrement WAV](docs/images/recording-1.3.1.png)

## Architecture interne

- `TimoxVasio.dll` est chargé par les applications ASIO et échange les blocs audio avec le moteur via une mémoire partagée.
- `TimoxVirtualAsioEngine.exe` cadence le traitement, applique les routes et gère les échanges avec le pilote ASIO physique et les ponts WASAPI.
- L’interface Electron pilote le moteur via l’API locale sur `127.0.0.1`.

[Détails de l’architecture](docs/ARCHITECTURE.md)

## Alternatives

- Windows — [VB-Audio Matrix](https://vb-audio.com/Matrix/) et [Synchronous Audio Router](https://github.com/eiz/SynchronousAudioRouter).
- Linux — [PipeWire](https://pipewire.org/) et [JACK](https://jackaudio.org/).

## Documentation

- [Guide de l’interface](gui/GUI_GUIDE.md)
- [Ponts WASAPI](docs/ASIO_WASAPI_GUIDE.md)
- [Modules SSL 12 et PWAR, prérequis et sources](docs/MODULES.md)
- [API HTTP et WebSocket](docs/API.md) · [Exemples](docs/API_QUICKSTART.md)
- [Compilation sous Windows](docs/BUILD_UNIFIED_PREVIEW.md)

## Licence

Le code original est sous [GPL-3.0-only](LICENSE). Les dépendances conservent leurs licences respectives. [Détails des licences](docs/LICENSING.md)
