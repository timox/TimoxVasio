# TimoxVasio

**Français** · [English](README.en.md)

**TimoxVasio est un système de gestion du son virtuel pour Windows. Il permet de s’affranchir des limites matérielles et protocolaires : vous reliez les logiciels audio entre eux et à vos périphériques, comme avec des câbles, quel que soit le nombre de prises de votre carte et que ces logiciels passent par ASIO ou par WASAPI.**

[**Télécharger TimoxVasio 1.16.4 pour Windows x64**](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-1.16.4-Setup.exe) · [Installation](#installation) · [Guide illustré](docs/guide-illustre.md) · [Limites](#limites-connues)

**Avec SCMixer**, réglez une fois **Configure ASIO channels** sur `scsynth.exe`. Le moteur mémorise les nombres de canaux par nom d’exécutable. Rebranchez les câbles après relance de l’application. [Séparer les horloges de Traktor et Renoise](docs/MIDI_PATCHBAY.md#groups).

**Carte son virtuelle Windows** · Cette option stable du Setup ajoute les haut-parleurs et le microphone TimoxVasio. Écoutez une application dans votre casque ou enregistrez le mix du graphe dans OBS. [Configurer ces deux trajets](docs/FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct) · [Projets audio Timox](https://timox.github.io/)

## Concept : système virtuel de gestion du son

TimoxVasio n’est pas un seul programme. C’est un ensemble de **plusieurs parties** qui coopèrent : un pilote, un moteur, une interface, une API avec son SDK, des modules et des utilitaires.

Sous Windows, faire circuler le son oblige à jouer avec des limites matérielles et protocolaires. La carte n’a que quelques prises. Son pilote ASIO n’accepte souvent qu’une application à la fois. Certains logiciels passent par ASIO, d’autres par WASAPI, et chacun choisit son périphérique. **Au lieu de composer avec ces limites, TimoxVasio crée une surcouche qui les gère toutes.** Les applications s’adressent à la surcouche, et seule la surcouche s’adresse au matériel.

**Virtuel** veut dire : qui existe sans matérialité. Ici, les canaux, les connexions et le traitement du son existent dans le logiciel, sans prise ni câble physique. Une application peut avoir 16 sorties même si la carte n’a que deux prises, et le son passe d’une application à l’autre sans jamais toucher la carte. Le matériel n’intervient qu’au bout de la chaîne, pour faire entendre le résultat ou capter un micro.

TimoxVasio **unifie aussi les couches audio de Windows**. Un pilote ASIO, un casque ou un micro vu par WASAPI, le son capté d’une application Windows et une application ASIO deviennent tous des nœuds du même graphe, avec les mêmes canaux, la même horloge et les mêmes câbles. Vous n’avez plus à vous demander quelle API utilise chaque logiciel.

## Architecture

TimoxVasio s’organise autour d’un **moteur** central, `TimoxVirtualAsioEngine.exe`. Les autres composants se placent par rapport à lui :

- **Côté applications**, le **pilote virtuel** `TimoxVasio.dll` est chargé dans chaque application ASIO. Les programmes écrits avec le **SDK** se branchent directement sur le moteur.
- **Côté matériel**, seul le moteur ouvre la carte son (par ASIO) et les périphériques Windows (par WASAPI).
- **Côté contrôle**, le moteur expose une **API locale**. L’**interface**, **TimoxConsole** et vos scripts passent tous par elle.
- **En périphérie**, les **modules facultatifs** (SSL 12, PWAR) tournent dans des processus séparés. Les **utilitaires de diagnostic** sont indépendants. Le moteur fonctionne sans eux.

Deux circulations coexistent. Le **son** passe des applications au moteur par mémoire partagée, au rythme de l’horloge audio. Les **commandes** (créer un câble, choisir la sortie, lire l’état) passent par l’API, hors du temps réel. L’interface ne transporte pas le son : elle commande le moteur et affiche ce qu’il mesure.

```mermaid
flowchart LR
    subgraph Applications
        A["Renoise, Mixxx,<br/>Ableton…"]
        S["Client SDK C++"]
    end
    subgraph TimoxVasio
        D["Pilote virtuel<br/>TimoxVasio.dll"]
        E["Moteur<br/>TimoxVirtualAsioEngine.exe"]
        API["API locale<br/>HTTP / WebSocket"]
        G["Interface<br/>Timox VASIO Control"]
        M["Modules facultatifs<br/>SSL 12 · PWAR"]
    end
    A <--> D
    D <-->|mémoire partagée| E
    S <-->|mémoire partagée| E
    E <-->|ASIO ou WASAPI| C["Carte son,<br/>casque, micro"]
    E --- API
    G --> API
    M --- E
```

| Partie | Fichier | Rôle | Livraison |
|---|---|---|---|
| **Pilote virtuel ASIO** (1.2.9) | `TimoxVasio.dll` | Apparaît comme un périphérique ASIO nommé **TimoxVasio** dans chaque application 64 bits. Ne produit pas de son lui-même : il transmet les blocs audio au moteur. | Setup, ou ZIP pour une installation manuelle |
| **Moteur audio** (1.16.4) | `TimoxVirtualAsioEngine.exe` | Le cœur. Ouvre la sortie réelle (pilote ASIO de la carte, ou sortie Windows via WASAPI), donne l’horloge, applique le graphe de routage, enregistre les profils et sert l’API. | Setup |
| **Interface de contrôle** | Timox VASIO Control | Application de bureau : choix de la sortie, graphe des câbles, mesures, diagnostic. Elle lance le moteur et ne communique avec lui que par l’API. | Setup |
| **API locale 2.0** | — | REST et WebSocket sur `127.0.0.1`. Tout ce que fait l’interface, un script peut le faire. | Intégrée au moteur |
| **SDK C++17 1.3.0 et TimoxConsole** | `TimoxConsole.exe`, sources | Piloter le moteur depuis un programme, ou échanger du son avec lui sans passer par ASIO. TimoxConsole est un assistant en ligne de commande. | Option de Setup, ou ZIP séparé |
| **SSL 12 Direct Control** | `TimoxSsl12Module.exe` | Pilote les réglages matériels d’une SSL 12 sans SSL 360°. | Option de Setup |
| **PWAR** (alpha) | `PwarAsioClient.exe` | Envoie et reçoit du son par le réseau, entre deux PC Windows ou avec PipeWire sous Linux. | Option de Setup |
| **Outils de diagnostic** | `vasio-doctor`, `vasio-probe`, `vasio-status`, `vasio-bench` | Inventaire des pilotes ASIO installés, tests de conformité, lecture de l’état, mesure de latence. | Sources dans [`tools/`](tools/), à compiler |

Le moteur fonctionne aussi sans les modules facultatifs. Le [prototype de pilote noyau Windows](native-windows-audio/README.md) reste hors du Setup. Le [routage MIDI](docs/MIDI_PATCHBAY.md) est proposé en option dans le Setup et nécessite Windows MIDI Services.

[Architecture détaillée](docs/ARCHITECTURE.md) · [Modules facultatifs](docs/MODULES.md) · [Structure du dépôt](docs/STRUCTURE.md)

## Implémentation

Le moteur et le pilote sont écrits en C++17 pour Windows x64. L’interface est une application Electron et React.

**Pilote virtuel.** `TimoxVasio.dll` est un serveur COM chargé dans le processus de l’application. Il implémente l’interface `IASIO` du SDK ASIO de Steinberg. L’installateur l’enregistre comme pilote ASIO depuis `C:\Program Files\Steinberg\VirtualASIO\1.2.9\`. Ce dossier versionné permet d’installer une nouvelle version pendant qu’une application garde l’ancienne DLL ouverte.

**Attachement au moteur.** À `init()`, la DLL crée une zone de mémoire partagée nommée d’après le PID de l’application (`Local\VASIO-…`) et attend le moteur. Le moteur y écrit le nombre de canaux à annoncer, puis lève le drapeau `engineAttached`. Ce nombre vaut 8/8 par défaut (`defaultClientChannels`), ou celui d’un profil appliqué à ce processus. Il n’est jamais déduit du nom de l’exécutable. À `createBuffers()`, la DLL vérifie les canaux demandés (bornes, doublons) et publie au moteur les canaux réellement ouverts.

**Transport audio (v10).** Chaque zone contient deux anneaux sans verrou, à un producteur et un consommateur : `clientToEngine` et `engineToClient`. Chacun fait 16 384 trames × 256 canaux en flottants 32 bits, alignés sur 64 octets. Des compteurs de sous-alimentation et de débordement par direction sont lus par l’API. Le thread de callback de la DLL passe en priorité MMCSS « Pro Audio ». Le `systemTime` ASIO vient de `QueryPerformanceCounter`. Si le moteur change de fréquence ou de taille de bloc, la DLL envoie `kAsioResetRequest` à l’application, qui rouvre alors le pilote.

**Horloge maître.** Trois classes peuvent cadencer le graphe, une seule à la fois : `PhysicalAsioHost` (callback `bufferSwitch` du pilote de la carte), `WasapiClockHost` (sortie Windows principale, mode partagé ou exclusif) et `SoftwareClockHost` (thread MMCSS cadencé par minuteur, sans carte). Le callback du maître exécute le graphe. Les clients ASIO ne sont jamais rééchantillonnés : une application qui demande une autre fréquence est refusée.

**Graphe de routage.** `AudioRoutingRuntime` est construit hors du temps réel à partir des routes validées. Dans le callback, le moteur charge le graphe courant par une lecture atomique, puis recopie les blocs selon les câbles, sans verrou ni allocation. Pour changer les câbles, le contrôleur construit un nouveau graphe sur son propre thread, le publie atomiquement et ne détruit l’ancien qu’après la fin des callbacks en cours (`TryHotSwapRoutes`). Si la carte, la fréquence ou les voies physiques ouvertes changent, le moteur rouvre la carte. Les boucles sont détectées. Une route désigne un processus par son PID et son heure de création (`processStart`). Quand le processus se termine, ses routes sont détruites.

**Ponts WASAPI.** Chaque pont tourne dans un worker séparé : périphérique, conversion PCM, file d’attente (FIFO), rééchantillonneur, graphe. Le callback du graphe n’attend jamais le périphérique. Si la file est vide ou pleine, il produit du silence ou rejette des trames, et le compte. Le rééchantillonneur est un filtre FIR polyphasé (256 coefficients, 2048 phases). Son ratio suit le remplissage de la file, dans une marge de ±0,2 %, pour compenser la dérive entre oscillateurs. Il convertit aussi 44,1 ↔ 48 kHz. La capture du son d’une application utilise `ActivateAudioInterfaceAsync` avec `VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK`, qui inclut les processus enfants.

**API et persistance.** `control_api_server.cpp` écoute uniquement sur `127.0.0.1`, sur un port choisi au démarrage (`0` pour un port libre). Les routes REST sont sous `/api/v1/`. Le WebSocket `/api/v1/ws` porte les commandes et les événements. Le contrat est décrit en OpenAPI. Le moteur enregistre sa configuration dans `%LOCALAPPDATA%\TimoxVasio\configuration.json` et les profils dans `profile-graphs.json`.

**Trajet d’un bloc de Renoise vers SuperCollider**

1. Le thread de callback de la DLL chargée dans Renoise appelle `bufferSwitch`. Renoise remplit ses tampons de sortie, que la DLL copie dans `clientToEngine`.
2. Au cycle suivant du maître, le moteur lit ce bloc, suit la route « Renoise sorties 1-2 → SuperCollider entrées 3-4 » et l’écrit dans `engineToClient` de SuperCollider.
3. Au callback suivant de SuperCollider, sa DLL copie ce bloc dans ses tampons d’entrée ASIO.

La carte n’intervient pas : elle ne reçoit que ce qui est câblé vers elle.

### Code et état

Chaque mécanisme correspond à du code précis. Le tableau indique où il se trouve et ce qui a réellement été vérifié.

| Mécanisme | Code | État |
|---|---|---|
| Pilote virtuel ASIO | [`src/vasio_driver.cpp`](src/vasio_driver.cpp), [`src/vasio_driver_factory.cpp`](src/vasio_driver_factory.cpp) | Livré (1.2.9). Testé avec Ableton Live, Renoise et Mixxx. Le test de reconfiguration à chaud de `vasio-probe` n’a pas été rejoué depuis la 1.2.1. |
| Mémoire partagée entre DLL et moteur | [`src/audio_transport.cpp`](src/audio_transport.cpp), [`src/spsc_audio_ring.h`](src/spsc_audio_ring.h) | Livré, transport v10. Une zone par processus client. |
| Ouverture du pilote ASIO de la carte | [`src/physical_asio_host.cpp`](src/physical_asio_host.cpp), [`src/asio_host.cpp`](src/asio_host.cpp) | Livré. Validé sur la SSL 12 uniquement. |
| Graphe de routage | [`src/routing_graph.cpp`](src/routing_graph.cpp), [`src/audio_routing_runtime.cpp`](src/audio_routing_runtime.cpp), [`src/graph_loops.h`](src/graph_loops.h) | Livré. Les câbles s’appliquent à chaud, les boucles sont détectées. |
| Horloge logicielle (sans carte) | [`src/software_clock_host.cpp`](src/software_clock_host.cpp) | Implémentée. Un trajet réel entre deux applications ASIO a réussi à 48 kHz et 2048 trames. Autres formats et longue durée à qualifier. |
| Sortie Windows principale (WASAPI) | [`src/wasapi_clock_host.cpp`](src/wasapi_clock_host.cpp) | Livrée avec l’assistant de démarrage. Mode partagé par défaut, exclusif sur demande. Validation matérielle en attente. |
| Ponts WASAPI et compensation de dérive | [`src/wasapi_bridge.cpp`](src/wasapi_bridge.cpp), [`src/drift_resampler.cpp`](src/drift_resampler.cpp) | Implémentés et testés en unitaire. Qualification matérielle de la dérive en cours. |
| Capture du son d’une application Windows | [`src/wasapi_backend.cpp`](src/wasapi_backend.cpp) | Implémentée. Qualification réelle complète en attente. |
| API locale | [`src/control_api_server.cpp`](src/control_api_server.cpp), [`api/openapi-v1.json`](api/openapi-v1.json) | Livrée, API 2.0. |
| Profils de graphe | [`src/profile_graph_store.cpp`](src/profile_graph_store.cpp), [`src/profile_graph_apply.cpp`](src/profile_graph_apply.cpp) | Livrés. Application manuelle, nœud par nœud. |
| Interface | [`gui/`](gui/README.md) (Electron) | Livrée. |
| SDK C++ | [`sdk/client/`](sdk/client/README.md) | Livré (1.3.0). |
| SSL 12 Direct Control | [`src/ssl12_control.cpp`](src/ssl12_control.cpp), [`src/ssl12_module_main.cpp`](src/ssl12_module_main.cpp) | Module facultatif livré. |
| PWAR | [`pwar/`](pwar/README.md), [`src/pwar_client_supervisor.cpp`](src/pwar_client_supervisor.cpp) | Alpha (0.1.0-alpha.1). |
| MIDI | [`src/midi_patchbay.cpp`](src/midi_patchbay.cpp), [`src/windows_midi_services_backend.cpp`](src/windows_midi_services_backend.cpp) | Module facultatif `TimoxMidiModule.exe` |
| Pilote audio Windows natif | [`native-windows-audio/`](native-windows-audio/README.md) | Prototype compilé, non signé, non livré. |
| Carte son virtuelle Windows | [Transport USB/IP](src/usbip_native_transport.cpp) | Option du Setup. Lecture et microphone stéréo via le bloc Windows. |

Les tests sont dans [`tests/`](tests/) : tests unitaires C++, sondes et scripts PowerShell. GitHub Actions compile le moteur, le SDK et l’installateur. [Vérifications effectuées](docs/TEST_VERIFICATION.md).

## Usages

- **Plusieurs applications ASIO en même temps**, chacune avec ses propres canaux (jusqu’à 256 entrées et 256 sorties), même si la carte n’a que deux prises.
- **Brancher les applications entre elles** : la sortie de Renoise vers une entrée de SuperCollider, par exemple.
- **Utiliser une sortie Windows ordinaire** (casque, haut-parleurs) comme sortie principale, sans pilote ASIO du fabricant. Un micro ou le son d’une application Windows (Firefox…) peut aussi entrer dans le graphe : ce sont les **ponts WASAPI**.
- **Vérifier le trajet du son** : générateur, vu-mètres, enregistrement WAV, temps de calcul et pertes par client.
- **Contrôler un câble en dix secondes** avec **Analysis → Signal quality** : crêtes, échantillons à pleine échelle et incidents, ou délai, gain, distorsion et bruit avec un signal de test. [Mode d’emploi](docs/FONCTIONS.md#vérifier-un-câble-avec-signal-quality).
- **Suivre une conversation MIDI** entre plusieurs ports, la filtrer et l’enregistrer en CSV, avec le module MIDI facultatif. [Moniteurs et filtres](docs/MIDI_PATCHBAY.md#conversations-et-filtres).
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
| Relier un insert VST3 à d’autres applications | [SC-VST](https://github.com/timox/SC-VST) · **TimoxVasio SC FX** [1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | TimoxVasio ≥ 1.3.5, transport v10. |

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
- Une route désigne un processus par son PID et son heure de démarrage. Après la relance d’une application, réappliquez le profil.
- Une seule fréquence et une seule taille de tampon pour tout le graphe, imposées par la sortie principale. Les clients ASIO doivent respecter ce format.
- Essais matériels sur la **SSL 12** uniquement, avec Ableton Live, Renoise et Mixxx. [Mesures de latence sur SSL 12 à 48 kHz](https://timox.github.io/timoxvasio/latency/fr.html), [protocole et kit Windows](docs/ssl12-rtl/).
- Binaires non signés : SmartScreen peut avertir.

## API et SDK

L’API **2.0** garde les chemins `/api/v1/`. Le SDK a son propre numéro de version.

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
