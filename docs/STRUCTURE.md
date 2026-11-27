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
indique son type (mémoire privée, section partagée, objet noyau, tampons du
pilote de la carte, fichier), les acteurs qui l'écrivent et la lisent, et sa
dimension ; les numéros renvoient aux détails qui suivent. Les exemples
chiffrés correspondent à une application stéréo avec des blocs de 256 frames.

![Espaces mémoire de TimoxVasio, numérotés de 1 à 16 : tampons ASIO, bloc de transport et profil dans le processus de l'application ; mapping de contrôle, événement et mapping audio en mémoire partagée Windows ; état du contrôleur, tampons de travail, plans, plans de conversion, tampons ASIO de la carte, graphe compilé et mesures dans le processus moteur ; configuration, profils et journal sur disque. Chaque boîte porte son type, ses acteurs et sa dimension.](images/memory-spaces-fr.svg)

Cinq acteurs touchent ces espaces :

- **C, callback de la carte.** Le thread du pilote ASIO physique appelle
  `bufferSwitch` ; `PhysicalAsioHost` convertit les tampons de la carte puis
  `AudioRoutingRuntime::Process` lit les anneaux, applique le graphe et écrit
  les anneaux. C'est le seul code temps réel du moteur.
- **P, thread du pilote dans l'application.** Créé par `TimoxVasio.dll` dans
  le processus hôte, il attend l'événement, copie l'anneau d'entrée vers les
  tampons ASIO, appelle le `bufferSwitch` de l'application, puis recopie les
  sorties vers l'anneau. L'application ne travaille que dans cet appel.
- **W, worker du contrôleur.** Le thread d'`AudioController` qui applique les
  configurations, ouvre la carte, compile le graphe et le publie, et écrit les
  fichiers.
- **A, threads de l'API.** Les threads HTTP et WebSocket de
  `ControlApiServer`, qui lisent les snapshots et les mesures et déposent
  les commandes dans la file du worker.
- **D, pilote de la carte.** Le matériel et son pilote, qui lisent et
  remplissent leurs propres tampons ASIO pendant que C travaille sur l'autre
  moitié.

Processus de l'application (hôte ASIO et `TimoxVasio.dll`) :

1. **Tampons ASIO du pilote.** Pour chaque voie demandée par `createBuffers`,
   deux tampons de `bufferFrames` échantillons float32, un par voie
   (planaires), que P et l'application alternent. P seul les touche, puisque
   le `bufferSwitch` de l'application s'exécute sur ce thread. Dimension :
   voies × 2 × frames × 4 o, soit 4 Kio pour une application stéréo.
2. **Bloc de transport.** Tampon entrelacé qui sert de copie entre les
   tampons ASIO planaires et les anneaux partagés entrelacés ; c'est ici que
   se fait la transposition (voir « Entrelacé ou planaire » plus bas). P seul.
   Dimension : frames × max(voies d'entrée, voies de sortie) × 4 o, soit
   2 Kio pour deux voies.
3. **Profil d'application.** Nombre de voies annoncé à l'hôte, lu une fois
   par P à l'initialisation de la DLL dans `application-profiles.json` (15).

Mémoire partagée Windows (sections nommées `Local\VASIO-<type>-v9-<pid>-<pilote>-<création>`) :

4. **Mapping de contrôle « Map ».** Une section par application, pour toute
   sa session : état du client, format demandé et confirmé, masques de voies
   actives, compteurs d'underrun et d'overrun, mesures d'étape. P et W y
   écrivent des champs disjoints par opérations atomiques ; C lit l'époque
   et l'attachement à chaque bloc, A et les outils en lecture seule
   (`vasio-status`) lisent l'état. Environ 2,6 Kio, soit une page.
5. **Événement « Event ».** Objet noyau à remise à zéro automatique. C le
   signale après avoir déposé un bloc dans l'anneau d'entrée ; P l'attend.
6. **Mapping audio « Audio-…-<époque> ».** Une section par application et
   par `createBuffers` ; l'ancienne époque est démappée quand la suivante est
   publiée. Elle contient les tables de voies actives (2 × 256 × u16), deux
   anneaux entrelacés de 16 384 frames × 256 voies float32 (16 Mio chacun)
   et un index de blocs mesurés (16 384 × 40 o = 640 Kio). Chaque anneau a
   exactement un écrivain et un lecteur : P écrit l'anneau application vers
   moteur que C lit ; C écrit l'anneau moteur vers application que P lit.
   Environ 34 Mo engagés par application ; seules voies actives ×
   16 384 frames sont réellement utilisées.

Processus moteur (`TimoxVirtualAsioEngine.exe`) :

7. **État du contrôleur et file de commandes.** Snapshot d'état, historique
   d'événements et file des commandes vers le worker. Sous mutex : W écrit,
   A lit ; la file a n producteurs (A) et un consommateur (W). Borné par
   l'historique conservé. La configuration (14) et les profils (15) passent
   par ici.
8. **Tampons de travail.** Par client, `clientOutput` et `clientInput` :
   copies entrelacées du bloc lu dans l'anneau et du bloc à y écrire. C seul ;
   alloués hors callback, jamais réalloués. Dimension : voies × frames × 4 o
   par sens, soit 2 Kio × 2 pour deux voies.
9. **Plans source et destination.** Une ligne de `bufferFrames` par endpoint,
   physiques et virtuels actifs confondus, en planaire : c'est la forme sur
   laquelle le graphe applique gains et sommes. C seul. Dimension :
   endpoints × frames × 4 o × 2, soit 8 Kio × 2 pour deux voies de carte et
   deux voies d'application dans chaque sens.
10. **Plans de conversion.** Dans `PhysicalAsioHost`, une ligne float32 par
    voie routée de la carte, dans laquelle C convertit depuis et vers le type
    natif de la carte. C seul. Dimension : voies routées × frames × 4 o par
    sens.
11. **Tampons ASIO de la carte.** Alloués par le pilote de la carte dans son
    type natif, deux par voie routée. D utilise une moitié pendant que C
    remplit ou lit l'autre ; le tick les échange. Dimension : 2 × frames ×
    taille native par voie routée.
12. **Graphe compilé et `RealtimeCallbackSlot`.** Routes compilées en
    {source, destination, gain linéaire, mute}, immuables après
    `RoutingGraph::Create`. C les lit sans verrou ; W remplace le runtime
    entier par un pointeur atomique puis attend la quiescence avant de
    détruire l'ancien. Quelques dizaines d'octets par route.
13. **Mesures.** Crête par endpoint en `atomic<float>`, banques doubles de
    compteurs d'étape, sommes de corrélation. C écrit ; A lit à environ 2 Hz.
    Dimension : endpoints × 4 o plus des compteurs fixes.

Disque (`%LOCALAPPDATA%\TimoxVasio`) :

14. **`configuration.json`.** Pilote physique, fréquence, taille de bloc et
    routes. W l'écrit par remplacement atomique du fichier et le lit au
    démarrage du moteur. Quelques Kio.
15. **`application-profiles.json`.** Voies annoncées par exécutable. W
    l'écrit sur `PUT /api/v1/application-profiles` ; W le lit au démarrage et
    P à l'initialisation de chaque DLL (3). Quelques centaines d'octets.
16. **`logs\engine.log`.** Journal du moteur et quatre archives par rotation.
    W et A écrivent, jamais C ni P ; A le lit pour `GET /api/v1/diagnostics`.

### Entrelacé ou planaire

Deux dispositions coexistent, et chacune sert un besoin différent.

- **Planaire** (1, 9, 10, 11) : un tableau par voie, les frames à la suite.
  C'est la forme d'ASIO, qui donne un tampon par voie, et la forme la plus
  efficace pour le graphe : appliquer un gain ou sommer deux voies parcourt
  une ligne contiguë, et une voie absente ne coûte rien.
- **Entrelacé** (2, 6, 8) : les voies d'une même frame sont contiguës
  (`f0v0 f0v1 f1v0 f1v1 …`), avec un pas égal au nombre de voies actives.
  C'est la forme des anneaux partagés, pour trois raisons. Un bloc de
  `bufferFrames` pour toutes les voies est une seule zone contiguë, donc une
  seule copie par bloc (deux au passage du bout de l'anneau) au lieu d'une par
  voie. Un seul couple de compteurs écriture et lecture suffit pour toutes les
  voies, donc les voies d'une application ne peuvent pas se décaler l'une par
  rapport à l'autre, et un bloc est soit entièrement présent, soit absent. La
  capacité de l'anneau ne dépend pas du nombre de voies : 16 384 frames quel
  que soit le pas, et une application qui n'ouvre que deux voies n'occupe que
  deux voies par frame.

Les blocs de transport (2) et les tampons de travail (8) sont les deux
endroits où se fait la transposition entre ces formes, une fois de chaque
côté de l'anneau, hors de tout verrou.

Deux règles traversent cette carte. Tout ce que touche C (6, 8, 9, 10, 11,
12, 13) est alloué avant lui et n'est jamais réalloué pendant qu'il tourne ;
les remplacements passent par une permutation de pointeur et une attente de
quiescence. Chaque anneau partagé (6) n'a qu'un écrivain et qu'un lecteur,
ce qui permet de se passer de verrou : chaque côté ne modifie que son propre
compteur.

## Artefacts et contrats

- DLL pilote : `TimoxVasio.dll` ; cible CMake : `TimoxVasio`.
- Moteur : `TimoxVirtualAsioEngine.exe` ; cible CMake : `TimoxVirtualAsioEngine`.
- Contrat API : [API.md](API.md), [openapi-v1.json](../api/openapi-v1.json) et [schemas/api-v1.json](../api/schemas/api-v1.json).
- Conception et critères d’acceptation : [spécification 256 canaux](superpowers/specs/2026-10-03-vasio-single-driver-256-channel-design.md).
