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

Le schéma ci-dessous situe chaque espace mémoire du système. Chaque boîte
donne sa fonction, son motif d'accès (qui écrit, qui lit) et sa dimension ;
les numéros renvoient aux détails qui suivent. Les exemples chiffrés
correspondent à une application stéréo avec des blocs de 256 frames.

![Espaces mémoire de TimoxVasio, numérotés de 1 à 15 : tampons ASIO, bloc de transport et profil dans le processus de l'application ; mapping de contrôle, événement et mapping audio en mémoire partagée Windows ; état du contrôleur, tampons de travail, plans, hôte physique, graphe compilé et mesures dans le processus moteur ; configuration, profils et journal sur disque.](images/memory-spaces-fr.svg)

Processus de l'application (hôte ASIO et `TimoxVasio.dll`) :

1. **Tampons ASIO du pilote.** Pour chaque voie demandée par `createBuffers`,
   deux tampons de `bufferFrames` échantillons float32 que le matériel et le
   logiciel alternent. Ils ne sont touchés que par le thread du pilote, qui
   appelle lui-même le `bufferSwitch` de l'application. Dimension :
   voies × 2 × frames × 4 o, soit 4 Kio pour une application stéréo.
2. **Bloc de transport.** Tampon entrelacé qui sert de copie entre les
   tampons ASIO et les anneaux partagés. Un seul thread, celui du pilote.
   Dimension : frames × max(voies d'entrée, voies de sortie) × 4 o, soit
   2 Kio pour deux voies.
3. **Profil d'application.** Nombre de voies annoncé à l'hôte, lu une fois
   par la DLL à son initialisation dans `application-profiles.json` (voir 14).

Mémoire partagée Windows (objets nommés `Local\VASIO-<type>-v9-<pid>-<pilote>-<création>`) :

4. **Mapping de contrôle « Map ».** Un par application, pour toute sa
   session : état du client, format demandé et confirmé, masques de voies
   actives, compteurs d'underrun et d'overrun, mesures d'étape. La DLL et le
   moteur y écrivent chacun des champs disjoints par opérations atomiques ;
   le moteur, la DLL et les outils en lecture seule (`vasio-status`) le
   lisent. Environ 2,6 Kio, soit une page.
5. **Événement « Event ».** Objet noyau à remise à zéro automatique. Le
   callback de la carte le signale après avoir déposé un bloc dans l'anneau
   d'entrée ; le thread du pilote l'attend.
6. **Mapping audio « Audio-…-<époque> ».** Un par application et par
   `createBuffers` ; l'ancienne époque est démappée quand la suivante est
   publiée. Il contient les tables de voies actives (2 × 256 × u16), deux
   anneaux de 16 384 frames × 256 voies float32 (16 Mio chacun) et un index
   de blocs mesurés (16 384 × 40 o = 640 Kio). Chaque anneau a exactement un
   écrivain et un lecteur : le thread du pilote écrit l'anneau application
   vers moteur que le callback de la carte lit, et inversement pour l'anneau
   moteur vers application. Environ 34 Mo engagés par application ; seules
   voies actives × 16 384 frames sont réellement utilisées.

Processus moteur (`TimoxVirtualAsioEngine.exe`) :

7. **État du contrôleur et file de commandes.** Snapshot d'état, historique
   d'événements et file des commandes vers le worker. Sous mutex : le worker
   écrit, les threads HTTP et WebSocket lisent ; la file a n producteurs (API)
   et un consommateur (worker). Borné par l'historique conservé. C'est par
   ici que passent la configuration (13) et les profils (14).
8. **Tampons de travail.** Par client, `clientOutput` et `clientInput` :
   copies entrelacées du bloc lu dans l'anneau et du bloc à y écrire.
   Callback de la carte seul ; alloués hors callback, jamais réalloués.
   Dimension : voies × frames × 4 o par sens, soit 2 Kio × 2 pour deux voies.
9. **Plans source et destination.** Une ligne de `bufferFrames` par endpoint,
   physiques et virtuels actifs confondus, en planaire. Callback de la carte
   seul. Dimension : endpoints × frames × 4 o × 2, soit 8 Kio × 2 pour deux
   voies de carte et deux voies d'application dans chaque sens.
10. **Hôte physique.** Plans de conversion float32 pour les voies routées,
    et tampons ASIO de la carte, alloués par son pilote dans son type natif.
    Callback de la carte seul. Dimension : voies routées × frames × 4 o par
    sens, plus 2 × frames × taille native par voie côté carte.
11. **Graphe compilé et `RealtimeCallbackSlot`.** Routes compilées en
    {source, destination, gain linéaire, mute}, immuables après
    `RoutingGraph::Create`. Le callback les lit sans verrou ; le worker
    remplace le runtime entier par un pointeur atomique puis attend la
    quiescence avant de détruire l'ancien. Quelques dizaines d'octets par route.
12. **Mesures.** Crête par endpoint en `atomic<float>`, banques doubles de
    compteurs d'étape, sommes de corrélation. Le callback écrit ; les threads
    API lisent à environ 2 Hz. Dimension : endpoints × 4 o plus des compteurs
    fixes.

Disque (`%LOCALAPPDATA%\TimoxVasio`) :

13. **`configuration.json`.** Pilote physique, fréquence, taille de bloc et
    routes. Écrit par le worker par remplacement atomique du fichier, lu au
    démarrage du moteur. Quelques Kio.
14. **`application-profiles.json`.** Voies annoncées par exécutable. Écrit par
    le worker sur `PUT /api/v1/application-profiles`, lu par le moteur au
    démarrage et par chaque DLL à son initialisation (3). Quelques centaines
    d'octets.
15. **`logs\engine.log`.** Journal du moteur et quatre archives par rotation.
    Écrit par les threads de contrôle et d'API, jamais par un callback audio ;
    lu par `GET /api/v1/diagnostics`.

Deux règles traversent cette carte. Tout ce que touche le callback de la
carte (1, 2, 6, 8, 9, 10, 11) est alloué avant lui et n'est jamais réalloué
pendant qu'il tourne ; les remplacements passent par une permutation de
pointeur et une attente de quiescence. Chaque anneau partagé (6) n'a qu'un
écrivain et qu'un lecteur, ce qui permet de se passer de verrou : chaque côté
ne modifie que son propre compteur.

## Artefacts et contrats

- DLL pilote : `TimoxVasio.dll` ; cible CMake : `TimoxVasio`.
- Moteur : `TimoxVirtualAsioEngine.exe` ; cible CMake : `TimoxVirtualAsioEngine`.
- Contrat API : [API.md](API.md), [openapi-v1.json](../api/openapi-v1.json) et [schemas/api-v1.json](../api/schemas/api-v1.json).
- Conception et critères d’acceptation : [spécification 256 canaux](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.md).
