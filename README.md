# TimoxVasio

[Guide illustré : démarrage, ASIO, WASAPI, routage, diagnostic et console](docs/guide-illustre.md)

**Français** · [English](README.en.md)

**TimoxVasio vous permet de brancher des logiciels audio entre eux sous Windows, comme avec des câbles, sans ajouter de prises à votre carte son.**

[**Télécharger TimoxVasio 1.3.12 pour Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/TimoxVasio-1.3.12-Setup.exe) · [Installation](#installation) · [SDK 1.1.0](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/TimoxVasio-SDK-1.1.0-win-x64.zip) · [Limites](#limites-connues)

## Fonctionnalités

- **ASIO multiclient.** Choisissez le pilote virtuel **TimoxVasio** dans chaque application 64 bits. En mode ASIO, le moteur ouvre l’interface physique et partage sa fréquence et sa taille de tampon. Chaque application dispose de ses propres canaux, jusqu’à 256 entrées et 256 sorties virtuelles.
- **Ponts WASAPI.** Utilisez un casque ou des haut-parleurs Windows comme sortie principale et source d’horloge, sans pilote ASIO tiers. Ajoutez un micro, une autre sortie ou une copie du son d’une application Windows au graphe.
- **Routage et profils.** Reliez les canaux dans **Routing**. Les modifications prennent effet immédiatement. Ouvrez le menu contextuel d’un câble pour régler sa matrice. Enregistrez le graphe dans un profil et réassociez ses nœuds aux processus et périphériques au chargement.
- **Mesures et diagnostic.** Vérifiez le trajet du son avec le générateur, les vu-mètres, la corrélation stéréo et l’enregistrement WAV stéréo float32. **Performance** détaille le temps de calcul, les attentes et les pertes. **Audio setup → Diagnostic** regroupe la réinitialisation du moteur et le diagnostic ASIO.
- **[API locale 2.0](docs/API.md).** Consultez les clients et les routes en REST, pilotez le moteur et suivez ses événements par WebSocket. L’interface inclut Swagger et une console API.
- **[SDK C++17 1.1.0](sdk/client/README.md).** Configurez le moteur avec `TimoxVasio::Control` ou échangez des blocs audio en mémoire partagée avec `TimoxVasio::Client` (transport v10). [TimoxConsole](examples/sdk-console/README.md) fournit un exemple interactif de configuration.
- **[Modules facultatifs](docs/MODULES.md).** Pilotez une SSL 12 avec **SSL 12 Direct Control**. Échangez du son entre deux PC Windows ou avec PipeWire sous Linux grâce à **PWAR** (alpha). Chaque module PWAR est à la fois client et serveur.

[Guide des fonctions](docs/FONCTIONS.md) · [Architecture](docs/ARCHITECTURE.md) · [Versions et empreintes](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12)

## Quel projet choisir ?

| Besoin | Projet | Prérequis |
|---|---|---|
| Mixer plusieurs applications, traiter leurs pistes et préparer une préécoute | [SCMixer](https://github.com/timox/SCMixer) · [0.2.14](https://github.com/timox/SCMixer/releases/tag/v0.2.14) | TimoxVasio ≥ 1.3.5 avec API 2.0 et Node.js ≥ 22. SuperCollider est inclus. |
| Traiter une piste dans un hôte VST3 sans routage externe | [SC-VST](https://github.com/timox/SC-VST) · **Timox SC FX Direct** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Fonctionne sans TimoxVasio. |
| Relier un insert VST3 à d’autres applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5, API 2.0 et transport v10. Le relais du plug-in apparaît sous son hôte dans le graphe. |

Ces projets sont facultatifs. Les deux effets SC-VST demandent une installation séparée de **SuperCollider 3.14.1 x64**, même si SCMixer est installé. Pour profiter de l’assistant de sortie Windows, utilisez **TimoxVasio 1.3.12**.

## Exemple de routage

### Sans TimoxVasio · écouter deux applications

Vous écoutez une vidéo dans Firefox et de la musique dans un lecteur. Dans cette configuration, Windows mélange les deux sons avant de les envoyer au casque.

```mermaid
flowchart LR
    F["Firefox"] --> W["Mixage Windows"]
    M["Lecteur de musique"] --> W
    W --> H["Casque"]
```

### Avec TimoxVasio · traiter la voix sans toucher à la musique

Vous voulez rendre la voix de la vidéo plus claire. TimoxVasio envoie une copie du son de chaque application vers une entrée distincte de **SCMixer**. Vous pouvez alors corriger la voix et baisser la musique séparément.

```mermaid
flowchart LR
    F["Firefox"] --> T["TimoxVasio"]
    M["Lecteur de musique"] --> T
    T -->|Vidéo| A["SCMixer · égaliseur"]
    T -->|Musique| B["SCMixer · volume"]
    A --> S["Mix final"]
    B --> S
    S --> H["Casque"]
```

Pour écouter seulement le mix final, évitez d’envoyer aussi le son d’origine au même casque. Les [ponts WASAPI](docs/FONCTIONS.md) capturent le son des applications Windows. Les logiciels ASIO peuvent choisir directement le pilote virtuel TimoxVasio.

## Pourquoi ce projet ?

Je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. J’ai essayé plusieurs solutions :

- **JACK** était instable sur ma configuration.
- **ReaRoute** nécessite de laisser Reaper ouvert.
- Les outils **VB-Audio** ne me donnaient pas l’API de routage dont j’avais besoin.

J’ai donc écrit un pilote que chaque application reconnaît comme un périphérique ASIO classique, et un moteur dont je peux piloter les routes par API.

On dit souvent qu’ASIO est « exclusif ». En pratique, c’est le pilote de l’interface qui détermine si plusieurs applications peuvent l’ouvrir en même temps. Avec TimoxVasio, seul le moteur ouvre le pilote physique. Chaque application ouvre le pilote virtuel et dispose de ses propres canaux. Je peux ainsi envoyer Mixxx et Renoise vers des entrées distinctes de SuperCollider, même si mon interface n’a que quelques prises. [Fonctionnement du moteur et du pilote](docs/ARCHITECTURE.md).

Le graphe montre quelles applications envoient du son, sur quels canaux et vers quelles destinations. Depuis la v1.3.0, les [ponts WASAPI](docs/FONCTIONS.md) permettent aussi d’y connecter des entrées et sorties audio Windows.

Dans la capture ci-dessous, le bloc `scsynth.exe` correspond au serveur audio de [SuperCollider](https://supercollider.github.io/). Je l’utilise avec [SCMixer](https://github.com/timox/SCMixer), l’application que j’ai conçue pour traiter les signaux que lui envoie TimoxVasio. Ces deux projets me servent à apprendre le traitement du signal. Pour leur conception, je me suis inspiré du routage audio de [PipeWire](https://pipewire.org/) sous Linux.

![Graphe de routage de TimoxVasio avec le serveur audio scsynth.exe utilisé par SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

## Premier démarrage avec ASIO ou WASAPI

Ouvrez **Audio setup → Setup assistant** pour retrouver l’assistant du premier démarrage.

**Avec un pilote ASIO physique**, validez le pilote proposé s’il est seul. Si plusieurs pilotes sont disponibles, sélectionnez celui de l’interface reliée à vos enceintes. Choisissez une fréquence et une taille de tampon prises en charge, puis cliquez sur **Apply configuration**.

**Avec une sortie Windows**, suivez ces étapes.

1. Baissez le volume et branchez le casque ou les enceintes à identifier.
2. Choisissez **Find my Windows output** ou **ASIO → TimoxVasio · WASAPI primary bridge**. Dans **WASAPI**, sélectionnez un casque ou des haut-parleurs. La mention *Windows multimedia default* est un repère. Si la sortie manque, reconnectez la carte et cliquez sur **Refresh Windows endpoints**.
3. Cliquez sur **Test sound**. Deux notes douces sont jouées sur cette seule sortie en mode partagé. Si vous les entendez au bon endroit, cliquez sur **I heard both notes here**. Sinon, choisissez **Silent or wrong device**, vérifiez le mélangeur de volume de Windows ou essayez une autre sortie. Le test ne modifie aucun routage et ne garantit pas la disponibilité du mode exclusif.
4. Cliquez sur **Apply configuration**. Si des connexions doivent changer de carte, vérifiez l’avertissement et utilisez **Back up and apply driver configuration**. Le pont principal fournit l’horloge et la sortie. Inutile de créer un second pont de lecture pour cette sortie.

**Dans les deux cas**, sélectionnez **TimoxVasio** dans votre application ASIO. Dans **Routing**, reliez ses canaux aux sorties voulues. Pour ajouter un micro, faites un clic droit sur le fond du graphe et choisissez **Add Windows audio bridge…**.

Au premier lancement, le moteur attend votre choix. Il conserve ensuite l’identifiant de la sortie, même si le périphérique par défaut de Windows change. Si l’ouverture échoue, aucune autre sortie n’est choisie automatiquement. **Audio setup → Diagnostic** regroupe la réinitialisation du moteur audio et le diagnostic des pilotes ASIO physiques.

## Limites connues

- Pour entendre le résultat, il faut une sortie audio fonctionnelle. Une horloge logicielle seule cadence les échanges entre applications. Le pilote virtuel ASIO ne crée ni haut-parleur ni micro virtuel dans Windows.
- Le test sonore vérifie le mode partagé. L’accès exclusif dépend du périphérique, du format demandé et des applications qui l’utilisent. La capture par processus dépend de la capacité `wasapiProcessLoopback` du moteur.
- Les routes identifient chaque processus par son PID et son heure de démarrage. Après une relance, réassociez les applications dans un profil. Le nom de l’exécutable seul ne suffit pas.
- Les essais ASIO matériels ont porté sur la **SSL 12**. Les applications testées incluent Ableton Live, Renoise et Mixxx. Les autres interfaces restent à valider. Aucune mesure de latence de référence n’est publiée. [Outil de mesure](tools/vasio-bench/README.md).
- Le [manifeste de la 1.3.12](https://github.com/timox/TimoxVasio/releases/download/v1.3.12/release-manifest.json) indique que **Windows MIDI Services est désactivé**. Les binaires ne sont pas signés et SmartScreen peut afficher un avertissement.

## Installation

### Prérequis

- **Windows 10 ou 11 x64** et des **applications ASIO 64 bits**. L’installation et l’enregistrement du pilote virtuel nécessitent des droits administrateur.
- **Microsoft Visual C++ Redistributable v14 (x64)**. Installez ou mettez à jour ce composant avant de lancer l’installateur. Lorsqu’une application ouvre le pilote 1.2.8, celui-ci charge `MSVCP140.dll`, `VCRUNTIME140.dll` et `VCRUNTIME140_1.dll`. [Télécharger le redistribuable x64 sur le site de Microsoft](https://aka.ms/vc14/vc_redist.x64.exe).
- Pour utiliser les **ports ASIO physiques**, installez le pilote ASIO x64 du fabricant de votre interface audio. Pour router le son entre applications uniquement, TimoxVasio propose aussi une horloge logicielle.
- **SSL 12 Direct Control** nécessite une SSL 12 et le pilote FTDI D2XX 64 bits sous Windows. Pour [relier deux PC Windows](docs/FONCTIONS.md#pwar-entre-deux-pc-windows), installez **PWAR** sur chacun et indiquez l’adresse IP de l’autre. Aucun serveur séparé n’est nécessaire.

Téléchargez l’installateur Windows x64 et le fichier `SHA256SUMS.txt` depuis la [page de la version 1.3.12](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12). L’installateur comprend l’interface, le moteur et le pilote ASIO. Le pilote est également disponible dans une archive séparée.

[Guide d’installation](docs/INSTALL.md) · [Notes de version 1.3.12](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12) · [Changelog](CHANGELOG.md)

1. Fermez toutes les applications ASIO.
2. Si **Timox VASIO Control 1.2.7** est installé, désinstallez-le d’abord.
3. Vérifiez que l’empreinte SHA-256 de l’installateur correspond à celle indiquée dans `SHA256SUMS.txt`, puis lancez-le. Lors d’une mise à niveau, les modules déjà installés sont présélectionnés.
4. Dans l’assistant, validez votre interface ASIO ou testez une sortie Windows avant de créer le pont WASAPI principal.
5. Dans chaque application audio, choisissez **TimoxVasio** comme périphérique ASIO, puis configurez les routes dans l’interface.

## API, SDK et console

L’interface et le moteur **1.3.12** utilisent le pilote ASIO **1.2.8**. L’API **2.0** conserve les chemins `/api/v1/`. Le numéro de version du SDK est indépendant.

Dans Setup, choisissez **TimoxConsole** pour lancer l’assistant depuis le menu Démarrer ou **C++ client SDK** pour les sources, les exemples et la documentation. Vous pouvez cocher les deux. Démarrez le moteur, puis lancez ces commandes depuis le dossier d’installation ou la racine du ZIP décompressé si vous disposez de la console.

```powershell
.\bin\TimoxConsole.exe show devices
.\bin\TimoxConsole.exe setup
```

- [Prise en main avec des exemples PowerShell et Node.js](docs/API_QUICKSTART.md)
- [Référence de l’API](docs/API.md) et [contrat OpenAPI](api/openapi-v1.json)
- [SDK client 1.1.0 et console guidée](examples/sdk-console/README.md) — archive Windows x64 séparée avec TimoxConsole, contrôle HTTP/WebSocket et transport audio partagé.

## Compiler à partir des sources

Consultez le [guide de compilation sous Windows](docs/COMPILATION.md) et les [instructions de compilation du pilote ASIO](docs/BUILD_DRIVERS.md).

Le [build unifié](docs/BUILD_UNIFIED_PREVIEW.md) produit l’installeur, en local ou avec le workflow GitHub Actions manuel **Installeur Windows (manuel)**. Pour mesurer la latence et les performances du pilote, compilez l’outil [`vasio-bench`](tools/vasio-bench/README.md).

## Contribuer

Les **essais sur d’autres interfaces audio** sont particulièrement utiles. Si vous testez TimoxVasio, [ouvrez un ticket](https://github.com/timox/TimoxVasio/issues/new) pour décrire le résultat, même si tout fonctionne. Précisez :

- le modèle de l’interface et la version de son pilote ASIO ;
- la fréquence d’échantillonnage et la taille de tampon utilisées ;
- les applications que vous avez connectées.

Les rapports de bugs, les exemples de routage auxquels je n’ai pas pensé et les propositions de modification sont aussi les bienvenus.

## Licence

Le code original est distribué sous licence GPL-3.0-only. Le SDK ASIO et les dépendances tierces conservent leurs licences respectives. [Détails des licences](docs/LICENSING.md).
