# Structure du moteur TimoxVasio

**Français** | [English](STRUCTURE.en.md)

## Architecture active

`TimoxVasio.dll` est l’unique pilote ASIO virtuel. Il annonce 256 entrées et 256 sorties; chaque client choisit ses canaux avec `createBuffers`. Le moteur identifie les clients par PID et maintient un mapping partagé versionné par client.

```mermaid
flowchart LR
    Host[Applications ASIO] --> Driver[TimoxVasio.dll]
    Driver <--> Mapping[Mapping audio partagé par PID]
    Mapping <--> Engine[TimoxVirtualAsioEngine.exe]
    Engine <--> Physical[Hôte ASIO physique]
    Engine <--> API[API HTTP et WebSocket]
    GUI[Timox VASIO Control] <--> API
```

Le pilote ASIO physique sélectionné fournit l’horloge, la fréquence et la taille de buffer. `PhysicalAsioHost` crée des buffers uniquement pour les canaux physiques référencés par les routes; les index matériels sont conservés dans le graphe.

## Composants

Le produit comporte trois composants distincts : le pilote ASIO virtuel
`TimoxVasio.dll`, le moteur `TimoxVirtualAsioEngine.exe` et l’interface
Electron `Timox VASIO Control`. L’interface configure le moteur par l’API
documentée; les applications audio chargent le pilote ASIO.

- `src/vasio_driver.cpp` et `src/audio_transport.cpp` : contrat ASIO, allocation client et transport partagé 256/256.
- `src/vasio_client_manager.cpp` : découverte et snapshots des clients actifs.
- `src/physical_asio_host.cpp` : énumération, capacités après application du taux, buffers matériels routés et callback physique.
- `src/audio_routing_runtime.cpp` et `src/routing_graph.cpp` : endpoints actifs et traitement des trois types de liaisons.
- `src/audio_controller.cpp` : reconfiguration arrêtée, validation du matériel et publication des états.
- `src/control_api_server.cpp` : inventaire, configuration et événements HTTP/WebSocket.
- `gui/electron/` et `gui/src/` : interface cliente de l’API documentée.

## Espaces mémoire

Le schéma ci-dessous situe chaque espace mémoire du système, avec sa
fonction, ses accès (qui écrit, qui lit) et ses dimensions. Les exemples
chiffrés correspondent à une application stéréo avec des blocs de 256 frames.

![Espaces mémoire de TimoxVasio : tampons ASIO et bloc de transport dans le processus de l'application ; mapping de contrôle, événement et mapping audio à deux anneaux en mémoire partagée Windows ; tampons de travail, plans, graphe compilé, mesures, hôte physique et état du contrôleur dans le processus moteur ; fichiers de configuration, profils et journaux sur disque.](images/memory-spaces-fr.svg)

| Espace | Où | Fonction | Accès | Dimension |
|---|---|---|---|---|
| Tampons ASIO du pilote virtuel | Processus de l'application | Double buffer par voie ouverte par `createBuffers` | Thread du pilote seul, qui appelle aussi le `bufferSwitch` de l'application | voies × 2 × frames × 4 o |
| Bloc de transport | Processus de l'application | Copie entrelacée entre tampons ASIO et anneaux | Thread du pilote seul | frames × max(voies in, out) × 4 o |
| Mapping de contrôle `Local\VASIO-Map-v9-…` | Mémoire partagée | État, format, masques de voies actives, compteurs, mesures d'étape ; un par application | DLL et moteur écrivent des champs disjoints par opérations atomiques ; moteur, DLL et outils lisent | ≈ 2,6 Kio |
| Événement `Local\VASIO-Event-v9-…` | Objet noyau | Réveil du thread du pilote après chaque bloc | Signalé par le callback de la carte, attendu par le thread du pilote | Remise à zéro automatique |
| Mapping audio `Local\VASIO-Audio-v9-…-<époque>` | Mémoire partagée | Deux anneaux de 16 384 frames × 256 voies float32 et un index de blocs mesurés ; un par application et par `createBuffers` | Chaque anneau a un écrivain et un lecteur : thread du pilote et callback de la carte, dans un sens puis dans l'autre | ≈ 34 Mo engagés ; utilisés : voies actives × 16 384 frames |
| Tampons de travail par client | Processus moteur | Copies entrelacées du bloc lu et du bloc à écrire | Callback de la carte seul ; alloués hors callback | voies × frames × 4 o par sens |
| Plans source et destination | Processus moteur | Une ligne de frames par endpoint physique ou virtuel actif | Callback de la carte seul | endpoints × frames × 4 o × 2 |
| Hôte physique | Processus moteur | Plans de conversion float32 et tampons ASIO de la carte pour les voies routées | Callback de la carte seul | voies routées × frames × 4 o, plus 2 × frames × taille native côté carte |
| Graphe compilé et `RealtimeCallbackSlot` | Processus moteur | Routes compilées, immuables ; remplacement par pointeur atomique | Worker écrit, callback lit sans verrou | Quelques dizaines d'octets par route |
| Mesures | Processus moteur | Crêtes par endpoint, banques de compteurs d'étape, corrélation | Callback écrit, threads API lisent à environ 2 Hz | endpoints × 4 o + compteurs fixes |
| État du contrôleur et file de commandes | Processus moteur | Snapshot, historique d'événements, commandes vers le worker | Sous mutex : worker écrit, threads HTTP et WebSocket lisent ; file à n producteurs et un consommateur | Borné par l'historique conservé |
| `configuration.json`, `application-profiles.json`, `logs\engine.log` | `%LOCALAPPDATA%\TimoxVasio` | Configuration, profils par exécutable, journal | Worker écrit par remplacement atomique ; moteur lit au démarrage ; chaque DLL lit les profils à son initialisation ; les callbacks n'écrivent jamais | Quelques Kio ; journal avec rotation |

Deux règles traversent ce tableau. Tout ce que touche le callback de la
carte est alloué avant lui et n'est jamais réalloué pendant qu'il tourne ;
les remplacements passent par une permutation de pointeur et une attente de
quiescence. Chaque anneau partagé n'a qu'un écrivain et qu'un lecteur, ce qui
permet de se passer de verrou : chaque côté ne modifie que son propre
compteur.

## Artefacts et contrats

- DLL pilote : `TimoxVasio.dll` ; cible CMake : `TimoxVasio`.
- Moteur : `TimoxVirtualAsioEngine.exe` ; cible CMake : `TimoxVirtualAsioEngine`.
- Contrat API : [API.md](API.md), [openapi-v1.json](../api/openapi-v1.json) et [schemas/api-v1.json](../api/schemas/api-v1.json).
- Conception et critères d’acceptation : [spécification 256 canaux](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.md).
