# Fonctionnement interne de TimoxVasio

**Français** | [English](IMPLEMENTATION.en.md)

Cette page décrit les composants, le transport audio, l’horloge et le graphe, puis l’état de chaque partie du code. Pour une vue d’ensemble, voir le [schéma du README](../README.md#routage-des-canaux-sonores).

## Composants

| Partie | Fichier | Rôle | Livraison |
|---|---|---|---|
| **Pilote virtuel ASIO** (1.2.10) | `TimoxVasio.dll` | Apparaît comme un périphérique ASIO nommé **TimoxVasio** dans chaque application 64 bits. Ne produit pas de son lui-même : il transmet les blocs audio au moteur. | Setup, ou ZIP pour une installation manuelle |
| **Moteur audio** (1.17.2) | `TimoxVirtualAsioEngine.exe` | Le cœur. Ouvre la sortie réelle (pilote ASIO de la carte, ou sortie Windows via WASAPI), donne l’horloge, applique le graphe de routage, enregistre les profils et sert l’API. | Setup |
| **Interface de contrôle** | Timox VASIO Control | Application de bureau : choix de la sortie, graphe des câbles, mesures, diagnostic. Elle lance le moteur et ne communique avec lui que par l’API. | Setup |
| **API locale 2.0** | — | REST et WebSocket sur `127.0.0.1`. Tout ce que fait l’interface, un script peut le faire. | Intégrée au moteur |
| **SDK C++17 1.4.0 et TimoxConsole** | `TimoxConsole.exe`, sources | Piloter le moteur depuis un programme, ou échanger du son avec lui sans passer par ASIO. TimoxConsole est un assistant en ligne de commande. | Option de Setup, ou ZIP séparé |
| **SSL 12 Direct Control** | `TimoxSsl12Module.exe` | Pilote les réglages matériels d’une SSL 12 sans SSL 360°. | Option de Setup |
| **PWAR** (alpha) | `PwarAsioClient.exe` | Envoie et reçoit du son par le réseau, entre deux PC Windows ou avec PipeWire sous Linux. | Option de Setup |
| **Outils de diagnostic** | `vasio-doctor`, `vasio-probe`, `vasio-status`, `vasio-bench` | Inventaire des pilotes ASIO installés, tests de conformité, lecture de l’état, mesure de latence. | Sources dans [`tools/`](../tools/), à compiler |

Le moteur fonctionne aussi sans les modules facultatifs. Le [prototype de pilote noyau Windows](../native-windows-audio/README.md) reste hors du Setup. Le [routage MIDI](MIDI_PATCHBAY.md) est proposé en option dans le Setup et nécessite Windows MIDI Services.

## Implémentation

Le moteur et le pilote sont écrits en C++17 pour Windows x64. L’interface est une application Electron et React.

**Pilote virtuel.** `TimoxVasio.dll` est un serveur COM chargé dans le processus de l’application. Il implémente l’interface `IASIO` du SDK ASIO de Steinberg. L’installateur l’enregistre comme pilote ASIO depuis `C:\Program Files\Steinberg\VirtualASIO\1.2.10\`. Ce dossier versionné permet d’installer un pilote d’un autre numéro pendant qu’une application garde l’ancienne DLL ouverte.

**Attachement au moteur.** À `init()`, la DLL crée une zone de mémoire partagée nommée d’après le PID de l’application (`Local\VASIO-…`) et attend le moteur. Le moteur y écrit le nombre de canaux à annoncer, puis lève le drapeau `engineAttached`. Le moteur prend d’abord les nombres appliqués à ce processus, puis ceux mémorisés pour le nom de l’exécutable, enfin le réglage global `defaultClientChannels` (8/8 par défaut). À `createBuffers()`, la DLL vérifie les canaux demandés (bornes, doublons) et publie au moteur les canaux réellement ouverts.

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

## Code et état

Chaque mécanisme correspond à du code précis. Le tableau indique où il se trouve et ce qui a réellement été vérifié.

| Mécanisme | Code | État |
|---|---|---|
| Pilote virtuel ASIO | [`src/vasio_driver.cpp`](../src/vasio_driver.cpp), [`src/vasio_driver_factory.cpp`](../src/vasio_driver_factory.cpp) | Livré (1.2.10). Testé avec Ableton Live, Renoise et Mixxx en 1.2.9. Le test de reconfiguration à chaud de `vasio-probe` n’a pas été rejoué depuis la 1.2.1. |
| Mémoire partagée entre DLL et moteur | [`src/audio_transport.cpp`](../src/audio_transport.cpp), [`src/spsc_audio_ring.h`](../src/spsc_audio_ring.h) | Livré, transport v10. Une zone par processus client. |
| Ouverture du pilote ASIO de la carte | [`src/physical_asio_host.cpp`](../src/physical_asio_host.cpp), [`src/asio_host.cpp`](../src/asio_host.cpp) | Livré. Validé sur la SSL 12 uniquement. |
| Graphe de routage | [`src/routing_graph.cpp`](../src/routing_graph.cpp), [`src/audio_routing_runtime.cpp`](../src/audio_routing_runtime.cpp), [`src/graph_loops.h`](../src/graph_loops.h) | Livré. Les câbles s’appliquent à chaud, les boucles sont détectées. |
| Horloge logicielle (sans carte) | [`src/software_clock_host.cpp`](../src/software_clock_host.cpp) | Implémentée. Un trajet réel entre deux applications ASIO a réussi à 48 kHz et 2048 trames. Autres formats et longue durée à qualifier. |
| Sortie Windows principale (WASAPI) | [`src/wasapi_clock_host.cpp`](../src/wasapi_clock_host.cpp) | Livrée avec l’assistant de démarrage. Mode partagé par défaut, exclusif sur demande. Validation matérielle en attente. |
| Ponts WASAPI et compensation de dérive | [`src/wasapi_bridge.cpp`](../src/wasapi_bridge.cpp), [`src/drift_resampler.cpp`](../src/drift_resampler.cpp) | Implémentés et testés en unitaire. Qualification matérielle de la dérive en cours. |
| Capture du son d’une application Windows | [`src/wasapi_backend.cpp`](../src/wasapi_backend.cpp) | Implémentée. Qualification réelle complète en attente. |
| API locale | [`src/control_api_server.cpp`](../src/control_api_server.cpp), [`api/openapi-v1.json`](../api/openapi-v1.json) | Livrée, API 2.0. |
| Profils de graphe | [`src/profile_graph_store.cpp`](../src/profile_graph_store.cpp), [`src/profile_graph_apply.cpp`](../src/profile_graph_apply.cpp) | Livrés. Application manuelle, nœud par nœud. |
| Interface | [`gui/`](../gui/README.md) (Electron) | Livrée. |
| SDK C++ | [`sdk/client/`](../sdk/client/README.md) | Livré (1.3.0). |
| SSL 12 Direct Control | [`src/ssl12_control.cpp`](../src/ssl12_control.cpp), [`src/ssl12_module_main.cpp`](../src/ssl12_module_main.cpp) | Module facultatif livré. |
| PWAR | [`pwar/`](../pwar/README.md), [`src/pwar_client_supervisor.cpp`](../src/pwar_client_supervisor.cpp) | Alpha (0.1.0-alpha.3). |
| MIDI | [`src/midi_patchbay.cpp`](../src/midi_patchbay.cpp), [`src/windows_midi_services_backend.cpp`](../src/windows_midi_services_backend.cpp) | Module facultatif `TimoxMidiModule.exe` |
| Pilote audio Windows natif | [`native-windows-audio/`](../native-windows-audio/README.md) | Prototype compilé, non signé, non livré. |
| Carte son virtuelle Windows | [Transport USB/IP](../src/usbip_native_transport.cpp) | Option du Setup. Lecture et microphone stéréo via le bloc Windows. |

Les tests sont dans [`tests/`](../tests/) : tests unitaires C++, sondes et scripts PowerShell. GitHub Actions compile le moteur, le SDK et l’installateur. [Vérifications effectuées](TEST_VERIFICATION.md).

